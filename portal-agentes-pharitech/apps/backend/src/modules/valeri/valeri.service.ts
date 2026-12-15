import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ValeriSource } from './valeri-source';

export type ValeriPermission = 'conversations.operate' | 'conversations.assign';

/** Texto que recibe la persona cuando el asesor la devuelve al bot (mismo de Paula, sin nombre propio). */
export const VALERI_HANDBACK_TEXT =
  '✅ Tu conversación con nuestro equipo de atención ha finalizado.\n\n' +
  'Gracias por comunicarte con nosotros. Si necesitas realizar otra consulta, ' +
  'escribe *Hola* para volver al menú principal y con gusto te ayudo. 🤖';

/** Ventana (horas) en la que una conversacion cerrada por inactividad se puede reactivar. */
const REACTIVATION_WINDOW_HOURS = Number(process.env.REACTIVATION_WINDOW_HOURS ?? 24);

export interface ValeriActor {
  id: string;
  ref: string;
  name: string;
  superadmin: boolean;
  /** Valor que se guarda en sessions.assigned_to / messages.author_id: jan-<uuid> (sin usuario espejo). */
  mirrorId: string;
  can: (p: ValeriPermission) => boolean;
}

type Tx = Prisma.TransactionClient;

interface LockedSession {
  id: string;
  status: string;
  mode: string;
  close_reason: string | null;
  closed_at: Date | null;
  last_activity_at: Date | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  version: number;
  wa_id: string;
}

const NO_ACTOR = 'Inicia sesión con un usuario activo del portal.';
const mirrorIdOf = (janUserId: string) => `jan-${janUserId}`;

/** Cerrada por inactividad y todavia dentro de la ventana de reactivacion. */
function esReactivable(s: LockedSession) {
  if (s.status !== 'CLOSED' || s.close_reason !== 'TIMEOUT') return false;
  const ref = s.last_activity_at ?? s.closed_at;
  return !!ref && Date.now() <= new Date(ref).getTime() + REACTIVATION_WINDOW_HOURS * 3600_000;
}

/**
 * Operaciones del asesor sobre las conversaciones de Valeri (tomar, asignar, responder, notas, devolver, cerrar).
 * Mismo patron que PaulaService. Las escrituras van a la base `valeri_bot` en una transaccion con
 * `SELECT ... FOR UPDATE` y version+1; el envio por WhatsApp lo hace el bot leyendo outbound_messages.
 */
