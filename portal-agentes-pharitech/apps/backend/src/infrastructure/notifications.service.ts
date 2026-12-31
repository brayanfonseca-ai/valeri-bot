import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { RefNamesService } from './ref-names.service';
import type { AuditInput } from './audit.service';

/** Categoria de la campana (coincide con NotifCategory del frontend). */
export type NotifTipo = 'security' | 'policies' | 'catalog' | 'sessions' | 'conversations';
export type NotifNivel = 'info' | 'success' | 'warning' | 'danger';
export const NOTIF_TIPOS: NotifTipo[] = ['security', 'policies', 'catalog', 'sessions', 'conversations'];
export const NOTIF_NIVELES: NotifNivel[] = ['info', 'success', 'warning', 'danger'];

export interface NotifInput {
  tipo: NotifTipo;
  nivel: NotifNivel;
  titulo: string;
  texto: string;
  enlace?: string | null;
  origenRef?: string | null;
  clave?: string | null;
}

const ESTADO_ES: Record<string, string> = { ACTIVE: 'activo', SUSPENDED: 'suspendido', INACTIVE: 'inactivo', PENDING: 'pendiente' };
const MAX_POR_USUARIO = 200;

/**
 * Notificaciones persistentes por usuario (tabla notifications). Se generan a partir de los eventos de
 * auditoria (AuditService.record llama a fromAudit) y desde el portal para avisos de conversacion propios.
 * Reglas de contenido: sin nombres internos de infraestructura (funciones, endpoints, ARN, buckets); solo
 * nombres visibles de agentes, habilidades, conexiones y flujos.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger('Notificaciones');

  constructor(
    private readonly prisma: PrismaService,
    private readonly names: RefNamesService,
  ) {}

  // ---------- lectura / estado (siempre del usuario de la sesion) ----------

  async list(userId: string, opts: { soloNoLeidas?: boolean; limite?: number } = {}) {
    const where = { userId, descartada: false, ...(opts.soloNoLeidas ? { leida: false } : {}) };
    const [items, noLeidas] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(opts.limite ?? 50, 1), 100) }),
      this.prisma.notification.count({ where: { userId, descartada: false, leida: false } }),
    ]);
    return { items: items.map(toDto), noLeidas };
  }

  async markRead(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId }, data: { leida: true } });
    if (!r.count) throw new NotFoundException('Notificación no encontrada.');
    return { ok: true as const };
  }

  async markAllRead(userId: string) {
    const r = await this.prisma.notification.updateMany({ where: { userId, leida: false, descartada: false }, data: { leida: true } });
    return { ok: true as const, actualizadas: r.count };
  }

  async dismiss(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId }, data: { descartada: true, leida: true } });
    if (!r.count) throw new NotFoundException('Notificación no encontrada.');
    return { ok: true as const };
  }

  async dismissAll(userId: string) {
    const r = await this.prisma.notification.updateMany({ where: { userId, descartada: false }, data: { descartada: true, leida: true } });
    return { ok: true as const, actualizadas: r.count };
  }

  /**
   * Aviso propio creado desde el portal (p. ej. «Solicitud de asesor» que detecta la vigilancia de
   * Paula/Valeri). Solo para el usuario de la sesion; con `clave` no se duplica.
   */
  async createOwn(userId: string, n: NotifInput) {
    const [row] = await this.createFor([userId], n);
    if (row) return toDto(row);
    const prev = n.clave ? await this.prisma.notification.findUnique({ where: { userId_clave: { userId, clave: n.clave } } }) : null;
    return prev ? toDto(prev) : null;
  }

  // ---------- generacion ----------

  /** Inserta para cada usuario; ignora duplicados por (user_id, clave). Devuelve las filas creadas. */
  async createFor(userIds: string[], n: NotifInput) {
    const unique = [...new Set(userIds)];
    const created = [];
    for (const userId of unique) {
      try {
        if (n.clave) {
          const dup = await this.prisma.notification.findUnique({ where: { userId_clave: { userId, clave: n.clave } } });
          if (dup) continue;
        }
        created.push(await this.prisma.notification.create({
          data: {
            userId, tipo: n.tipo, nivel: n.nivel, titulo: n.titulo.slice(0, 200), texto: n.texto.slice(0, 1000),
            enlace: n.enlace ?? null, origenRef: n.origenRef?.slice(0, 64) ?? null, clave: n.clave?.slice(0, 160) ?? null,
          },
        }));
      } catch (e) {
        // Carrera en la clave unica u otro error: una notificacion nunca debe tumbar la operacion.
        this.log.warn(`No se pudo crear la notificación para ${userId}: ${(e as Error).message}`);
      }
    }
    if (created.length) void this.prune(unique);
    return created;
  }

  /**
   * Se llama DESPUES de registrar un evento de auditoria. Como el evento puede ir dentro de una
   * transaccion que aun no confirma, se espera a que el evento exista (si la transaccion se revierte,
   * nunca aparece y no se notifica nada). Nunca lanza.
   */
  fromAudit(auditRef: string, input: AuditInput) {
    const regla = this.rule(input);
    if (!regla) return;
    void (async () => {
      for (const espera of [300, 1500, 6000]) {
        await new Promise((r) => setTimeout(r, espera));
        const ev = await this.prisma.auditEvent.findUnique({ where: { ref: auditRef }, select: { id: true } }).catch(() => null);
        if (!ev) continue;
        const n = await regla();
        if (n) await this.createFor(n.userIds, { ...n.notif, origenRef: auditRef });
        return;
      }
    })().catch((e) => this.log.warn(`Regla de notificación ${input.eventType}: ${(e as Error).message}`));
  }

  /** Regla por tipo de evento: a quien avisar y con que texto. null = el evento no notifica. */
  private rule(input: AuditInput): (() => Promise<{ userIds: string[]; notif: NotifInput } | null>) | null {
    const t = input.eventType;
    const before = (input.before ?? {}) as Record<string, unknown>;
    const after = (input.after ?? {}) as Record<string, unknown>;
    const ref = input.resourceRef ?? '';

    // Cambios de estado de agentes y habilidades -> administradores (Superadmin y Administrador delegado).
    const agentStatusChange = t === 'UPDATE_AGENT' && before.status !== undefined && after.status !== undefined && before.status !== after.status;
    if (agentStatusChange || t === 'ARCHIVE_AGENT' || t === 'RESTORE_AGENT' || t === 'SET_SKILL_STATUS' || t === 'ARCHIVE_SKILL' || t === 'RESTORE_SKILL') {
      return async () => {
        const nombre = await this.nameOf(ref);
        const esAgente = t.endsWith('_AGENT');
        const obj = esAgente ? `El agente ${nombre}` : `La habilidad ${nombre}`;
        const estado = String(after.status ?? '');
        let titulo: string; let texto: string; let nivel: NotifNivel;
        if (t.startsWith('ARCHIVE')) {
          titulo = esAgente ? `Agente archivado: ${nombre}` : `Habilidad archivada: ${nombre}`;
          texto = `${obj} se archivó y dejó de ofrecerse.${esAgente ? ' Sus habilitaciones por empresa se retiraron.' : ''}`;
          nivel = 'warning';
        } else if (t.startsWith('RESTORE')) {
          titulo = esAgente ? `Agente restaurado: ${nombre}` : `Habilidad restaurada: ${nombre}`;
          texto = `${obj} volvió del archivo como suspendido${esAgente ? ' y sin habilitaciones por empresa' : ''}. Actívalo a propósito cuando corresponda.`;
          nivel = 'info';
        } else {
          const es = (s: string) => { const v = ESTADO_ES[s] ?? s.toLowerCase(); return esAgente ? v : v.replace(/o$/, 'a'); };
          titulo = `${esAgente ? 'Agente' : 'Habilidad'} ${es(estado)}: ${nombre}`;
          texto = `${obj} pasó de ${es(String(before.status))} a ${es(estado)}.`;
          nivel = estado === 'ACTIVE' ? 'success' : 'warning';
        }
        const userIds = await this.adminIds();
        return { userIds, notif: { tipo: 'catalog', nivel, titulo, texto, enlace: esAgente ? '/agentes' : '/habilidades' } };
      };
    }

    // Conexiones y Desarrollo: aviso al propio usuario que hizo la accion.
    if (t.startsWith('CONEXION_') || t.startsWith('DESARROLLO_')) {
      return async () => {
        const actor = await this.userIdByRef(input.actorRef);
        if (!actor) return null;
        const esConexion = t.startsWith('CONEXION_');
        // Solo nombres visibles: si el ref no se resuelve (UUID, 'agentcore'…) no se muestra.
        const resuelto = await this.nameOf(ref, '');
        const nombre = typeof after.nombre === 'string' && after.nombre ? after.nombre : typeof before.nombre === 'string' && before.nombre ? before.nombre : resuelto;
        const fallo = input.result === 'DENEGADO' || (t === 'CONEXION_PROBAR' && after.resultado !== undefined && !okResultado(after.resultado));
        const titulo = TITULO_PROPIO[t] ?? (esConexion ? 'Conexión actualizada' : 'Cambio en Desarrollo');
        const texto = nombre ? `${titulo}: ${nombre}.` : `${titulo}.`;
        return {
          userIds: [actor],
          notif: { tipo: 'catalog', nivel: fallo ? 'danger' : 'success', titulo: fallo ? `${titulo} (con errores)` : titulo, texto, enlace: esConexion ? '/conexiones' : '/desarrollo' },
        };
      };
    }

    // Seguridad: intento fallido de inicio de sesion con una cuenta existente -> a esa cuenta.
    if (t === 'LOGIN_DENIED' && /^USR-\d+$/.test(input.actorRef)) {
      return async () => {
        const id = await this.userIdByRef(input.actorRef);
        return id ? { userIds: [id], notif: { tipo: 'security', nivel: 'warning', titulo: 'Intento de inicio de sesión fallido', texto: 'Alguien intentó entrar con tu cuenta y no lo logró. Si no fuiste tú, cambia tu contraseña.', enlace: '/preferencias' } } : null;
      };
    }
    return null;
  }

  private async nameOf(ref: string, fallback = ref): Promise<string> {
    if (!ref) return fallback;
    const m = await this.names.resolve([ref]);
    return m.get(ref)?.name ?? fallback;
  }

  private async userIdByRef(ref: string) {
    const u = await this.prisma.user.findUnique({ where: { ref }, select: { id: true, status: true } }).catch(() => null);
    return u?.status === 'ACTIVE' ? u.id : null;
  }

  private async adminIds() {
    const rows = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', portalRole: { code: { in: ['SUPERADMIN', 'DELEGATED_ADMIN'] } } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /** Conserva las ultimas MAX_POR_USUARIO por usuario (la tabla no crece sin limite). */
  private async prune(userIds: string[]) {
    for (const userId of userIds) {
      const viejas = await this.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, skip: MAX_POR_USUARIO, select: { id: true } }).catch(() => []);
      if (viejas.length) await this.prisma.notification.deleteMany({ where: { id: { in: viejas.map((v) => v.id) } } }).catch(() => undefined);
    }
  }
}

