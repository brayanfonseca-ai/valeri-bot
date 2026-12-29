import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { SkillsService } from '../skills/skills.service';
import { SaveFlowDto } from './dto/save-flow.dto';
import { CreateTemplateDto, UpsertSystemTemplateDto } from './dto/template.dto';
import { extraerCapacidades, validarParaPublicar } from './flow-rules';
import { validarFlujo } from './flow-core/validar-flujo';
import { ConexionesService } from '../conexiones/conexiones.service';

type TipoVersion = 'MIGRACION' | 'GUARDADO' | 'PUBLICADA' | 'COPIA_PREVIA' | 'PLANTILLA' | 'RESTAURADA';

export const MAX_BYTES = 512 * 1024;
export const MAX_NODOS = 200;
const MAX_CONEXIONES = 1000;
/** Marca de origen en `skills.tool_ref` para las habilidades creadas al publicar un flujo. */
export const MARCA_ORIGEN = 'desarrollo:';

/** Nombres de campo que indican un secreto (coincidencia exacta, sin distinguir mayúsculas). */
const CLAVE_SECRETA = /^(token|secret|password|passwd|apikey|api_key|accesstoken|access_token|clientsecret|client_secret|authorization)$/i;
/** Valores con forma de credencial real (token de Meta "EAA…", JWT "eyJ….….…", clave AWS "AKIA…"). */
const VALOR_SECRETO = /^(EAA[A-Za-z0-9]{40,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|AKIA[0-9A-Z]{16})$/;

const MENSAJE_SECRETOS =
  'Los secretos no se guardan en el flujo. Quita los campos token/secret/password y guarda solo el nombre de la variable de entorno (por ejemplo META_TOKEN_JEFE_IA); el valor se configura en el servidor.';

@Injectable()
export class DesarrolloService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly skills: SkillsService,
    private readonly conexiones: ConexionesService,
  ) {}

  /**
   * Agentes vigentes con el estado de su flujo. Sin traer `definicion` completa: la publicación se lee
   * con una consulta que solo extrae el bloque `publicacion` del JSON (versión, fecha y autor).
   * `cambiosPendientes`: el borrador se guardó después de la última publicación.
   */
  async list() {
    const [agentes, pubs] = await Promise.all([
      this.prisma.agent.findMany({
        where: { archivedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true, ref: true, code: true, name: true, description: true, type: true, status: true, channels: true, environment: true,
          flow: { select: { version: true, estado: true, updatedAt: true, updatedBy: true, nombre: true } },
        },
      }),
      this.prisma.$queryRaw<{ agent_id: string; version: number | null; at: string | null; by: string | null }[]>`
        SELECT agent_id, (definicion->'publicacion'->>'version')::int AS version,
               definicion->'publicacion'->>'at' AS at, definicion->'publicacion'->>'by' AS by
        FROM agent_flows WHERE definicion ? 'publicacion'`,
    ]);
    const pubBy = new Map(pubs.map((p) => [p.agent_id, p]));
    const refs = [...new Set([...agentes.map((a) => a.flow?.updatedBy), ...pubs.map((p) => p.by)].filter((x): x is string => !!x))];
    const users = refs.length ? await this.prisma.user.findMany({ where: { ref: { in: refs } }, select: { ref: true, displayName: true } }) : [];
    const nombre = new Map(users.map((u) => [u.ref, u.displayName]));
    return agentes.map((a) => {
      const p = pubBy.get(a.id);
      const publicada = p?.version ? { version: p.version, at: p.at, by: p.by, byName: p.by ? nombre.get(p.by) ?? null : null } : null;
      // Publicar también actualiza la fila (unos ms después de `at`): margen de 5 s para no marcar falsos pendientes.
      const cambiosPendientes = !!(a.flow && publicada?.at && a.flow.updatedAt.getTime() - new Date(publicada.at).getTime() > 5000);
      return {
        agent: { id: a.id, ref: a.ref, code: a.code, name: a.name, description: a.description, type: a.type, status: a.status, channels: a.channels, environment: a.environment },
        hasFlow: !!a.flow,
        version: a.flow?.version ?? 0,
        estado: a.flow?.estado ?? null,
        nombre: a.flow?.nombre ?? null,
        updatedAt: a.flow?.updatedAt ?? null,
        updatedBy: a.flow?.updatedBy ?? null,
        updatedByName: a.flow?.updatedBy ? nombre.get(a.flow.updatedBy) ?? null : null,
        publicada,
        cambiosPendientes,
      };
    });
  }

  async get(agentId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true, code: true, name: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const flow = await this.prisma.agentFlow.findUnique({ where: { agentId } });
    return {
      agent,
      flow: flow
        ? { id: flow.id, nombre: flow.nombre, definicion: flow.definicion, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt, updatedBy: flow.updatedBy }
        : null,
    };
  }

  async save(agentId: string, dto: SaveFlowDto, actorRef: string, userId: string) {
    this.validarDefinicion(dto.definicion);
    // Nodos vinculados a una conexión: acceso + ACTIVE (400 si no) y campos sobrescritos con los de la conexión.
    const { definicion: vinculada } = await this.conexiones.aplicarAFlujo(dto.definicion, userId);
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    // El ESTADO lo decide el servidor con las mismas reglas del editor; se ignora el que envíe el cliente.
    const validacion = validarFlujo(vinculada);
    const estado = validacion.errores.length ? 'BORRADOR' : 'LISTO';

    const actor = (actorRef || 'desconocido').slice(0, 16);

    const resultado = await this.prisma.$transaction(async (tx) => {
      const previo = await tx.agentFlow.findUnique({ where: { agentId }, select: { version: true, definicion: true, updatedBy: true, updatedAt: true } });
      // Conflicto de edición: el editor cargó una versión y en el servidor ya hay otra.
      if (previo && dto.baseVersion !== undefined && dto.baseVersion !== previo.version) {
        throw new ConflictException({
          statusCode: 409, error: 'Conflict', codigo: 'CONFLICTO_EDICION',
          message: `Otra persona guardó este flujo (versión ${previo.version}, ${previo.updatedBy}) después de que lo abriste (versión ${dto.baseVersion}). Recarga para ver sus cambios antes de guardar.`,
          versionServidor: previo.version, actualizadoPor: previo.updatedBy, actualizadoEn: previo.updatedAt,
        });
      }
      // `publicacion` solo la escribe «Publicar»: se conserva la del servidor y se ignora la que envíe el cliente.
      const sinPub: Record<string, unknown> = { ...vinculada };
      delete sinPub['publicacion'];
      const pubPrevia = (previo?.definicion as Record<string, unknown> | null)?.['publicacion'];
      if (pubPrevia) sinPub['publicacion'] = pubPrevia;
      const definicion = sinPub as Prisma.InputJsonValue;
      const flow = previo
        ? await tx.agentFlow.update({
            where: { agentId },
            data: { nombre: dto.nombre, definicion, estado, updatedBy: actor, version: { increment: 1 } },
          })
        : await tx.agentFlow.create({
            data: { agentId, nombre: dto.nombre, definicion, estado, createdBy: actor, updatedBy: actor, version: 1 },
          });
      // Auditoría sin la definición ni valores: solo contadores.
      const nodos = (dto.definicion['nodes'] as unknown[]).length;
      await this.audit.record(
        {
          actorRef: actor,
          eventType: previo ? 'DESARROLLO_FLUJO_ACTUALIZADO' : 'DESARROLLO_FLUJO_CREADO',
          agentId,
          resourceRef: agent.ref,
          before: previo ? { version: previo.version } : undefined,
          after: { version: flow.version, estado, nodos },
        },
        tx,
      );
      await this.registrarVersion(tx, agentId, 'GUARDADO', flow.nombre, definicion, actor);
      return {
        id: flow.id, nombre: flow.nombre, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt,
        validacion: { errores: validacion.errores.length, avisos: validacion.avisos.length },
      };
    });
    return resultado;
  }

  /**
   * Valida en el SERVIDOR con las mismas reglas del editor. Sin `definicion` valida el borrador guardado.
   * No guarda nada. Devuelve el detalle para que el editor pueda ir a cada nodo.
   */
  async validar(agentId: string, definicion?: Record<string, unknown>) {
    let def = definicion;
    let version: number | null = null;
    if (!def) {
      const flow = await this.prisma.agentFlow.findUnique({ where: { agentId }, select: { definicion: true, version: true } });
      if (!flow) throw new NotFoundException('El agente aún no tiene un flujo guardado.');
      def = flow.definicion as Record<string, unknown>;
      version = flow.version;
    } else {
      this.validarDefinicion(def);
    }
    const v = validarFlujo(def);
    // Además de las reglas del editor, las del servidor para publicar (habilidades, códigos, etc.).
    const publicar = validarParaPublicar(def);
    return {
      version,
      estado: v.errores.length ? 'BORRADOR' : 'LISTO',
      listoParaPublicar: v.errores.length === 0 && publicar.length === 0,
      errores: v.errores, avisos: v.avisos,
      erroresPublicacion: publicar,
      validadoEn: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------- Historial de versiones (inmutable)

  /** Agrega una versión al historial con el siguiente número del agente. Nunca modifica las anteriores. */
  private async registrarVersion(tx: Prisma.TransactionClient, agentId: string, tipo: TipoVersion, nombre: string, definicion: Prisma.InputJsonValue | Prisma.JsonValue, actor: string, nota = '') {
    const ultima = await tx.agentFlowVersion.findFirst({ where: { agentId }, orderBy: { numero: 'desc' }, select: { numero: true } });
    return tx.agentFlowVersion.create({
      data: { agentId, numero: (ultima?.numero ?? 0) + 1, tipo, nombre: nombre.slice(0, 120), definicion: definicion as Prisma.InputJsonValue, nota: nota.slice(0, 300), createdBy: actor.slice(0, 16) },
    });
  }

  /** Historial sin la definición (liviano): número, tipo, autor, fecha, nodos. */
  async versiones(agentId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const vs = await this.prisma.$queryRaw<{ id: string; numero: number; tipo: string; nombre: string; nota: string; created_by: string; created_at: Date; nodos: number }[]>`
      SELECT id, numero, tipo, nombre, nota, created_by, created_at, COALESCE(jsonb_array_length(definicion->'nodes'), 0)::int AS nodos
      FROM agent_flow_versions WHERE agent_id = ${agentId}::uuid ORDER BY numero DESC LIMIT 200`;
    const refs = [...new Set(vs.map((v) => v.created_by))];
    const users = refs.length ? await this.prisma.user.findMany({ where: { ref: { in: refs } }, select: { ref: true, displayName: true } }) : [];
    const nombre = new Map(users.map((u) => [u.ref, u.displayName]));
    return vs.map((v) => ({ id: v.id, numero: v.numero, tipo: v.tipo, nombre: v.nombre, nota: v.nota, nodos: v.nodos, autor: v.created_by, autorNombre: nombre.get(v.created_by) ?? null, fecha: v.created_at }));
  }

  async version(agentId: string, numero: number) {
    const v = await this.prisma.agentFlowVersion.findUnique({ where: { agentId_numero: { agentId, numero } } });
    if (!v) throw new NotFoundException('Versión no encontrada.');
    return { numero: v.numero, tipo: v.tipo, nombre: v.nombre, nota: v.nota, definicion: v.definicion, autor: v.createdBy, fecha: v.createdAt };
  }

  /**
   * Restaura una versión como BORRADOR: antes guarda una COPIA_PREVIA del borrador actual. No toca la versión
   * publicada (`publicacion` del borrador actual se conserva) ni las habilidades.
   */
  async restaurar(agentId: string, numero: number, actorRef: string, userId: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const v = await this.prisma.agentFlowVersion.findUnique({ where: { agentId_numero: { agentId, numero } } });
    if (!v) throw new NotFoundException('Versión no encontrada.');
    const base: Record<string, unknown> = { ...(v.definicion as Record<string, unknown>) };
    delete base['publicacion'];
    this.validarDefinicion(base);
    // Las conexiones se vuelven a aplicar con el acceso actual del usuario (una conexión retirada falla aquí).
    const { definicion: vinculada } = await this.conexiones.aplicarAFlujo(base, userId);
    return this.prisma.$transaction(async (tx) => {
      const previo = await tx.agentFlow.findUnique({ where: { agentId } });
      if (previo) await this.registrarVersion(tx, agentId, 'COPIA_PREVIA', previo.nombre, previo.definicion, actor, `Antes de restaurar la versión ${numero}`);
      const pub = (previo?.definicion as Record<string, unknown> | null)?.['publicacion'];
      const definicion = (pub ? { ...vinculada, publicacion: pub } : vinculada) as Prisma.InputJsonValue;
      const flow = previo
        ? await tx.agentFlow.update({ where: { agentId }, data: { nombre: v.nombre, definicion, estado: 'BORRADOR', updatedBy: actor, version: { increment: 1 } } })
        : await tx.agentFlow.create({ data: { agentId, nombre: v.nombre, definicion, estado: 'BORRADOR', createdBy: actor, updatedBy: actor, version: 1 } });
      await this.registrarVersion(tx, agentId, 'RESTAURADA', v.nombre, definicion, actor, `Restaurada desde la versión ${numero}`);
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_VERSION_RESTAURADA', agentId, resourceRef: agent.ref, before: previo ? { version: previo.version } : undefined, after: { version: flow.version, desde: numero } }, tx);
      return { id: flow.id, nombre: flow.nombre, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt };
    });
  }

  // ---------------------------------------------------------------- Publicar → habilidades reales

  /** Habilidades vigentes del agente (para el selector del editor). */
  async habilidades(agentId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const hs = await this.prisma.skill.findMany({ where: { agentId, archivedAt: null }, orderBy: { ref: 'asc' } });
    return hs.map((s) => ({ codigo: s.code, nombre: s.name, estado: s.status, ref: s.ref, origen: (s.toolRef ?? '').startsWith(MARCA_ORIGEN) ? 'desarrollo' : 'portal' }));
  }

  /**
   * Publica el flujo: valida, extrae las capacidades y crea/actualiza habilidades con el SERVICIO de habilidades.
   * Nunca elimina ni archiva: las que ya no están en el flujo se devuelven como `huerfanas`. Idempotente.
   */
  async publicar(agentId: string, actorRef: string, userId: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const flow = await this.prisma.agentFlow.findUnique({ where: { agentId } });
    if (!flow) throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: ['El agente aún no tiene un flujo guardado. Guárdalo antes de publicar.'] });
    // Se vuelven a aplicar las conexiones vigentes (acceso, estado y valores actuales) antes de validar.
    const { definicion: def } = await this.conexiones.aplicarAFlujo(flow.definicion as Record<string, unknown>, userId);
    // Primero las reglas completas del editor (mismo código que en el navegador) y luego las propias de publicar.
    const errores = [...validarFlujo(def).errores.map((i) => i.text), ...validarParaPublicar(def)];
    if (errores.length) throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: errores, errores });

    const capacidades = extraerCapacidades(def);
    const existentes = new Map((await this.prisma.skill.findMany({ where: { agentId } })).map((s) => [s.code, s]));
    type Item = { codigo: string; nombre: string; ref: string; estado?: string };
    const creadas: Item[] = [], actualizadas: Item[] = [], sinCambios: Item[] = [];
    const publicadas: { codigo: string; origen: 'creada' | 'existente' }[] = [];

    for (const c of capacidades) {
      const ex = existentes.get(c.codigo);
      const toolRef = `${MARCA_ORIGEN} ${c.descripcion || 'creada desde el flujo'}`.slice(0, 200);
      if (!ex) {
        const s = await this.skills.create({ agentId, name: c.nombre, code: c.codigo, type: c.tipo, riskLevel: 'LOW', toolRef }, actor, 'ACTIVE');
        creadas.push({ codigo: s.code, nombre: s.name, ref: s.ref, estado: s.status });
        publicadas.push({ codigo: c.codigo, origen: 'creada' });
      } else if ((ex.toolRef ?? '').startsWith(MARCA_ORIGEN)) {
        publicadas.push({ codigo: c.codigo, origen: 'creada' });
        if (ex.archivedAt || (ex.name === c.nombre && ex.toolRef === toolRef)) {
          sinCambios.push({ codigo: ex.code, nombre: ex.name, ref: ex.ref, estado: ex.status });
        } else {
          const s = await this.skills.updateBasics(ex.id, { name: c.nombre, toolRef }, actor);
          actualizadas.push({ codigo: s.code, nombre: s.name, ref: s.ref, estado: s.status });
        }
      } else {
        // Creada por el portal o por un bot: no se toca.
        publicadas.push({ codigo: c.codigo, origen: 'existente' });
        sinCambios.push({ codigo: ex.code, nombre: ex.name, ref: ex.ref, estado: ex.status });
      }
    }

    const previa = def['publicacion'] as { version?: number; habilidades?: { codigo: string }[] } | undefined;
    const vigentes = new Set(capacidades.map((c) => c.codigo));
    const huerfanas: Item[] = (previa?.habilidades ?? [])
      .filter((h) => !vigentes.has(h.codigo))
      .map((h) => {
        const ex = existentes.get(h.codigo);
        return { codigo: h.codigo, nombre: ex?.name ?? h.codigo, ref: ex?.ref ?? '', estado: ex?.status };
      });

    const version = (previa?.version ?? 0) + 1;
    const nueva = { ...def, publicacion: { version, at: new Date().toISOString(), by: actor, habilidades: publicadas } };
    await this.prisma.$transaction(async (tx) => {
      const f = await tx.agentFlow.update({
        where: { agentId },
        data: { definicion: nueva as Prisma.InputJsonValue, estado: 'LISTO', updatedBy: actor, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          actorRef: actor, eventType: 'DESARROLLO_PUBLICAR', agentId, resourceRef: agent.ref,
          before: { version: flow.version },
          after: { version: f.version, publicacion: version, creadas: creadas.length, actualizadas: actualizadas.length, sinCambios: sinCambios.length, huerfanas: huerfanas.length },
        },
        tx,
      );
      await this.registrarVersion(tx, agentId, 'PUBLICADA', f.nombre, nueva as Prisma.InputJsonValue, actor, `Publicación ${version}`);
    });
    return { creadas, actualizadas, sinCambios, huerfanas, version };
  }

  // ---------------------------------------------------------------- Plantillas

  private resumenPlantilla(t: { id: string; nombre: string; descripcion: string; categoria: string; canalTipo: string; sistema: boolean; definicion: Prisma.JsonValue; createdBy: string; createdAt: Date; updatedAt: Date }) {
    const nodos = ((t.definicion as Record<string, unknown> | null)?.['nodes'] as unknown[] | undefined) ?? [];
    return {
      id: t.id, nombre: t.nombre, descripcion: t.descripcion, categoria: t.categoria, canalTipo: t.canalTipo, sistema: t.sistema,
      nodos: nodos.length, createdBy: t.createdBy, createdAt: t.createdAt, updatedAt: t.updatedAt,
    };
  }

  async listarPlantillas(actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const ts = await this.prisma.agentFlowTemplate.findMany({ where: { archivedAt: null }, orderBy: [{ sistema: 'desc' }, { nombre: 'asc' }] });
    // `propia`: la puede eliminar quien la creó (las del sistema nunca).
    return ts.map((t) => ({ ...this.resumenPlantilla(t), propia: !t.sistema && t.createdBy === actor }));
  }

  async obtenerPlantilla(id: string) {
    const t = await this.prisma.agentFlowTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Plantilla no encontrada.');
    return { ...this.resumenPlantilla(t), definicion: t.definicion };
  }

  /** Definición lista para plantilla: sin `publicacion` y validada (tamaño, secretos). */
  private definicionParaPlantilla(def: Record<string, unknown>) {
    // Sin vínculos a conexiones: una plantilla no comparte conexiones por accidente (los campos quedan como estaban).
    const limpia: Record<string, unknown> = ConexionesService.desvincularParaPlantilla({ ...def });
    delete limpia['publicacion'];
    this.validarDefinicion(limpia);
    return limpia;
  }

  private canalDe(def: Record<string, unknown>): string {
    const c = ((def['nodes'] as { type?: string; data?: Record<string, unknown> }[] | undefined) ?? []).find((n) => n.type === 'canal' || n.type === 'meta' || n.type === 'meta_whatsapp');
    if (!c) return 'whatsapp';
    return c.type === 'canal' ? String(c.data?.['canalTipo'] || 'whatsapp') : 'whatsapp';
  }

  async crearPlantilla(dto: CreateTemplateDto, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const flow = await this.prisma.agentFlow.findUnique({ where: { agentId: dto.agentId }, include: { agent: { select: { ref: true } } } });
    if (!flow) throw new NotFoundException('El agente no tiene un flujo guardado.');
    const definicion = this.definicionParaPlantilla(flow.definicion as Record<string, unknown>);
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.agentFlowTemplate.create({
        data: {
          nombre: dto.nombre.trim(), descripcion: dto.descripcion?.trim() ?? '', categoria: dto.categoria?.trim() || 'General',
          canalTipo: this.canalDe(definicion), sistema: false, definicion: definicion as Prisma.InputJsonValue, createdBy: actor,
        },
      });
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_PLANTILLA_CREADA', agentId: dto.agentId, resourceRef: flow.agent.ref, after: { plantilla: t.id, nombre: t.nombre, nodos: this.resumenPlantilla(t).nodos } }, tx);
      return this.resumenPlantilla(t);
    });
  }

  /** Crea o actualiza (por nombre) una plantilla del sistema. Lo usa solo el script de siembra. */
  async upsertPlantillaSistema(dto: UpsertSystemTemplateDto, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const definicion = this.definicionParaPlantilla(dto.definicion);
    const data = {
      descripcion: dto.descripcion?.trim() ?? '', categoria: dto.categoria?.trim() || 'General',
      canalTipo: dto.canalTipo?.trim() || this.canalDe(definicion), definicion: definicion as Prisma.InputJsonValue,
    };
    return this.prisma.$transaction(async (tx) => {
      const previa = await tx.agentFlowTemplate.findFirst({ where: { sistema: true, nombre: dto.nombre.trim() } });
      const t = previa
        ? await tx.agentFlowTemplate.update({ where: { id: previa.id }, data })
        : await tx.agentFlowTemplate.create({ data: { ...data, nombre: dto.nombre.trim(), sistema: true, createdBy: actor } });
      await this.audit.record({ actorRef: actor, eventType: previa ? 'DESARROLLO_PLANTILLA_ACTUALIZADA' : 'DESARROLLO_PLANTILLA_CREADA', resourceRef: t.id, after: { nombre: t.nombre, sistema: true } }, tx);
      return { ...this.resumenPlantilla(t), creada: !previa };
    });
  }

  /**
   * «Eliminar» ARCHIVA (no hay borrado físico): deja de listarse y se conserva para trazabilidad.
   * Solo plantillas propias y no del sistema.
   */
  async eliminarPlantilla(id: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const t = await this.prisma.agentFlowTemplate.findUnique({ where: { id } });
    if (!t || t.archivedAt) throw new NotFoundException('Plantilla no encontrada.');
    if (t.sistema) throw new ForbiddenException('Las plantillas del sistema no se archivan.');
    if (t.createdBy !== actor) throw new ForbiddenException('Solo quien creó la plantilla puede archivarla.');
    await this.prisma.$transaction(async (tx) => {
      await tx.agentFlowTemplate.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_PLANTILLA_ARCHIVADA', resourceRef: t.id, before: { nombre: t.nombre } }, tx);
    });
    return { ok: true as const };
  }

  /** Copia una plantilla (del sistema o de otro usuario) como plantilla propia. */
  async duplicarPlantilla(id: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const t = await this.prisma.agentFlowTemplate.findUnique({ where: { id } });
    if (!t || t.archivedAt) throw new NotFoundException('Plantilla no encontrada.');
    const definicion = this.definicionParaPlantilla(t.definicion as Record<string, unknown>);
    return this.prisma.$transaction(async (tx) => {
      const n = await tx.agentFlowTemplate.create({
        data: { nombre: `${t.nombre} (copia)`.slice(0, 120), descripcion: t.descripcion, categoria: t.categoria, canalTipo: t.canalTipo, sistema: false, definicion: definicion as Prisma.InputJsonValue, createdBy: actor },
      });
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_PLANTILLA_DUPLICADA', resourceRef: n.id, after: { desde: t.id, nombre: n.nombre } }, tx);
      return { ...this.resumenPlantilla(n), propia: true };
    });
  }

  /** Exportación portable (esquema nebula.flujo/1): sin ids de agente ni de conexión, sin `publicacion`. */
  async exportarPlantilla(id: string) {
    const t = await this.prisma.agentFlowTemplate.findUnique({ where: { id } });
    if (!t || t.archivedAt) throw new NotFoundException('Plantilla no encontrada.');
    const definicion = this.definicionParaPlantilla(t.definicion as Record<string, unknown>);
    return { esquema: 'nebula.flujo/1', nombre: t.nombre, descripcion: t.descripcion, categoria: t.categoria, canalTipo: t.canalTipo, exportadoEn: new Date().toISOString(), definicion };
  }

  /** Importa un archivo nebula.flujo/1 como plantilla propia. Valida tamaño, forma y que no traiga secretos. */
  async importarPlantilla(dto: { nombre: string; descripcion?: string; categoria?: string; definicion: Record<string, unknown> }, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const definicion = this.definicionParaPlantilla(dto.definicion);
    return this.prisma.$transaction(async (tx) => {
      const n = await tx.agentFlowTemplate.create({
        data: { nombre: dto.nombre.trim().slice(0, 120), descripcion: dto.descripcion?.trim() ?? '', categoria: dto.categoria?.trim() || 'Personalizadas', canalTipo: this.canalDe(definicion), sistema: false, definicion: definicion as Prisma.InputJsonValue, createdBy: actor },
      });
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_PLANTILLA_IMPORTADA', resourceRef: n.id, after: { nombre: n.nombre, nodos: this.resumenPlantilla(n).nodos } }, tx);
      return { ...this.resumenPlantilla(n), propia: true };
    });
  }

  /** Copia la plantilla al flujo del agente (crea o reemplaza el borrador). Conserva la `publicacion` ya registrada del agente. */
  async desdePlantilla(agentId: string, plantillaId: string, actorRef: string, userId: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true, name: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const t = await this.prisma.agentFlowTemplate.findUnique({ where: { id: plantillaId } });
    if (!t || t.archivedAt) throw new NotFoundException('Plantilla no encontrada.');
    // definicionParaPlantilla ya quita los vínculos; aplicarAFlujo se mantiene como control por si llegara alguno.
    const { definicion: base } = await this.conexiones.aplicarAFlujo(this.definicionParaPlantilla(t.definicion as Record<string, unknown>), userId);
    return this.prisma.$transaction(async (tx) => {
      const previo = await tx.agentFlow.findUnique({ where: { agentId }, select: { version: true, definicion: true, nombre: true } });
      // Copia previa automática: el borrador que se reemplaza queda en el historial y se puede restaurar.
      if (previo) await this.registrarVersion(tx, agentId, 'COPIA_PREVIA', previo.nombre, previo.definicion, actor, `Antes de aplicar la plantilla «${t.nombre}»`);
      const pub = (previo?.definicion as Record<string, unknown> | null)?.['publicacion'];
      const definicion = (pub ? { ...base, publicacion: pub } : base) as Prisma.InputJsonValue;
      const nombre = `Flujo de ${agent.name}`.slice(0, 120);
      const flow = previo
        ? await tx.agentFlow.update({ where: { agentId }, data: { nombre, definicion, estado: 'BORRADOR', updatedBy: actor, version: { increment: 1 } } })
        : await tx.agentFlow.create({ data: { agentId, nombre, definicion, estado: 'BORRADOR', createdBy: actor, updatedBy: actor, version: 1 } });
      await this.audit.record({ actorRef: actor, eventType: 'DESARROLLO_FLUJO_DESDE_PLANTILLA', agentId, resourceRef: agent.ref, after: { plantilla: t.id, nombre: t.nombre, version: flow.version } }, tx);
      await this.registrarVersion(tx, agentId, 'PLANTILLA', nombre, definicion, actor, `Plantilla «${t.nombre}»`);
      return { id: flow.id, nombre: flow.nombre, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt };
    });
  }

  private validarDefinicion(def: Record<string, unknown>) {
    const nodes = def['nodes'];
    const connections = def['connections'] ?? [];
    if (!Array.isArray(nodes)) throw new BadRequestException('La definición debe incluir la lista "nodes".');
    if (!Array.isArray(connections)) throw new BadRequestException('"connections" debe ser una lista.');
    if (nodes.length > MAX_NODOS) throw new BadRequestException(`Un flujo admite hasta ${MAX_NODOS} nodos.`);
    if (connections.length > MAX_CONEXIONES) throw new BadRequestException(`Un flujo admite hasta ${MAX_CONEXIONES} conexiones.`);
    if (Buffer.byteLength(JSON.stringify(def), 'utf8') > MAX_BYTES) {
      throw new PayloadTooLargeException('El flujo supera el tope de 512 KB.');
    }
    for (const n of nodes) {
      if (!n || typeof n !== 'object' || typeof (n as { id?: unknown }).id !== 'string' || typeof (n as { type?: unknown }).type !== 'string') {
        throw new BadRequestException('Cada nodo necesita "id" y "type" de texto.');
      }
    }
    if (contieneSecreto(nodes)) throw new BadRequestException(MENSAJE_SECRETOS);
  }
}

/** Busca recursivamente claves tipo secreto o valores con forma de credencial. */
export function contieneSecreto(valor: unknown, profundidad = 0): boolean {
  if (profundidad > 12) return false;
  if (typeof valor === 'string') return VALOR_SECRETO.test(valor.trim());
  if (Array.isArray(valor)) return valor.some((v) => contieneSecreto(v, profundidad + 1));
  if (valor && typeof valor === 'object') {
    return Object.entries(valor as Record<string, unknown>).some(
      ([k, v]) => CLAVE_SECRETA.test(k) || contieneSecreto(v, profundidad + 1),
    );
  }
  return false;
}
