import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { MetaWhatsappClient } from './meta-whatsapp.client';
import { leerDestinatarios, normalizarTelefono, enmascarar } from './recipients';

/** Reglas de negocio de las plantillas (pedidas por negocio, no por Meta). */
export const REGLAS = {
  maxPorUsuario: 3,          // plantillas vigentes (no archivadas) por usuario
  horasEntreEdiciones: 24,   // 1 modificación por día
  maxDestinosPorEnvio: 1000, // destinatarios por envío masivo
  imagenMaxBytes: 5 * 1024 * 1024,
  pausaEntreMensajesMs: 120, // no saturar el número
} as const;

const PERMISO = 'templates.manage';
const SKILL = 'crear_plantilla';
const VAR = '{{nombre}}';
const IMAGENES = ['image/jpeg', 'image/png'];

export interface Archivo { buffer: Buffer; mimetype: string; size: number; originalname: string }
export interface Actor { id: string; ref: string; superadmin: boolean }
interface Lote { id: string; templateRef: string; total: number; sent: number; failed: number; done: boolean; startedAt: string; finishedAt?: string; actorRef: string }

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

@Injectable()
export class TemplatesService {
  private readonly log = new Logger('Plantillas');
  private readonly lotes = new Map<string, Lote>();
  private readonly uploads = resolve(process.env.UPLOADS_DIR?.trim() || resolve(process.cwd(), 'uploads'), 'templates');

  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
    private readonly meta: MetaWhatsappClient,
  ) {}

  // ───────────────────────── controles ─────────────────────────

  /** Quién actúa: debe existir, estar activo y tener el permiso templates.manage (o ser SUPERADMIN). */
  async actor(actorId?: string): Promise<Actor> {
    const u = actorId
      ? await this.prisma.user.findUnique({
          where: { id: actorId },
          include: { portalRole: { include: { permissions: { include: { permission: true } } } } },
        }).catch(() => null)
      : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException('Inicia sesión con un usuario activo del portal.');
    const superadmin = u.portalRole?.code === 'SUPERADMIN';
    const tiene = superadmin || !!u.portalRole?.permissions.some((rp) => rp.permission?.code === PERMISO);
    if (!tiene) throw new ForbiddenException('Tu rol no tiene el permiso "Crear y enviar plantillas" (templates.manage). Pídelo en Roles → Matriz.');
    return { id: u.id, ref: u.ref, superadmin };
  }

  /** El agente debe existir y su habilidad "crear_plantilla" estar ACTIVA (si no, mantenimiento). */
  private async agente(code: string) {
    const agent = await this.prisma.agent.findUnique({ where: { code: code.trim().toLowerCase() }, include: { skills: { where: { code: SKILL } } } });
    if (!agent || agent.archivedAt) throw new NotFoundException(`No existe el agente "${code}".`);
    const skill = agent.skills[0];
    const habilitada = agent.status === 'ACTIVE' && !!skill && skill.status === 'ACTIVE' && !skill.archivedAt;
    return { agent, skill, habilitada, canal: this.meta.canal(agent.code) };
  }

  private async habilitado(code: string) {
    const a = await this.agente(code);
    if (!a.skill) throw new BadRequestException(`${a.agent.name} no tiene la habilidad "Crear plantilla".`);
    if (!a.habilitada) throw new BadRequestException(`"Crear plantilla" de ${a.agent.name} está en mantenimiento o desactivada en Habilidades.`);
    if (!a.canal) throw new BadRequestException(`${a.agent.name} no tiene un número de WhatsApp conectado (faltan AGENT_WA_${a.agent.code.toUpperCase()}_* en el servidor).`);
    return a as typeof a & { canal: NonNullable<typeof a.canal> };
  }

  private async plantilla(id: string) {
    const t = await this.prisma.messageTemplate.findUnique({ where: { id } });
    if (!t || t.archivedAt) throw new NotFoundException('Plantilla no encontrada.');
    const agent = await this.prisma.agent.findUnique({ where: { id: t.agentId } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    return { t, agent };
  }

  private propia(t: { createdById: string }, actor: Actor) {
    if (t.createdById !== actor.id && !actor.superadmin) throw new ForbiddenException('Solo quien creó la plantilla (o el Superadministrador) puede cambiarla o enviarla.');
  }

  /** Cuándo se puede volver a editar (null = ya se puede). */
  private proximaEdicion(t: { lastEditedAt: Date | null }) {
    if (!t.lastEditedAt) return null;
    const next = new Date(t.lastEditedAt.getTime() + REGLAS.horasEntreEdiciones * 3600_000);
    return next > new Date() ? next : null;
  }

  /** Masivo solo si está APROBADA y la versión ACTUAL ya tuvo una prueba exitosa. */
  private puedeMasivo(t: { metaStatus: string; testedAt: Date | null; lastEditedAt: Date | null }) {
    return t.metaStatus === 'APPROVED' && !!t.testedAt && (!t.lastEditedAt || t.testedAt > t.lastEditedAt);
  }

  // ───────────────────────── contenido ─────────────────────────

  private validarContenido(input: { title?: string; bodyText?: string; footerText?: string | null; category?: string }) {
    const body = (input.bodyText ?? '').trim();
    if (body.length < 10) throw new BadRequestException('El mensaje debe tener al menos 10 caracteres.');
    if (body.length > 1024) throw new BadRequestException('El mensaje no puede superar 1.024 caracteres.');
    const usos = body.split(VAR).length - 1;
    if (usos > 1) throw new BadRequestException(`Usa ${VAR} una sola vez en el mensaje.`);
    if (/\{\{(?!nombre\}\})[^}]*\}\}/.test(body)) throw new BadRequestException(`La única variable permitida es ${VAR}.`);
    if (body.startsWith(VAR) || body.endsWith(VAR)) throw new BadRequestException(`Meta no acepta que el mensaje empiece o termine con ${VAR}: agrega texto antes y después.`);
    const footer = input.footerText?.trim() || null;
    if (footer && footer.length > 60) throw new BadRequestException('El pie de mensaje no puede superar 60 caracteres.');
    if (input.category && !['MARKETING', 'UTILITY'].includes(input.category)) throw new BadRequestException('Categoría inválida (MARKETING o UTILITY).');
    return { body, footer, metaBody: body.replace(VAR, '{{1}}') };
  }

  private validarImagen(file?: Archivo) {
    if (!file) return;
    if (!IMAGENES.includes(file.mimetype)) throw new BadRequestException('La imagen debe ser JPG o PNG.');
    if (file.size > REGLAS.imagenMaxBytes) throw new BadRequestException('La imagen no puede superar 5 MB.');
  }

  private guardarImagen(id: string, file: Archivo) {
    mkdirSync(this.uploads, { recursive: true });
    const nombre = `${id}${extname(file.originalname).toLowerCase() || (file.mimetype === 'image/png' ? '.png' : '.jpg')}`;
    writeFileSync(resolve(this.uploads, nombre), file.buffer);
    return nombre;
  }

  private imagen(t: { headerFile: string | null }) {
    return t.headerFile ? readFileSync(resolve(this.uploads, t.headerFile)) : null;
  }

  // ───────────────────────── casos de uso ─────────────────────────

  async list(agentCode: string, actor: Actor) {
    const a = await this.agente(agentCode);
    const rows = await this.prisma.messageTemplate.findMany({
      where: { agentId: a.agent.id, archivedAt: null },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { sends: true } } },
    });
    const mias = rows.filter((t) => t.createdById === actor.id).length;
    return {
      agent: { code: a.agent.code, name: a.agent.name },
      skillEnabled: a.habilitada,
      channel: !!a.canal,
      rules: REGLAS,
      quota: { used: mias, max: REGLAS.maxPorUsuario },
      data: rows.map((t) => ({
        ...t,
        headerFile: undefined,
        hasImage: t.headerType === 'IMAGE',
        mine: t.createdById === actor.id,
        canManage: t.createdById === actor.id || actor.superadmin,
        nextEditAt: this.proximaEdicion(t),
        canMassSend: this.puedeMasivo(t),
        sendsCount: t._count.sends,
      })),
    };
  }

  async create(agentCode: string, input: { title: string; category: string; bodyText: string; footerText?: string }, file: Archivo | undefined, actor: Actor) {
    const a = await this.habilitado(agentCode);
    const vigentes = await this.prisma.messageTemplate.count({ where: { createdById: actor.id, archivedAt: null } });
    if (vigentes >= REGLAS.maxPorUsuario) throw new BadRequestException(`Ya tienes ${vigentes} plantillas (máximo ${REGLAS.maxPorUsuario}). Archiva una para crear otra.`);
    const { body, footer, metaBody } = this.validarContenido(input);
    this.validarImagen(file);
    const title = input.title.trim();
    const metaName = `${a.agent.code}_${slug(title)}`.slice(0, 80);
    if (!slug(title)) throw new BadRequestException('Escribe un nombre para la plantilla.');
    if (await this.prisma.messageTemplate.findFirst({ where: { agentId: a.agent.id, metaName, language: 'es' } })) {
      throw new BadRequestException(`Ya existe una plantilla llamada "${title}" en ${a.agent.name}. Usa otro nombre.`);
    }

    const id = randomUUID();
    const headerHandle = file ? await this.meta.uploadHeaderHandle(a.canal, file.buffer, file.mimetype, file.originalname || 'imagen') : null;
    const m = await this.meta.createTemplate(a.canal, metaName, 'es', input.category, { bodyText: metaBody, bodyExample: 'Juan', footerText: footer, headerHandle });
    const headerFile = file ? this.guardarImagen(id, file) : null;

    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('PLT', tx);
      const t = await tx.messageTemplate.create({
        data: {
          id, ref, agentId: a.agent.id, title, metaName, language: 'es', category: m.category || input.category, bodyText: body, footerText: footer,
          headerType: file ? 'IMAGE' : 'NONE', headerFile, headerMime: file?.mimetype ?? null,
          metaId: m.id, metaStatus: m.status || 'PENDING', createdById: actor.id, createdByRef: actor.ref,
        },
      });
      await this.audit.record({ actorRef: actor.ref, eventType: 'CREATE_TEMPLATE', agentId: a.agent.id, resourceRef: ref, after: { metaName, category: t.category, status: t.metaStatus, image: !!file } }, tx);
      return t;
    });
  }

  async update(id: string, input: { title?: string; category?: string; bodyText?: string; footerText?: string; removeImage?: string }, file: Archivo | undefined, actor: Actor) {
    const { t, agent } = await this.plantilla(id);
    this.propia(t, actor);
    const a = await this.habilitado(agent.code);
    const prox = this.proximaEdicion(t);
    if (prox) throw new BadRequestException(`Solo se permite 1 modificación por día. Podrás editarla desde el ${prox.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })}.`);
    if (t.metaStatus === 'PENDING') throw new BadRequestException('Meta todavía está revisando esta plantilla. Espera a que la apruebe o la rechace para editarla.');
    if (!t.metaId) throw new BadRequestException('La plantilla no está registrada en Meta.');

    const category = input.category || t.category;
    const { body, footer, metaBody } = this.validarContenido({ bodyText: input.bodyText ?? t.bodyText, footerText: input.footerText ?? t.footerText, category });
    this.validarImagen(file);
    const quitar = input.removeImage === 'true';
    let headerHandle: string | null = null;
    if (file) headerHandle = await this.meta.uploadHeaderHandle(a.canal, file.buffer, file.mimetype, file.originalname || 'imagen');
    else if (!quitar && t.headerFile) {
      const img = this.imagen(t);
      if (img) headerHandle = await this.meta.uploadHeaderHandle(a.canal, img, t.headerMime || 'image/jpeg', t.headerFile);
    }
    await this.meta.editTemplate(a.canal, t.metaId, category, { bodyText: metaBody, bodyExample: 'Juan', footerText: footer, headerHandle });
    const headerFile = file ? this.guardarImagen(t.id, file) : quitar ? null : t.headerFile;

    return this.prisma.$transaction(async (tx) => {
      const u = await tx.messageTemplate.update({
        where: { id },
        data: {
          title: input.title?.trim() || t.title, category, bodyText: body, footerText: footer,
          headerType: headerFile ? 'IMAGE' : 'NONE', headerFile, headerMime: file?.mimetype ?? (headerFile ? t.headerMime : null),
          metaStatus: 'PENDING', metaReason: null, lastEditedAt: new Date(), testedAt: null, testedByRef: null,
        },
      });
      await this.audit.record({ actorRef: actor.ref, eventType: 'UPDATE_TEMPLATE', agentId: agent.id, resourceRef: t.ref, before: { body: t.bodyText, category: t.category }, after: { body, category } }, tx);
      return u;
    });
  }

  /** Trae de Meta el estado de revisión (PENDING -> APPROVED / REJECTED). */
  async sync(id: string) {
    const { t, agent } = await this.plantilla(id);
    const canal = this.meta.canal(agent.code);
    if (!canal || !t.metaId) return t;
    const m = await this.meta.getTemplate(canal, t.metaId);
    const reason = m.rejected_reason && m.rejected_reason !== 'NONE' ? m.rejected_reason : null;
    if (m.status === t.metaStatus && reason === t.metaReason) return t;
    return this.prisma.messageTemplate.update({ where: { id }, data: { metaStatus: m.status, metaReason: reason, ...(m.category ? { category: m.category } : {}) } });
  }

  private async mediaId(agentCode: string, t: { headerFile: string | null; headerMime: string | null }) {
    const img = this.imagen(t);
    if (!img) return undefined;
    return this.meta.uploadMedia(this.meta.canal(agentCode)!, img, t.headerMime || 'image/jpeg', t.headerFile!);
  }

  /** Prueba a UNA persona. Si sale bien, se habilita el envío masivo de esta versión. */
  async test(id: string, input: { name: string; phone: string }, actor: Actor) {
    let { t, agent } = await this.plantilla(id);
    this.propia(t, actor);
    const a = await this.habilitado(agent.code);
    if (t.metaStatus !== 'APPROVED') t = await this.sync(id);
    if (t.metaStatus !== 'APPROVED') throw new BadRequestException(`Meta aún no aprueba la plantilla (estado: ${t.metaStatus}). La prueba solo se puede hacer con plantillas aprobadas.`);
    const phone = normalizarTelefono(input.phone);
    if (!phone.ok) throw new BadRequestException(phone.error);
    const name = input.name.trim().slice(0, 60);

    let status = 'SENT', error: string | null = null, waId: string | null = null;
    try {
      const mediaId = await this.mediaId(agent.code, t);
      const r = await this.meta.sendTemplate(a.canal, phone.value, t.metaName, t.language, { nombre: name, usaNombre: t.bodyText.includes(VAR), mediaId });
      waId = r.messages?.[0]?.id ?? null;
    } catch (e) {
      status = 'FAILED'; error = (e as Error).message;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.templateSend.create({ data: { templateId: id, kind: 'TEST', name, phoneMasked: enmascarar(phone.value), status, waMessageId: waId, error, actorRef: actor.ref } });
      if (status === 'SENT') await tx.messageTemplate.update({ where: { id }, data: { testedAt: new Date(), testedByRef: actor.ref } });
      await this.audit.record({ actorRef: actor.ref, eventType: 'TEST_TEMPLATE', agentId: agent.id, resourceRef: t.ref, after: { to: enmascarar(phone.value), status }, result: status === 'SENT' ? 'OK' : 'DENEGADO' }, tx);
    });
    if (status === 'FAILED') throw new BadRequestException(`La prueba no se pudo enviar: ${error}`);
    return { ok: true, to: enmascarar(phone.value), waMessageId: waId, massSendEnabled: true };
  }

  /** Lee un Excel/CSV con nombre y teléfono y devuelve qué filas sirven (sin enviar nada). */
  async validateRecipients(file?: Archivo) {
    if (!file) throw new BadRequestException('Sube un archivo Excel (.xlsx) o CSV con las columnas nombre y telefono.');
    if (file.size > 5 * 1024 * 1024) throw new BadRequestException('El archivo no puede superar 5 MB.');
    return leerDestinatarios(file.buffer, file.originalname, REGLAS.maxDestinosPorEnvio);
  }

  /** Envío masivo. Corre en segundo plano; el avance se consulta con GET /admin/templates/batches/:id. */
  async massSend(id: string, recipients: { name?: string; phone: string }[], actor: Actor) {
    const { t, agent } = await this.plantilla(id);
    this.propia(t, actor);
    const a = await this.habilitado(agent.code);
    const fresca = await this.sync(id);
    if (!this.puedeMasivo(fresca)) throw new BadRequestException('Primero haz una prueba exitosa con la versión actual de la plantilla (botón Probar).');
    if (!recipients.length) throw new BadRequestException('No hay destinatarios.');
    if (recipients.length > REGLAS.maxDestinosPorEnvio) throw new BadRequestException(`Máximo ${REGLAS.maxDestinosPorEnvio} destinatarios por envío.`);

    const vistos = new Set<string>();
    const lista = recipients
      .map((r) => ({ name: (r.name ?? '').trim().slice(0, 60), phone: normalizarTelefono(r.phone) }))
      .filter((r) => r.phone.ok && !vistos.has(r.phone.value) && vistos.add(r.phone.value)) as { name: string; phone: { ok: true; value: string } }[];
    if (!lista.length) throw new BadRequestException('Ningún teléfono es válido.');

    const lote: Lote = { id: randomUUID(), templateRef: t.ref, total: lista.length, sent: 0, failed: 0, done: false, startedAt: new Date().toISOString(), actorRef: actor.ref };
    this.lotes.set(lote.id, lote);
    await this.audit.record({ actorRef: actor.ref, eventType: 'MASS_SEND_TEMPLATE', agentId: agent.id, resourceRef: t.ref, after: { batchId: lote.id, total: lista.length } });

    void (async () => {
      let mediaId: string | undefined;
      try { mediaId = await this.mediaId(agent.code, fresca); } catch (e) { this.log.error(`lote ${lote.id}: imagen ${(e as Error).message}`); }
      for (const r of lista) {
        let status = 'SENT', error: string | null = null, waId: string | null = null;
        try {
          const res = await this.meta.sendTemplate(a.canal, r.phone.value, fresca.metaName, fresca.language, { nombre: r.name, usaNombre: fresca.bodyText.includes(VAR), mediaId });
          waId = res.messages?.[0]?.id ?? null;
          lote.sent++;
        } catch (e) {
          status = 'FAILED'; error = (e as Error).message; lote.failed++;
        }
        await this.prisma.templateSend.create({ data: { templateId: id, kind: 'MASS', batchId: lote.id, name: r.name || null, phoneMasked: enmascarar(r.phone.value), status, waMessageId: waId, error, actorRef: actor.ref } }).catch(() => undefined);
        await new Promise((ok) => setTimeout(ok, REGLAS.pausaEntreMensajesMs));
      }
      lote.done = true;
      lote.finishedAt = new Date().toISOString();
      this.log.log(`lote ${lote.id} (${t.ref}): ${lote.sent} enviados, ${lote.failed} fallidos`);
    })();

    return lote;
  }

  async batch(batchId: string) {
    const enMemoria = this.lotes.get(batchId);
    if (enMemoria) return enMemoria;
    // El servidor se reinició: se reconstruye desde la base.
    const rows = await this.prisma.templateSend.groupBy({ by: ['status'], where: { batchId }, _count: true });
    if (!rows.length) throw new NotFoundException('Envío no encontrado.');
    const sent = rows.find((r) => r.status === 'SENT')?._count ?? 0;
    const failed = rows.find((r) => r.status === 'FAILED')?._count ?? 0;
    return { id: batchId, total: sent + failed, sent, failed, done: true };
  }

  async sends(id: string) {
    await this.plantilla(id);
    return this.prisma.templateSend.findMany({ where: { templateId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  /** No se elimina: se archiva (libera el cupo de 3 del usuario). */
  async archive(id: string, actor: Actor) {
    const { t, agent } = await this.plantilla(id);
    this.propia(t, actor);
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.messageTemplate.update({ where: { id }, data: { archivedAt: new Date(), archivedBy: actor.ref } });
      await this.audit.record({ actorRef: actor.ref, eventType: 'ARCHIVE_TEMPLATE', agentId: agent.id, resourceRef: t.ref }, tx);
      return u;
    });
  }

  /** Imagen del encabezado para la vista previa en el portal. */
  image(id: string) {
    return this.prisma.messageTemplate.findUnique({ where: { id } }).then((t) => {
      const img = t ? this.imagen(t) : null;
      if (!t || !img) throw new NotFoundException('La plantilla no tiene imagen.');
      return { buffer: img, mime: t.headerMime || 'image/jpeg' };
    });
  }
}