const TITULO_PROPIO: Record<string, string> = {
  CONEXION_CREAR: 'Conexión creada', CONEXION_EDITAR: 'Conexión editada', CONEXION_ESTADO: 'Estado de conexión cambiado',
  CONEXION_COMPARTIR: 'Conexión compartida', CONEXION_RETIRAR: 'Acceso a conexión retirado', CONEXION_PROBAR: 'Prueba de conexión',
  DESARROLLO_FLUJO_CREADO: 'Flujo creado', DESARROLLO_FLUJO_ACTUALIZADO: 'Flujo guardado', DESARROLLO_PUBLICAR: 'Flujo publicado',
  DESARROLLO_PLANTILLA_CREADA: 'Plantilla de flujo creada', DESARROLLO_PLANTILLA_ACTUALIZADA: 'Plantilla de flujo actualizada',
  DESARROLLO_PLANTILLA_ELIMINADA: 'Plantilla de flujo eliminada', DESARROLLO_FLUJO_DESDE_PLANTILLA: 'Flujo creado desde plantilla',
  DESARROLLO_AGENTCORE_PROBAR: 'Prueba del agente en Desarrollo',
  CANAL_WHATSAPP_MENSAJE: 'Mensaje atendido por WhatsApp',
    CONEXION_VER_TOKEN: 'Token de verificación consultado',
    CONEXION_APUNTAR_WEBHOOK: 'Webhook de Meta apuntado a una conexión',
};

function okResultado(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return /^(ok|exito|éxito|success|correcto)$/i.test(v);
  if (v && typeof v === 'object' && 'ok' in v) return !!(v as { ok: unknown }).ok;
  return true;
}

export interface NotificationDto {
  id: string; tipo: string; nivel: string; titulo: string; texto: string; enlace: string | null;
  origenRef: string | null; leida: boolean; createdAt: string;
}

function toDto(n: { id: string; tipo: string; nivel: string; titulo: string; texto: string; enlace: string | null; origenRef: string | null; leida: boolean; createdAt: Date }): NotificationDto {
  return { id: n.id, tipo: n.tipo, nivel: n.nivel, titulo: n.titulo, texto: n.texto, enlace: n.enlace, origenRef: n.origenRef, leida: n.leida, createdAt: n.createdAt.toISOString() };
}