@Injectable()
export class ValeriService {
  private readonly log = new Logger('Valeri');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly source: ValeriSource,
  ) {}

  // ───────────── actor y auditoria ─────────────

  /** Quien actua (cabecera X-Actor-Id): usuario ACTIVO del portal. Los permisos se validan con require(). */
  async actor(actorId?: string): Promise<ValeriActor> {
    const u = actorId
      ? await this.prisma.user
          .findUnique({ where: { id: actorId }, include: { portalRole: { include: { permissions: { include: { permission: true } } } } } })
          .catch(() => null)
      : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException(NO_ACTOR);
    const superadmin = u.portalRole?.code === 'SUPERADMIN';
    const perms = new Set((u.portalRole?.permissions ?? []).map((rp) => rp.permission?.code));
    return { id: u.id, ref: u.ref, name: u.displayName, superadmin, mirrorId: mirrorIdOf(u.id), can: (p) => superadmin || perms.has(p) };
  }

  require(a: ValeriActor, p: ValeriPermission) {
    if (a.can(p)) return;
    const txt = p === 'conversations.operate' ? '"Atender conversaciones" (conversations.operate)' : '"Asignar conversaciones y administrar el directorio" (conversations.assign)';
    throw new ForbiddenException(`Tu rol no tiene el permiso ${txt}. Pídelo en Roles → Matriz.`);
  }

  private async agentId() {
    const a = await this.prisma.agent.findUnique({ where: { code: 'valeri' }, select: { id: true } }).catch(() => null);
    return a?.id;
  }

  /** Auditoria del portal JAN. Nunca incluye texto de mensajes ni telefonos completos. */
  private async auditJan(a: ValeriActor, eventType: string, resourceRef: string, after?: unknown, before?: unknown) {
    try {
      await this.audit.record({ actorRef: a.ref, eventType, agentId: await this.agentId(), resourceRef, before, after });
    } catch (e) {
      this.log.error(`No se pudo registrar la auditoría ${eventType}: ${(e as Error).message}`);
    }
  }

  /** Auditoria de dominio de Valeri (tabla audit_events de su base). detail = { before, after }. */
  private async auditValeri(tx: Tx, s: { id: string; wa_id: string }, eventType: string, a: ValeriActor, before?: object, after?: object) {
    const detail = JSON.stringify({ before: before ?? null, after: after ?? null });
    await tx.$executeRaw`
      INSERT INTO audit_events (id, event_type, wa_id, session_id, detail, actor_id, actor_name, source, created_at)
      VALUES (${randomUUID()}, ${eventType}, ${s.wa_id}, ${s.id}, ${detail}::jsonb, ${a.mirrorId}, ${a.name}, 'WEB', now())`;
  }

  private async lock(tx: Tx, id: string): Promise<LockedSession> {
    const rows = await tx.$queryRaw<LockedSession[]>`
      SELECT s.id, s.status::text AS status, s.mode, s.close_reason::text AS close_reason, s.closed_at, s.last_activity_at,
             s.assigned_to, s.assigned_to_name, s.version, s.wa_id
        FROM sessions s WHERE s.id = ${id} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Conversación no encontrada.');
    return rows[0];
  }

  /** Autorizacion de recurso (igual que Paula): el asesor solo opera lo asignado a el; quien tiene "assign" opera cualquiera. */
  private ownerOrSupervisor(a: ValeriActor, s: LockedSession) {
    if (a.can('conversations.assign') || s.assigned_to === a.mirrorId) return;
    throw new ForbiddenException('No tiene permiso para operar esta conversación (no está asignada a usted).');
  }

  private touch(id: string, sets: Prisma.Sql) {
    return Prisma.sql`UPDATE sessions SET ${sets}, version = version + 1, updated_at = now() WHERE id = ${id}`;
  }

  // ───────────── conversaciones ─────────────

  async take(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      const reactivable = esReactivable(s);
      if (s.status === 'CLOSED' && !reactivable) throw new ConflictException('La conversación está cerrada y ya no puede reactivarse.');
      if (s.assigned_to && s.assigned_to !== a.mirrorId && !a.can('conversations.assign')) {
        throw new ConflictException(`La conversación ya fue tomada por ${s.assigned_to_name ?? 'otro asesor'}.`);
      }
      const reopen = reactivable
        ? Prisma.sql`, status = 'ACTIVE'::"SessionStatus", closed_at = NULL, close_reason = NULL, last_activity_at = now()`
        : Prisma.empty;
      await tx.$executeRaw(this.touch(id, Prisma.sql`mode = 'MANUAL', assigned_to = ${a.mirrorId}, assigned_to_name = ${a.name}${reopen}`));
      const reassigned = !!s.assigned_to && s.assigned_to !== a.mirrorId;
      await this.auditValeri(tx, s, reassigned ? 'REASSIGNED' : 'CONVERSATION_TAKEN', a, { assignedTo: s.assigned_to, mode: s.mode }, { assignedTo: a.mirrorId, mode: 'MANUAL' });
      if (reactivable) await this.auditValeri(tx, s, 'REACTIVATED', a, { status: 'CLOSED', closeReason: 'TIMEOUT' }, { status: 'ACTIVE', mode: 'MANUAL' });
    });
    await this.auditJan(a, 'VALERI_TAKE', id, { mode: 'MANUAL' });
    return this.source.conversation(id);
  }

  async assign(id: string, userId: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    const target = await this.prisma.user.findUnique({ where: { id: userId } }).catch(() => null);
    if (!target || target.status !== 'ACTIVE') throw new BadRequestException('El usuario a asignar no existe o no está activo.');
    const mirror = mirrorIdOf(target.id);
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación está cerrada: tómala primero para reactivarla.');
      await tx.$executeRaw(this.touch(id, Prisma.sql`assigned_to = ${mirror}, assigned_to_name = ${target.displayName}`));
      await this.auditValeri(tx, s, s.assigned_to ? 'REASSIGNED' : 'ASSIGNED', a, { assignedTo: s.assigned_to }, { assignedTo: mirror });
    });
    await this.auditJan(a, 'VALERI_ASSIGN', id, { assignedToRef: target.ref });
    return this.source.conversation(id);
  }

  async send(id: string, text: string, clientMessageId: string | undefined, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const body = text.trim();
    if (!body) throw new BadRequestException('El mensaje no puede estar vacío.');
    const cid = clientMessageId?.trim() || null;
    const out = await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      if (cid) {
        const dup = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM messages WHERE session_id = ${id} AND client_message_id = ${cid} LIMIT 1`;
        if (dup.length) return { messageId: dup[0].id, created: false };
      }
      const reactivable = esReactivable(s);
      if (s.status === 'CLOSED' && !reactivable) throw new ConflictException('La conversación está cerrada.');
      if (s.mode !== 'MANUAL') throw new ConflictException('Solo se puede responder en modo Asesor: toma la conversación primero.');
      if (!s.assigned_to) throw new ConflictException('Toma la conversación antes de responder.');
      if (s.assigned_to !== a.mirrorId && !a.can('conversations.assign')) throw new ForbiddenException('Solo el asesor asignado puede responder esta conversación.');
      const messageId = randomUUID();
      await tx.$executeRaw`
        INSERT INTO messages (id, session_id, wa_id, direction, type, content, role, visibility, author_id, author_name, delivery_status, client_message_id, created_at)
        VALUES (${messageId}, ${id}, ${s.wa_id}, 'OUTBOUND'::"MessageDirection", 'text', ${body}, 'advisor', 'PUBLIC', ${a.mirrorId}, ${a.name}, 'PENDING', ${cid}, now())`;
      await tx.$executeRaw`
        INSERT INTO outbound_messages (id, session_id, wa_id, message_id, kind, content, status, enqueued_by, created_at)
        VALUES (${randomUUID()}, ${id}, ${s.wa_id}, ${messageId}, 'text', ${body}, 'PENDING', ${a.mirrorId}, now())`;
      const reopen = reactivable ? Prisma.sql`, status = 'ACTIVE'::"SessionStatus", closed_at = NULL, close_reason = NULL` : Prisma.empty;
      await tx.$executeRaw(this.touch(id, Prisma.sql`message_count = message_count + 1, last_activity_at = now()${reopen}`));
      await this.auditValeri(tx, s, 'MESSAGE_SENT', a);
      return { messageId, created: true };
    });
    if (out.created) await this.auditJan(a, 'VALERI_SEND', id);
    return this.source.consoleMessage(out.messageId);
  }

  async note(id: string, text: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const body = text.trim();
    if (!body) throw new BadRequestException('La nota no puede estar vacía.');
    const messageId = await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.ownerOrSupervisor(a, s);
      if (s.status === 'CLOSED' && !esReactivable(s)) throw new ConflictException('La conversación está cerrada.');
      const mid = randomUUID();
      // Nota interna: queda en messages (INTERNAL) y NUNCA en outbound_messages.
      await tx.$executeRaw`
        INSERT INTO messages (id, session_id, wa_id, direction, type, content, role, visibility, author_id, author_name, created_at)
        VALUES (${mid}, ${id}, ${s.wa_id}, 'OUTBOUND'::"MessageDirection", 'internal_note', ${body}, 'advisor', 'INTERNAL', ${a.mirrorId}, ${a.name}, now())`;
      await this.auditValeri(tx, s, 'NOTE_ADDED', a);
      return mid;
    });
    await this.auditJan(a, 'VALERI_NOTE', id);
    return this.source.consoleMessage(messageId);
  }

  async returnToBot(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.ownerOrSupervisor(a, s);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación está cerrada.');
      const messageId = randomUUID();
      // agent_mode=false: la persona vuelve al menu, no a una conversacion con la IA que quedo a medias.
      await tx.$executeRaw(this.touch(id, Prisma.sql`mode = 'AUTOMATIC', agent_mode = false, assigned_to = NULL, assigned_to_name = NULL, advisor_requested_at = NULL,
        message_count = message_count + 1, last_activity_at = now()`));
      await tx.$executeRaw`
        INSERT INTO messages (id, session_id, wa_id, direction, type, content, role, visibility, delivery_status, created_at)
        VALUES (${messageId}, ${id}, ${s.wa_id}, 'OUTBOUND'::"MessageDirection", 'text', ${VALERI_HANDBACK_TEXT}, 'bot', 'PUBLIC', 'PENDING', now())`;
      await tx.$executeRaw`
        INSERT INTO outbound_messages (id, session_id, wa_id, message_id, kind, content, status, enqueued_by, created_at)
        VALUES (${randomUUID()}, ${id}, ${s.wa_id}, ${messageId}, 'text', ${VALERI_HANDBACK_TEXT}, 'PENDING', ${a.mirrorId}, now())`;
      await this.auditValeri(tx, s, 'RETURNED_TO_BOT', a, { mode: s.mode, assignedTo: s.assigned_to }, { mode: 'AUTOMATIC', assignedTo: null });
    });
    await this.auditJan(a, 'VALERI_RETURN', id, { mode: 'AUTOMATIC' });
    return this.source.conversation(id);
  }

  async close(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.ownerOrSupervisor(a, s);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación ya está cerrada.');
      await tx.$executeRaw(this.touch(id, Prisma.sql`status = 'CLOSED'::"SessionStatus", close_reason = 'MANUAL'::"CloseReason", closed_at = now()`));
      await this.auditValeri(tx, s, 'SESSION_CLOSED', a, { status: s.status }, { status: 'CLOSED', closeReason: 'MANUAL' });
    });
    await this.auditJan(a, 'VALERI_CLOSE', id, { closeReason: 'MANUAL' });
    return this.source.conversation(id);
  }

  /** Linea de tiempo de auditoria de la conversacion: solo supervisor/admin (permiso conversations.assign). */
  async timeline(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    return this.source.audit(id);
  }
}
