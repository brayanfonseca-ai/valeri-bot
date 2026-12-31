import { BadGatewayException, BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { AgentcoreService, mensajeSeguro } from '../desarrollo/agentcore.service';
import { correosDesarrollo } from '../desarrollo/desarrollo.guard';
import { ConexionesAccess } from './conexiones.access';
import { cifrarSecretos, descifrarSecretos } from './conexiones-boveda';
import {
  CLAVE_NOMBRES_SECRETOS, SECRETOS_POR_TIPO, TipoConexion, normalizarConfig, validarSecretos,
} from './conexiones-tipos';
import { CrearConexionDto, EditarConexionDto } from './dto/conexion.dto';

export const META_TIMEOUT_MS = 15_000;
const PREFIJO_REF = 'CON';

type Fila = Prisma.ConnectionGetPayload<{ include: { owner: { select: { id: true; displayName: true } }; _count: { select: { shares: true } } } }>;
type Config = Record<string, unknown>;

/** Campos del nodo del editor que vienen de la conexión (el servidor los sobrescribe al guardar y publicar). */
export const CAMPOS_VINCULADOS: Record<'canal' | 'agente_ia' | 'webhook', string[]> = {
  canal: ['canalTipo', 'nombreNumero', 'phoneNumberId', 'wabaId', 'tokenVar'],
  agente_ia: ['harnessArn', 'qualifier'],
  webhook: ['entradaTipo', 'path', 'verifyTokenVar', 'evento'],
};
/** Valor de `tokenVar` en un Canal vinculado: el secreto vive cifrado en la conexión, no en una variable de entorno. */
export const tokenVarDe = (ref: string) => `CONEXION:${ref}`;
/** Token de verificación del webhook de Meta (secreto `verifyToken` cifrado en la conexión). */
export const verifyVarDe = (ref: string) => `CONEXION:${ref}:VERIFY`;
/** Ruta del webhook de una conexión de Meta: la definida en la conexión o una derivada de su referencia. */
export const webhookPathDe = (ref: string, config: Record<string, unknown>) =>
  txtSeguro(config['webhookPath']) || `/webhook/meta/${ref.toLowerCase()}`;
function txtSeguro(v: unknown) { return (v === undefined || v === null ? '' : String(v)).trim(); }

const txt = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

@Injectable()
export class ConexionesService {
  private readonly log = new Logger(ConexionesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
    private readonly access: ConexionesAccess,
    private readonly agentcore: AgentcoreService,
  ) {}

  private readonly incluir = { owner: { select: { id: true, displayName: true } }, _count: { select: { shares: true } } } as const;

  // ------------------------------------------------------------------ Presentación (nunca secretos)

  private nombresSecretos(config: Config): string[] {
    const v = config[CLAVE_NOMBRES_SECRETOS];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }

  private configPublica(config: Config): Config {
    const c = { ...config };
    delete c[CLAVE_NOMBRES_SECRETOS];
    return c;
  }

  private vista(f: Fila, admin: boolean) {
    const config = (f.config ?? {}) as Config;
    const guardados = new Set(this.nombresSecretos(config));
    const secretosConfigurados = Object.fromEntries(SECRETOS_POR_TIPO[f.tipo as TipoConexion].map((k) => [k, guardados.has(k)]));
    return {
      id: f.id, ref: f.ref, nombre: f.nombre, tipo: f.tipo, descripcion: f.descripcion, estado: f.estado,
      config: this.configPublica(config), secretosConfigurados,
      owner: { id: f.owner.id, nombre: f.owner.displayName },
      ...(admin ? { compartidos: f._count.shares } : {}),
      createdAt: f.createdAt, updatedAt: f.updatedAt,
    };
  }

  // ------------------------------------------------------------------ Acceso

  /** Carga la conexión si el usuario puede verla (admin: todas; resto: compartidas con él). Si no, 404 (no revela que existe). */
  private async cargarVisible(id: string, userId: string): Promise<{ f: Fila; admin: boolean }> {
    const admin = await this.access.esAdmin(userId);
    const f = await this.prisma.connection.findUnique({ where: { id }, include: this.incluir });
    if (!f) throw new NotFoundException('Conexión no encontrada.');
    if (!admin) {
      const s = await this.prisma.connectionShare.findUnique({ where: { connectionId_userId: { connectionId: id, userId } } });
      if (!s) throw new NotFoundException('Conexión no encontrada.');
    }
    return { f, admin };
  }

  async listar(userId: string) {
    const admin = await this.access.esAdmin(userId);
    const fs = await this.prisma.connection.findMany({
      where: admin ? {} : { shares: { some: { userId } } },
      include: this.incluir,
      orderBy: [{ estado: 'asc' }, { nombre: 'asc' }],
    });
    return fs.map((f) => this.vista(f, admin));
  }

  async obtener(id: string, userId: string) {
    const { f, admin } = await this.cargarVisible(id, userId);
    return this.vista(f, admin);
  }

  /** Para el editor: conexiones ACTIVE visibles para el usuario, sin secretos. */
  async disponibles(userId: string) {
    const admin = await this.access.esAdmin(userId);
    const fs = await this.prisma.connection.findMany({
      where: { estado: 'ACTIVE', ...(admin ? {} : { shares: { some: { userId } } }) },
      include: this.incluir,
      orderBy: { nombre: 'asc' },
    });
    return fs.map((f) => {
      const v = this.vista(f, false);
      return { id: v.id, ref: v.ref, nombre: v.nombre, tipo: v.tipo, descripcion: v.descripcion, config: v.config, secretosConfigurados: v.secretosConfigurados, owner: v.owner };
    });
  }

  // ------------------------------------------------------------------ Escritura (solo admin; el guard ya lo exige)

  /** Mezcla secretos: vacío = no cambiar; `borrar` = quitar. Devuelve el blob cifrado (o null) y los nombres guardados. */
  private mezclarSecretos(
    tipo: TipoConexion, id: string, config: Config, previoBlob: string | null, entrantes: Record<string, string> | undefined, borrar: string[] = [],
  ): { blob: string | null; nombres: string[]; cambiados: string[] } {
    const nuevos: Record<string, string> = {};
    for (const [k, v] of Object.entries(entrantes ?? {})) {
      if (typeof v !== 'string') throw new BadRequestException(`El secreto «${k}» debe ser texto.`);
      if (v.trim()) nuevos[k] = v.trim();
    }
    for (const k of borrar) if (!SECRETOS_POR_TIPO[tipo].includes(k)) throw new BadRequestException(`«${k}» no es un secreto de este tipo de conexión.`);
    validarSecretos(tipo, nuevos, config);
    // AWS en modo servidor no guarda claves: se borran las que hubiera.
    const forzarBorrado = tipo === 'AWS' && config['modo'] !== 'claves' ? SECRETOS_POR_TIPO.AWS : [];
    const quitar = new Set([...borrar, ...forzarBorrado]);
    const nombresPrevios = previoBlob ? this.nombresSecretos(config) : [];
    if (!Object.keys(nuevos).length && ![...quitar].some((k) => nombresPrevios.includes(k))) {
      return { blob: previoBlob, nombres: nombresPrevios, cambiados: [] };
    }
    const actuales = previoBlob && nombresPrevios.length ? descifrarSecretos(previoBlob, id) : {};
    for (const k of quitar) delete actuales[k];
    Object.assign(actuales, nuevos);
    const nombres = Object.keys(actuales).sort();
    const cambiados = [...new Set([...Object.keys(nuevos), ...[...quitar].filter((k) => nombresPrevios.includes(k))])].sort();
    return { blob: nombres.length ? cifrarSecretos(actuales, id) : null, nombres, cambiados };
  }

  async crear(dto: CrearConexionDto, userId: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const tipo = dto.tipo;
    const config = normalizarConfig(tipo, dto.config);
    if (tipo === 'AGENTCORE' && config['awsConnectionId']) await this.validarAwsVinculada(String(config['awsConnectionId']));
    const id = randomUUID();
    const sec = this.mezclarSecretos(tipo, id, config, null, dto.secretos);
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next(PREFIJO_REF, tx);
      const f = await tx.connection.create({
        data: {
          id, ref, nombre: dto.nombre.trim(), tipo, descripcion: dto.descripcion?.trim() ?? '',
          config: { ...config, [CLAVE_NOMBRES_SECRETOS]: sec.nombres } as Prisma.InputJsonValue,
          secretos: sec.blob, estado: 'ACTIVE', ownerId: userId,
        },
        include: this.incluir,
      });
      await this.audit.record({ actorRef: actor, eventType: 'CONEXION_CREAR', resourceRef: ref, after: { tipo, nombre: f.nombre, config, secretos: sec.nombres } }, tx);
      return this.vista(f, true);
    });
  }

  async editar(id: string, dto: EditarConexionDto, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const previa = await this.prisma.connection.findUnique({ where: { id } });
    if (!previa) throw new NotFoundException('Conexión no encontrada.');
    const tipo = previa.tipo as TipoConexion;
    const configPrevia = (previa.config ?? {}) as Config;
    const base = dto.config ? normalizarConfig(tipo, { ...this.configPublica(configPrevia), ...dto.config }) : this.configPublica(configPrevia);
    if (tipo === 'AGENTCORE' && base['awsConnectionId']) await this.validarAwsVinculada(String(base['awsConnectionId']));
    // Los nombres previos se leen de la config guardada (no de la nueva).
    const sec = this.mezclarSecretos(tipo, id, { ...base, [CLAVE_NOMBRES_SECRETOS]: this.nombresSecretos(configPrevia) }, previa.secretos, dto.secretos, dto.borrarSecretos);
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.connection.update({
        where: { id },
        data: {
          ...(dto.nombre !== undefined ? { nombre: dto.nombre.trim() } : {}),
          ...(dto.descripcion !== undefined ? { descripcion: dto.descripcion.trim() } : {}),
          config: { ...base, [CLAVE_NOMBRES_SECRETOS]: sec.nombres } as Prisma.InputJsonValue,
          secretos: sec.blob,
        },
        include: this.incluir,
      });
      await this.audit.record(
        {
          actorRef: actor, eventType: 'CONEXION_EDITAR', resourceRef: f.ref,
          before: { nombre: previa.nombre, config: this.configPublica(configPrevia) },
          after: { nombre: f.nombre, config: base, secretosCambiados: sec.cambiados },
        },
        tx,
      );
      return this.vista(f, true);
    });
  }

  async cambiarEstado(id: string, estado: 'ACTIVE' | 'INACTIVE', actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const previa = await this.prisma.connection.findUnique({ where: { id } });
    if (!previa) throw new NotFoundException('Conexión no encontrada.');
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.connection.update({ where: { id }, data: { estado }, include: this.incluir });
      await this.audit.record({ actorRef: actor, eventType: 'CONEXION_ESTADO', resourceRef: f.ref, before: { estado: previa.estado }, after: { estado } }, tx);
      return this.vista(f, true);
    });
  }

  private async validarAwsVinculada(awsId: string) {
    const a = await this.prisma.connection.findUnique({ where: { id: awsId }, select: { tipo: true } });
    if (!a || a.tipo !== 'AWS') throw new BadRequestException('awsConnectionId debe ser una conexión de tipo AWS.');
  }

  // ------------------------------------------------------------------ Compartir

  async compartidos(id: string) {
    const f = await this.prisma.connection.findUnique({ where: { id }, select: { id: true } });
    if (!f) throw new NotFoundException('Conexión no encontrada.');
    const ss = await this.prisma.connectionShare.findMany({
      where: { connectionId: id },
      include: { user: { select: { id: true, ref: true, displayName: true, email: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return ss.map((s) => ({ userId: s.user.id, ref: s.user.ref, nombre: s.user.displayName, email: s.user.email, estado: s.user.status, createdBy: s.createdBy, createdAt: s.createdAt }));
  }

  /** Usuarios ACTIVOS del portal cuyo correo está en DESARROLLO_EMAILS, sin el propio administrador. */
  async usuariosElegibles(adminId: string) {
    const correos = correosDesarrollo();
    if (!correos.length) return [];
    const us = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', id: { not: adminId }, email: { not: null } },
      select: { id: true, ref: true, displayName: true, email: true },
      orderBy: { displayName: 'asc' },
    });
    return us.filter((u) => correos.includes((u.email ?? '').trim().toLowerCase())).map((u) => ({ id: u.id, ref: u.ref, nombre: u.displayName, email: u.email }));
  }

  async compartir(id: string, userId: string, adminId: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const f = await this.prisma.connection.findUnique({ where: { id }, select: { id: true, ref: true } });
    if (!f) throw new NotFoundException('Conexión no encontrada.');
    if (userId === adminId) throw new BadRequestException('No hace falta compartir la conexión contigo mismo.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, ref: true, email: true, status: true } });
    if (!u) throw new BadRequestException('El usuario no existe.');
    if (u.status !== 'ACTIVE') throw new BadRequestException('Solo se puede compartir con usuarios ACTIVOS del portal.');
    if (!u.email || !correosDesarrollo().includes(u.email.trim().toLowerCase())) {
      throw new BadRequestException('Solo se puede compartir con usuarios que tienen acceso a Desarrollo (DESARROLLO_EMAILS).');
    }
    return this.prisma.$transaction(async (tx) => {
      const existe = await tx.connectionShare.findUnique({ where: { connectionId_userId: { connectionId: id, userId } } });
      if (!existe) {
        await tx.connectionShare.create({ data: { connectionId: id, userId, createdBy: actor } });
        await this.audit.record({ actorRef: actor, eventType: 'CONEXION_COMPARTIR', resourceRef: f.ref, after: { usuario: u.ref } }, tx);
      }
      return { ok: true as const, yaCompartida: !!existe };
    });
  }

  async retirar(id: string, userId: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const f = await this.prisma.connection.findUnique({ where: { id }, select: { id: true, ref: true } });
    if (!f) throw new NotFoundException('Conexión no encontrada.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { ref: true } });
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.connectionShare.deleteMany({ where: { connectionId: id, userId } });
      if (r.count) await this.audit.record({ actorRef: actor, eventType: 'CONEXION_RETIRAR', resourceRef: f.ref, before: { usuario: u?.ref ?? userId } }, tx);
      return { ok: true as const, retirado: r.count > 0 };
    });
  }

  // ------------------------------------------------------------------ Probar

  /** Admin o usuario con quien está compartida. Nunca devuelve ni registra secretos. */
  async probar(id: string, userId: string, actorRef: string) {
    const actor = (actorRef || 'desconocido').slice(0, 16);
    const { f } = await this.cargarVisible(id, userId);
    const inicio = Date.now();
    const registrar = (resultado: string) =>
      this.audit
        .record({ actorRef: actor, eventType: 'CONEXION_PROBAR', resourceRef: f.ref, after: { tipo: f.tipo, resultado, latenciaMs: Date.now() - inicio }, result: 'OK' })
        .catch((e) => this.log.warn(`No se pudo auditar la prueba de ${f.ref}: ${mensajeSeguro(e)}`));
    try {
      const config = (f.config ?? {}) as Config;
      let r: Record<string, unknown>;
      if (f.tipo === 'META_WHATSAPP') r = await this.probarMeta(f, config);
      else if (f.tipo === 'AWS') r = await this.probarAws(f, config);
      else r = await this.probarAgentcore(f, config, userId, actor);
      await registrar('ok');
      return { ok: true as const, tipo: f.tipo, latencyMs: Date.now() - inicio, ...r };
    } catch (e) {
      const nombre = String((e as { name?: string })?.name || 'Error').slice(0, 60);
      await registrar(`error:${nombre}`);
      throw e;
    }
  }

  private secretosDe(f: { id: string; secretos: string | null }): Record<string, string> {
    return descifrarSecretos(f.secretos, f.id);
  }

  private async probarMeta(f: Fila, config: Config) {
    const { token } = this.secretosDe(f);
    if (!token) throw new BadRequestException('Falta el token de acceso de la conexión: edítala y guárdalo para poder probarla.');
    const version = txt(config['version']) || 'v26.0';
    const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(txt(config['phoneNumberId']))}?fields=display_phone_number,verified_name,quality_rating`;
    let res: Response;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(META_TIMEOUT_MS) });
    } catch (e) {
      const n = (e as { name?: string })?.name;
      if (n === 'TimeoutError' || n === 'AbortError') throw new BadGatewayException(`Meta no respondió en ${META_TIMEOUT_MS / 1000} s.`);
      throw new BadGatewayException(`No se pudo contactar a Meta: ${this.limpiar(mensajeSeguro(e), token)}`);
    }
    const cuerpo = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; type?: string }; display_phone_number?: string; verified_name?: string; quality_rating?: string };
    if (!res.ok || cuerpo.error) {
      const m = this.limpiar(String(cuerpo.error?.message ?? `HTTP ${res.status}`), token).slice(0, 200);
      throw new BadGatewayException({ statusCode: 502, error: 'Meta', message: `Meta respondió ${res.status}${cuerpo.error?.code ? ` (código ${cuerpo.error.code})` : ''}: ${m}` });
    }
    const webhook = await this.revisarWebhookMeta(f, config, token, version);
    return { numero: cuerpo.display_phone_number ?? null, nombreVerificado: cuerpo.verified_name ?? null, calidad: cuerpo.quality_rating ?? null, webhook };
  }

  /**
   * Hace que Meta envíe los mensajes de la cuenta (WABA) de esta conexión a su webhook del portal
   * (POST /{waba}/subscribed_apps con override_callback_uri). Meta verifica la URL con el token de verificación
   * de la conexión antes de aceptar. Afecta a TODOS los números de esa cuenta. Solo administradores; se audita.
   */
  async apuntarWebhook(id: string, origen: string, actorRef: string) {
    const c = await this.prisma.connection.findUnique({ where: { id } });
    if (!c || c.tipo !== 'META_WHATSAPP') throw new BadRequestException('La conexión no existe o no es de WhatsApp.');
    if (c.estado !== 'ACTIVE') throw new BadRequestException(`La conexión ${c.ref} está inactiva: actívela primero.`);
    const config = (c.config ?? {}) as Config;
    const s = this.secretosDe(c);
    if (!s['token']) throw new BadRequestException('Falta el «Token de acceso» de la conexión. Edítela y péguelo antes de apuntar el webhook.');
    if (!s['verifyToken']) throw new BadRequestException('Falta el «Token de verificación del webhook» de la conexión. Edítela y escriba uno antes de apuntar el webhook.');
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(origen)) throw new BadRequestException('No se pudo determinar la dirección pública del portal.');
    const version = txt(config['version']) || 'v26.0';
    const waba = txt(config['wabaId']);
    // Bots propios (Valeri «/webhook», Paula «/paula/webhook») usan su ruta; si no hay, el canal genérico del portal.
    const propia = txt(config['webhookPath']);
    const url = propia ? `${origen}${propia}` : `${origen}/api/v1/canal/whatsapp/${c.ref}/webhook`;
    const antes = await this.revisarWebhookMeta(c as unknown as Fila, config, s['token'], version);
    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(waba)}/subscribed_apps`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s['token']}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ override_callback_uri: url, verify_token: s['verifyToken'] }),
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
    } catch (e) {
      throw new BadGatewayException(`No se pudo contactar a Meta: ${this.limpiar(mensajeSeguro(e), s['token'])}`);
    }
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number } };
    const ok = res.ok && !j.error && j.success !== false;
    await this.audit
      .record({ actorRef: (actorRef || 'desconocido').slice(0, 16), eventType: 'CONEXION_APUNTAR_WEBHOOK', resourceRef: c.ref, before: { destino: ((antes as { apps?: { destino: string }[] }).apps ?? []).map((a) => a.destino).join(', ') }, after: { destino: url, resultado: ok ? 'ok' : `error ${res.status}` }, result: 'OK' })
      .catch((e) => this.log.warn(`No se pudo auditar el cambio de webhook de ${c.ref}: ${mensajeSeguro(e)}`));
    if (!ok) {
      const m = this.limpiar(String(j.error?.message ?? `HTTP ${res.status}`), s['token']).slice(0, 220);
      throw new BadGatewayException(`Meta no aceptó el cambio${j.error?.code ? ` (código ${j.error.code})` : ''}: ${m}. Si dice que no pudo verificar la URL, revise que el token de verificación de la conexión sea el mismo que espera Meta.`);
    }
    const despues = await this.revisarWebhookMeta(c as unknown as Fila, config, s['token'], version);
    return { url, antes: antes.aviso, despues: despues.aviso, ok: despues.ok };
  }

  /**
   * Deshace «Recibir mensajes aquí»: vuelve la cuenta al destino que tenía antes (según la auditoría).
   * Si antes no había redirección, la quita y Meta vuelve a usar la URL configurada en la app.
   * Si había otra URL, se vuelve a poner con el token de verificación de la conexión. Solo administradores; se audita.
   */
  async restaurarWebhook(id: string, actorRef: string) {
    const c = await this.prisma.connection.findUnique({ where: { id } });
    if (!c || c.tipo !== 'META_WHATSAPP') throw new BadRequestException('La conexión no existe o no es de WhatsApp.');
    const config = (c.config ?? {}) as Config;
    const s = this.secretosDe(c);
    if (!s['token']) throw new BadRequestException('Falta el «Token de acceso» de la conexión.');
    const prev = await this.prisma.auditEvent.findFirst({
      where: { eventType: 'CONEXION_APUNTAR_WEBHOOK', resourceRef: c.ref },
      orderBy: { createdAt: 'asc' },
    });
    if (!prev) throw new BadRequestException(`No hay un cambio de webhook registrado para ${c.ref}: no hay nada que deshacer.`);
    const fila = prev as unknown as Record<string, unknown>;
    const campoAntes = Object.keys(fila).find((k) => /^before/i.test(k));
    const antesObj = (campoAntes ? fila[campoAntes] : null) as Config | string | null;
    const antesCfg = (typeof antesObj === 'string' ? JSON.parse(antesObj || '{}') : antesObj ?? {}) as Config;
    const antes = txt(antesCfg['destino']).split(',')[0].trim();
    const version = txt(config['version']) || 'v26.0';
    const waba = txt(config['wabaId']);
    const body: Record<string, string> = antes ? { override_callback_uri: antes, verify_token: s['verifyToken'] ?? '' } : {};
    let res: Response;
    try {
      res = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(waba)}/subscribed_apps`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s['token']}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
    } catch (e) {
      throw new BadGatewayException(`No se pudo contactar a Meta: ${this.limpiar(mensajeSeguro(e), s['token'])}`);
    }
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number } };
    const ok = res.ok && !j.error && j.success !== false;
    await this.audit
      .record({ actorRef: (actorRef || 'desconocido').slice(0, 16), eventType: 'CONEXION_RESTAURAR_WEBHOOK', resourceRef: c.ref, after: { destino: antes || '(URL de la app)', resultado: ok ? 'ok' : `error ${res.status}` }, result: 'OK' })
      .catch((e) => this.log.warn(`No se pudo auditar la restauración de webhook de ${c.ref}: ${mensajeSeguro(e)}`));
    if (!ok) {
      const m = this.limpiar(String(j.error?.message ?? `HTTP ${res.status}`), s['token']).slice(0, 220);
      throw new BadGatewayException(`Meta no aceptó volver al destino anterior${j.error?.code ? ` (código ${j.error.code})` : ''}: ${m}`);
    }
    const despues = await this.revisarWebhookMeta(c as unknown as Fila, config, s['token'], version);
    return { destino: antes || 'la URL configurada en la app de Meta', despues: despues.aviso, ok: true };
  }

  /**
   * Solo lectura: ¿la cuenta de WhatsApp (WABA) tiene una app suscrita que entregue los mensajes? Si no hay ninguna,
   * Meta NO envía los mensajes a ningún webhook (el número recibe pero nadie contesta). Nunca lanza.
   */
  private async revisarWebhookMeta(f: Fila, config: Config, token: string, version: string) {
    const waba = txt(config['wabaId']);
    const ruta = `/api/v1/canal/whatsapp/${f.ref}/webhook`;
    try {
      const res = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(waba)}/subscribed_apps`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
      const j = (await res.json().catch(() => ({}))) as { data?: { whatsapp_business_api_data?: { name?: string; id?: string }; override_callback_uri?: string }[]; error?: { message?: string } };
      if (!res.ok || j.error) return { ok: false, aviso: `No se pudo revisar la suscripción del webhook en Meta: ${this.limpiar(String(j.error?.message ?? `HTTP ${res.status}`), token).slice(0, 160)}` };
      const apps = (j.data ?? []).map((a) => ({ app: a.whatsapp_business_api_data?.name ?? a.whatsapp_business_api_data?.id ?? 'app', destino: a.override_callback_uri ?? '' }));
      // Números de la misma cuenta: si se cambia la URL de la cuenta, TODOS estos números cambian de destino.
      let numerosCuenta: string[] = [];
      try {
        const rn = await fetch(`https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(waba)}/phone_numbers?fields=display_phone_number,verified_name`, {
          headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(META_TIMEOUT_MS),
        });
        const jn = (await rn.json().catch(() => ({}))) as { data?: { id?: string; display_phone_number?: string; verified_name?: string }[] };
        numerosCuenta = (jn.data ?? []).map((n) => `${n.display_phone_number ?? '?'} (${n.verified_name ?? 'sin nombre'}, id ${n.id ?? '?'})`);
      } catch { /* informativo */ }
      const nota = numerosCuenta.length ? ` Números de esta cuenta: ${numerosCuenta.join('; ')}.` : '';
      if (!apps.length) {
        return { ok: false, apps, aviso: 'La cuenta de WhatsApp NO tiene ninguna app suscrita: Meta no está enviando los mensajes a ningún webhook. En Meta for Developers abra la app → WhatsApp → Configuración de la API y pulse «Suscribir webhooks» (o «Suscribirse») para esta cuenta.' };
      }
      const conDestino = apps.filter((a) => a.destino);
      if (conDestino.length && !conDestino.some((a) => a.destino.includes(ruta))) {
        return { ok: false, apps, numerosCuenta, aviso: `La cuenta envía los mensajes a otra URL (${conDestino.map((a) => a.destino).join(', ')}), no a la de esta conexión (${ruta}).${nota}` };
      }
      return { ok: true, apps, numerosCuenta, aviso: `Suscripción activa (${apps.map((a) => a.app).join(', ')}). Revise que la URL del webhook de esa app sea la de esta conexión y que el campo «messages» esté suscrito.${nota}` };
    } catch (e) {
      return { ok: false, aviso: `No se pudo revisar la suscripción del webhook en Meta: ${this.limpiar(mensajeSeguro(e), token).slice(0, 160)}` };
    }
  }

  /** Credenciales de una conexión AWS: undefined = cadena estándar del servidor. */
  private credencialesAws(f: { id: string; secretos: string | null; config: Prisma.JsonValue }) {
    const config = (f.config ?? {}) as Config;
    if (config['modo'] !== 'claves') return undefined;
    const s = this.secretosDe(f);
    if (!s['accessKeyId'] || !s['secretAccessKey']) throw new BadRequestException("La conexión AWS está en modo 'claves' pero le faltan accessKeyId o secretAccessKey.");
    return { accessKeyId: s['accessKeyId'], secretAccessKey: s['secretAccessKey'] };
  }

  private async probarAws(f: Fila, config: Config) {
    const credentials = this.credencialesAws(f);
    const client = new STSClient({ region: txt(config['region']) || 'us-east-2', ...(credentials ? { credentials } : {}) });
    try {
      const r = await client.send(new GetCallerIdentityCommand({}), { abortSignal: AbortSignal.timeout(META_TIMEOUT_MS) });
      return { account: r.Account ?? null, arn: r.Arn ?? null, modo: config['modo'] };
    } catch (e) {
      const nombre = String((e as { name?: string })?.name || 'Error').slice(0, 60);
      throw new BadGatewayException({ statusCode: 502, error: nombre, message: `${nombre}: ${this.limpiar(mensajeSeguro(e), credentials?.secretAccessKey)}` });
    } finally {
      client.destroy();
    }
  }

  private async probarAgentcore(f: Fila, config: Config, userId: string, actor: string) {
    const opciones = await this.opcionesAgentcore(f.ref, config);
    const r = await this.agentcore.probar(
      { arn: txt(config['harnessArn']), qualifier: txt(config['qualifier']) || undefined, message: 'Responde solo: OK' },
      userId, actor, opciones,
    );
    return { texto: r.text, latencyMs: r.latencyMs };
  }

  /** Región y, si hay conexión AWS vinculada en modo 'claves', sus credenciales descifradas. */
  private async opcionesAgentcore(ref: string, config: Config) {
    const awsId = txt(config['awsConnectionId']);
    let credentials: { accessKeyId: string; secretAccessKey: string } | undefined;
    if (awsId) {
      const a = await this.prisma.connection.findUnique({ where: { id: awsId } });
      if (!a || a.tipo !== 'AWS') throw new BadRequestException('La conexión AWS vinculada no existe.');
      if (a.estado !== 'ACTIVE') throw new BadRequestException(`La conexión AWS vinculada (${a.ref}) está inactiva.`);
      credentials = this.credencialesAws(a);
    }
    return { region: txt(config['region']) || undefined, credentials, origenConexion: ref };
  }

  private limpiar(m: string, secreto?: string) {
    let s = m;
    if (secreto && secreto.length >= 6) s = s.split(secreto).join('[secreto]');
    return s.replace(/EAA[A-Za-z0-9]{20,}/g, '[token]');
  }

  // ------------------------------------------------------------------ Integración con Desarrollo

  /**
   * Para POST /admin/desarrollo/agentcore/probar con `conexionId`: valida acceso y estado y devuelve el ARN/qualifier
   * de la conexión junto con las opciones de invocación.
   */
  async paraProbarAgentcore(conexionId: string, userId: string) {
    const c = await this.conexionUsable(conexionId, userId);
    if (c.tipo !== 'AGENTCORE') throw new BadRequestException(`La conexión ${c.ref} no es de tipo AgentCore.`);
    const config = (c.config ?? {}) as Config;
    return { arn: txt(config['harnessArn']), qualifier: txt(config['qualifier']) || undefined, opciones: await this.opcionesAgentcore(c.ref, config) };
  }

  /**
   * Credencial AWS fijada en un Agente IA: valida acceso y estado y devuelve región y, en modo 'claves', las claves
   * descifradas (undefined = cadena estándar del servidor). Nunca sale del servidor.
   */
  async paraCredencialAws(conexionId: string, userId: string) {
    const a = await this.conexionUsable(conexionId, userId);
    if (a.tipo !== 'AWS') throw new BadRequestException(`La conexión ${a.ref} no es de tipo AWS.`);
    const config = (a.config ?? {}) as Config;
    return { region: txt(config['region']) || undefined, credentials: this.credencialesAws(a) };
  }

  // ------------------------------------------------------------------ Canal WhatsApp (webhook público, sin sesión de usuario)

  /** Conexión META_WHATSAPP ACTIVE por ref, con secretos descifrados. Solo para el servidor; null si no existe o no aplica. */
  async paraCanalWhatsapp(ref: string) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(ref)) return null;
    const c = await this.prisma.connection.findUnique({ where: { ref: ref.toUpperCase() } });
    if (!c || c.tipo !== 'META_WHATSAPP' || c.estado !== 'ACTIVE') return null;
    const config = (c.config ?? {}) as Config;
    const s = this.secretosDe(c);
    return {
      ref: c.ref,
      /** Ruta propia del bot (Valeri «/webhook», Paula «/paula/webhook»); '' = la atiende el canal genérico. */
      webhookPath: txt(config['webhookPath']),
      phoneNumberId: txt(config['phoneNumberId']),
      version: txt(config['version']) || 'v26.0',
      token: s['token'] ?? '',
      verifyToken: s['verifyToken'] ?? '',
      appSecret: s['appSecret'] ?? '',
    };
  }

  /**
   * Datos para configurar el webhook en Meta: ruta y token de verificación (solo administradores de Conexiones,
   * lo exige el guard). Se audita la consulta, nunca el valor.
   */
  async datosWebhook(ref: string, actorRef: string) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(ref)) throw new BadRequestException('Referencia de conexión no válida.');
    const c = await this.prisma.connection.findUnique({ where: { ref: ref.toUpperCase() } });
    if (!c || c.tipo !== 'META_WHATSAPP') throw new BadRequestException(`No existe una conexión de WhatsApp ${ref}.`);
    const verifyToken = this.secretosDe(c)['verifyToken'] ?? '';
    await this.audit
      .record({ actorRef: (actorRef || 'desconocido').slice(0, 16), eventType: 'CONEXION_VER_TOKEN', resourceRef: c.ref, after: { configurado: !!verifyToken }, result: 'OK' })
      .catch((e) => this.log.warn(`No se pudo auditar la consulta del token de ${c.ref}: ${mensajeSeguro(e)}`));
    return { ref: c.ref, estado: c.estado, ruta: `/api/v1/canal/whatsapp/${c.ref}/webhook`, verifyToken };
  }

  /**
   * Resuelve el Agente IA de un flujo igual que «Probar» (desarrollo.controller), pero sin usuario de portal:
   * conexión AGENTCORE (ARN/qualifier/región/AWS) o ARN del nodo; la conexión AWS del nodo reemplaza las credenciales.
   */
  async paraAgenteIaCanal(data: Record<string, unknown>) {
    const conexionId = txt(data['conexionId']);
    const awsId = txt(data['awsConexionId']);
    const usable = async (id: string, tipo: 'AWS' | 'AGENTCORE') => {
      const c = /^[0-9a-f-]{36}$/i.test(id) ? await this.prisma.connection.findUnique({ where: { id } }) : null;
      if (!c || c.tipo !== tipo || c.estado !== 'ACTIVE') throw new BadRequestException('Conexión del Agente IA no disponible.');
      return c;
    };
    const aws = awsId ? await usable(awsId, 'AWS') : undefined;
    const awsCred = aws ? { region: txt(((aws.config ?? {}) as Config)['region']) || undefined, credentials: this.credencialesAws(aws) } : undefined;
    if (conexionId) {
      const c = await usable(conexionId, 'AGENTCORE');
      const config = (c.config ?? {}) as Config;
      const base = await this.opcionesAgentcore(c.ref, config);
      const opciones = awsCred ? { ...base, credentials: awsCred.credentials, region: base.region ?? awsCred.region } : base;
      return { arn: txt(config['harnessArn']), qualifier: txt(config['qualifier']) || undefined, opciones, deConexion: true };
    }
    const arn = txt(data['harnessArn']);
    const opciones = awsCred ? { credentials: awsCred.credentials, region: arn.split(':')[3] || awsCred.region } : undefined;
    return { arn, qualifier: txt(data['qualifier']) || undefined, opciones, deConexion: false };
  }

  /** Conexión ACTIVE y visible para el usuario; si no, 400 «Conexión no disponible». */
  private async conexionUsable(id: string, userId: string) {
    const admin = await this.access.esAdmin(userId);
    const c = /^[0-9a-f-]{36}$/i.test(id) ? await this.prisma.connection.findUnique({ where: { id } }) : null;
    const visible = !!c && (admin || !!(await this.prisma.connectionShare.findUnique({ where: { connectionId_userId: { connectionId: id, userId } } })));
    if (!c || !visible) throw new BadRequestException(`Conexión no disponible (${id.slice(0, 40)}): no existe o no está compartida contigo.`);
    if (c.estado !== 'ACTIVE') throw new BadRequestException(`Conexión no disponible: ${c.ref} está inactiva.`);
    return c;
  }

  /**
   * Antes de guardar o publicar un flujo: para cada nodo con `conexionId` verifica acceso y estado (400 si no) y
   * SOBRESCRIBE los campos vinculados con los valores actuales de la conexión, ignorando lo que mande el cliente.
   * Devuelve una copia de la definición.
   */
  async aplicarAFlujo(def: Record<string, unknown>, userId: string): Promise<{ definicion: Record<string, unknown>; vinculados: number }> {
    const nodos = Array.isArray(def['nodes']) ? (def['nodes'] as { id: string; type: string; data?: Record<string, unknown> }[]) : [];
    const cache = new Map<string, Awaited<ReturnType<ConexionesService['conexionUsable']>>>();
    let vinculados = 0;
    const nuevos = [];
    for (const n0 of nodos) {
      let n = n0;
      // Credencial AWS de un Agente IA (conexión AWS): se valida y se reescribe su texto; nunca se aceptan claves.
      const awsId = txt(n?.data?.['awsConexionId']);
      if (awsId) {
        let a = cache.get(awsId);
        if (!a) { a = await this.conexionUsable(awsId, userId); cache.set(awsId, a); }
        if (a.tipo !== 'AWS') throw new BadRequestException(`La conexión ${a.ref} no es de tipo AWS: no puede ser la credencial del nodo ${n.id}.`);
        if (n.type !== 'agente_ia') throw new BadRequestException(`El nodo ${n.id} no es un Agente IA: no puede usar la credencial AWS ${a.ref}.`);
        const region = txt(((a.config ?? {}) as Config)['region']);
        n = { ...n, data: { ...(n.data ?? {}), awsConexionId: a.id, awsConexionRef: a.ref, credencialAws: `${a.ref} · ${a.nombre}${region ? ` (${region})` : ''}` } };
        vinculados++;
      } else if (n?.data && txt(n.data['credencialAws'])) {
        n = { ...n, data: { ...n.data, credencialAws: '' } };
      }
      const id = txt(n?.data?.['conexionId']);
      if (!id) { nuevos.push(n); continue; }
      let c = cache.get(id);
      if (!c) { c = await this.conexionUsable(id, userId); cache.set(id, c); }
      const config = (c.config ?? {}) as Config;
      const data: Record<string, unknown> = { ...(n.data ?? {}), conexionId: c.id, conexionRef: c.ref, conexionNombre: c.nombre };
      const tipoNodo = n.type === 'meta' || n.type === 'meta_whatsapp' ? 'canal' : n.type;
      if (c.tipo === 'META_WHATSAPP' && tipoNodo === 'webhook') {
        // Entrada (webhook) definida por la conexión de Meta: ruta y token de verificación no editables.
        Object.assign(data, { entradaTipo: 'webhook', path: webhookPathDe(c.ref, config), verifyTokenVar: verifyVarDe(c.ref), evento: 'Mensaje entrante de WhatsApp' });
      } else if (c.tipo === 'META_WHATSAPP') {
        if (tipoNodo !== 'canal') throw new BadRequestException(`El nodo ${n.id} no es un Canal ni una Entrada: no puede usar la conexión de WhatsApp ${c.ref}.`);
        Object.assign(data, { canalTipo: 'whatsapp', nombreNumero: txt(config['nombreNumero']), phoneNumberId: txt(config['phoneNumberId']), wabaId: txt(config['wabaId']), tokenVar: tokenVarDe(c.ref) });
      } else if (c.tipo === 'AGENTCORE') {
        if (tipoNodo !== 'agente_ia') throw new BadRequestException(`El nodo ${n.id} no es un Agente IA: no puede usar la conexión AgentCore ${c.ref}.`);
        Object.assign(data, { harnessArn: txt(config['harnessArn']), qualifier: txt(config['qualifier']) });
      } else {
        throw new BadRequestException(`La conexión ${c.ref} es de tipo AWS y no se vincula a nodos del flujo.`);
      }
      vinculados++;
      nuevos.push({ ...n, type: tipoNodo, data });
    }
    return { definicion: { ...def, nodes: nuevos }, vinculados };
  }

  /** Para plantillas: quita el vínculo (conexionId/ref/nombre) y deja los campos como estaban. */
  static desvincularParaPlantilla(def: Record<string, unknown>): Record<string, unknown> {
    const nodos = Array.isArray(def['nodes']) ? (def['nodes'] as { data?: Record<string, unknown> }[]) : [];
    return {
      ...def,
      nodes: nodos.map((n) => {
        if (!n?.data || !('conexionId' in n.data || 'conexionRef' in n.data || 'conexionNombre' in n.data || 'awsConexionId' in n.data)) return n;
        const data = { ...n.data };
        delete data['conexionId']; delete data['conexionRef']; delete data['conexionNombre'];
        if ('awsConexionId' in data) { delete data['awsConexionId']; delete data['awsConexionRef']; data['credencialAws'] = ''; }
        return { ...n, data };
      }),
    };
  }
}
