import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { NOW_UTC, PaulaSource, esReactivable, toDirItem } from './paula-source';

export type PaulaPermission = 'conversations.operate' | 'conversations.assign';

/** Texto que recibe la persona cuando el asesor la devuelve a Paula. */
export const HANDBACK_TEXT =
  '✅ Tu conversación con nuestro equipo de atención ha finalizado.\n\n' +
  'Gracias por comunicarte con nosotros. Si necesitas realizar otra consulta, ' +
  'escribe *Hola* para volver al menú principal y con gusto te ayudo. 🤖';

/** Marcador NO valido como hash: el usuario espejo nunca puede iniciar sesion en el portal de Paula. */
const NO_LOGIN_MARKER = '!JAN_MIRROR_NO_LOGIN';

export interface PaulaActor {
  id: string;
  ref: string;
  name: string;
  email: string | null;
  superadmin: boolean;
  /** id del usuario espejo en la base de Paula: jan-<uuid>. */
  mirrorId: string;
  can: (p: PaulaPermission) => boolean;
}

type Tx = Prisma.TransactionClient;

interface LockedSession {
  session_id: string;
  status: string;
  mode: string;
  close_reason: string | null;
  closed_at: Date | null;
  last_user_activity_at: Date | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  version: number;
  phone_e164: string;
  contact_phone: string | null;
}

const NO_ACTOR = 'Inicia sesión con un usuario activo del portal.';
const mirrorIdOf = (janUserId: string) => `jan-${janUserId}`;

/** Quita '@' y espacios y pasa a MAYUSCULAS (igual que el portal de Paula). */
function normalizarUsername(u: string) {
  return u.trim().replace(/^@/, '').toUpperCase();
}

/** E.164 con '+'. 400 si no tiene entre 7 y 15 digitos. */
function normalizarTelefono(t: string) {
  const limpio = t.trim().replace(/[^\d+]/g, '');
  const tel = limpio.startsWith('+') ? limpio : `+${limpio}`;
  if (!/^\+\d{7,15}$/.test(tel)) throw new BadRequestException('El teléfono no es válido: usa el formato internacional, por ejemplo +573001234567.');
  return tel;
}

const esUnica = (e: unknown) => /23505|duplicate key|Unique constraint/i.test(String((e as Error)?.message ?? e));

@Injectable()
export class PaulaService {
  private readonly log = new Logger('Paula');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly source: PaulaSource,
  ) {}

  // ───────────────────────── actor y auditoria ─────────────────────────

  /** Quien actua (cabecera X-Actor-Id): usuario ACTIVO del portal. Los permisos se validan con require(). */
  async actor(actorId?: string): Promise<PaulaActor> {
    const u = actorId
      ? await this.prisma.user
          .findUnique({ where: { id: actorId }, include: { portalRole: { include: { permissions: { include: { permission: true } } } } } })
          .catch(() => null)
      : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException(NO_ACTOR);
    const superadmin = u.portalRole?.code === 'SUPERADMIN';
    const perms = new Set((u.portalRole?.permissions ?? []).map((rp) => rp.permission?.code));
    return {
      id: u.id,
      ref: u.ref,
      name: u.displayName,
      email: u.email ?? null,
      superadmin,
      mirrorId: mirrorIdOf(u.id),
      can: (p) => superadmin || perms.has(p),
    };
  }

  require(a: PaulaActor, p: PaulaPermission) {
    if (a.can(p)) return;
    const txt = p === 'conversations.operate' ? '"Atender conversaciones" (conversations.operate)' : '"Asignar conversaciones y administrar el directorio" (conversations.assign)';
    throw new ForbiddenException(`Tu rol no tiene el permiso ${txt}. Pídelo en Roles → Matriz.`);
  }

  private async agentId() {
    const a = await this.prisma.agent.findUnique({ where: { code: 'paula' }, select: { id: true } }).catch(() => null);
    return a?.id;
  }

  /** Auditoria del portal JAN. Nunca incluye texto de mensajes ni telefonos completos. */
  private async auditJan(a: PaulaActor, eventType: string, resourceRef: string, after?: unknown, before?: unknown) {
    try {
      await this.audit.record({ actorRef: a.ref, eventType, agentId: await this.agentId(), resourceRef, before, after });
    } catch (e) {
      this.log.error(`No se pudo registrar la auditoría ${eventType}: ${(e as Error).message}`);
    }
  }

  /** Auditoria de dominio de Paula (tabla audit_events de su base), igual que su portal. */
  private async auditPaula(tx: Tx, sessionId: string, eventType: string, a: PaulaActor, before?: object, after?: object) {
    await tx.$executeRaw`
      INSERT INTO audit_events (event_id, session_id, event_type, actor_type, actor_id, actor_name, entity_type, entity_id, previous_value, new_value, source, created_at)
      VALUES (${`EVT#${randomUUID()}`}, ${sessionId}, ${eventType}, 'USER'::"AuditActorType", ${a.mirrorId}, ${a.name}, 'SESSION', ${sessionId},
              ${before ? JSON.stringify(before) : null}::jsonb, ${after ? JSON.stringify(after) : null}::jsonb, 'WEB'::"AuditSource", ${NOW_UTC})`;
  }

  /** Usuario espejo del usuario JAN en la base de Paula (FK de sessions.assigned_to). Sin credenciales. */
  private async ensureMirror(tx: Tx, u: { id: string; email: string | null; name: string; superadmin: boolean }) {
    const id = mirrorIdOf(u.id);
    const role = u.superadmin ? 'PAULA_ADMIN' : 'PAULA_ADVISOR';
    const fallback = `${id}@portal-jan.local`;
    let email = (u.email ?? '').trim().toLowerCase() || fallback;
    const clash = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE email = ${email} AND id <> ${id}`;
    if (clash.length) email = fallback;
    await tx.$executeRaw`
      INSERT INTO users (id, email, name, role, password_hash, active, created_at, updated_at)
      VALUES (${id}, ${email}, ${u.name}, ${role}::"UserRole", ${NO_LOGIN_MARKER}, true, ${NOW_UTC}, ${NOW_UTC})
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, role = EXCLUDED.role, active = true, updated_at = ${NOW_UTC}`;
    return id;
  }

  private async lock(tx: Tx, id: string): Promise<LockedSession> {
    const rows = await tx.$queryRaw<LockedSession[]>`
      SELECT s.session_id, s.status::text AS status, s.mode::text AS mode, s.close_reason::text AS close_reason, s.closed_at,
             s.last_user_activity_at, s.assigned_to, s.assigned_to_name, s.version, s.phone_e164, c.phone_e164 AS contact_phone
        FROM sessions s LEFT JOIN contacts c ON c.contact_id = s.contact_id
       WHERE s.session_id = ${id} FOR UPDATE OF s`;
    if (!rows.length) throw new NotFoundException('Conversación no encontrada.');
    return rows[0];
  }

  /** Autorizacion de recurso (igual que Paula): el asesor solo opera lo asignado a el; quien tiene "assign" opera cualquiera. */
  private ownerOrSupervisor(a: PaulaActor, s: LockedSession) {
    if (a.can('conversations.assign') || s.assigned_to === a.mirrorId) return;
    throw new ForbiddenException('No tiene permiso para operar esta conversación (no está asignada a usted).');
  }

  private touch(id: string, sets: Prisma.Sql) {
    return Prisma.sql`UPDATE sessions SET ${sets}, version = version + 1, updated_at = ${NOW_UTC} WHERE session_id = ${id}`;
  }

  // ───────────────────────── conversaciones ─────────────────────────

  async take(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const db = this.source.client();
    await db.$transaction(async (tx) => {
      await this.ensureMirror(tx, a);
      const s = await this.lock(tx, id);
      const reactivable = esReactivable(s);
      if (s.status === 'CLOSED' && !reactivable) throw new ConflictException('La conversación está cerrada y ya no puede reactivarse.');
      if (s.assigned_to && s.assigned_to !== a.mirrorId && !a.can('conversations.assign')) {
        throw new ConflictException(`La conversación ya fue tomada por ${s.assigned_to_name ?? 'otro asesor'}.`);
      }
      const reopen = reactivable ? Prisma.sql`, status = 'ACTIVE'::"ConversationStatus", closed_at = NULL, close_reason = NULL` : Prisma.empty;
      await tx.$executeRaw(this.touch(id, Prisma.sql`assigned_to = ${a.mirrorId}, assigned_to_name = ${a.name}, assignment_key = ${`USER#${a.mirrorId}`}, mode = 'MANUAL'::"ConversationMode"${reopen}`));
      await this.auditPaula(tx, id, s.assigned_to && s.assigned_to !== a.mirrorId ? 'REASSIGNED' : 'CONVERSATION_TAKEN', a, { assignedTo: s.assigned_to, mode: s.mode }, { assignedTo: a.mirrorId, mode: 'MANUAL' });
      if (reactivable) await this.auditPaula(tx, id, 'MODE_CHANGED', a, { status: 'CLOSED', closeReason: 'TIMEOUT' }, { status: 'ACTIVE', mode: 'MANUAL', reason: 'REACTIVATED' });
    });
    await this.auditJan(a, 'PAULA_TAKE', id, { mode: 'MANUAL' });
    return this.source.conversation(id);
  }

  async assign(id: string, userId: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    const target = await this.prisma.user.findUnique({ where: { id: userId }, include: { portalRole: true } }).catch(() => null);
    if (!target || target.status !== 'ACTIVE') throw new BadRequestException('El usuario a asignar no existe o no está activo.');
    const mirror = mirrorIdOf(target.id);
    await this.source.client().$transaction(async (tx) => {
      await this.ensureMirror(tx, { id: target.id, email: target.email ?? null, name: target.displayName, superadmin: target.portalRole?.code === 'SUPERADMIN' });
      const s = await this.lock(tx, id);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación está cerrada: tómala primero para reactivarla.');
      await tx.$executeRaw(this.touch(id, Prisma.sql`assigned_to = ${mirror}, assigned_to_name = ${target.displayName}, assignment_key = ${`USER#${mirror}`}`));
      await this.auditPaula(tx, id, s.assigned_to ? 'REASSIGNED' : 'ASSIGNED', a, { assignedTo: s.assigned_to }, { assignedTo: mirror });
    });
    await this.auditJan(a, 'PAULA_ASSIGN', id, { assignedToRef: target.ref });
    return this.source.conversation(id);
  }

  async send(id: string, text: string, clientMessageId: string | undefined, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const body = text.trim();
    if (!body) throw new BadRequestException('El mensaje no puede estar vacío.');
    const cid = clientMessageId?.trim() || null;
    const db = this.source.client();
    const out = await db.$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      if (cid) {
        const dup = await tx.$queryRaw<{ message_id: string }[]>`SELECT message_id FROM messages WHERE session_id = ${id} AND client_message_id = ${cid} LIMIT 1`;
        if (dup.length) return { messageId: dup[0].message_id, created: false };
      }
      const reactivable = esReactivable(s);
      if (s.status === 'CLOSED' && !reactivable) throw new ConflictException('La conversación está cerrada.');
      if (s.mode !== 'MANUAL') throw new ConflictException('Solo se puede responder en modo Asesor: toma la conversación primero.');
      if (!s.assigned_to) throw new ConflictException('Toma la conversación antes de responder.');
      if (s.assigned_to !== a.mirrorId && !a.can('conversations.assign')) throw new ForbiddenException('Solo el asesor asignado puede responder esta conversación.');
      const phone = s.contact_phone ?? s.phone_e164;
      const messageId = `MSG#${randomUUID()}`;
      await tx.$executeRaw`
        INSERT INTO messages (message_id, session_id, client_message_id, role, direction, type, visibility, content, author_id, author_name, delivery_status, created_at)
        VALUES (${messageId}, ${id}, ${cid}, 'advisor'::"MessageRole", 'OUTBOUND'::"MessageDirection", 'text'::"MessageType", 'PUBLIC'::"MessageVisibility",
                ${body}, ${a.mirrorId}, ${a.name}, 'PENDING'::"DeliveryStatus", ${NOW_UTC})`;
      await tx.$executeRaw`
        INSERT INTO outbound_messages (id, session_id, phone_e164, message_id, client_message_id, kind, content, status, enqueued_by, created_at)
        VALUES (${randomUUID()}, ${id}, ${phone}, ${messageId}, ${cid}, 'text', ${body}, 'PENDING'::"OutboundStatus", ${a.mirrorId}, ${NOW_UTC})`;
      const reopen = reactivable ? Prisma.sql`, status = 'ACTIVE'::"ConversationStatus", closed_at = NULL, close_reason = NULL` : Prisma.empty;
      await tx.$executeRaw(this.touch(id, Prisma.sql`message_count = message_count + 1, last_message_at = ${NOW_UTC}, last_message_preview = ${body.slice(0, 160)}, last_message_direction = 'OUTBOUND'::"MessageDirection"${reopen}`));
      await this.auditPaula(tx, id, 'MESSAGE_SENT', a);
      return { messageId, created: true };
    });
    if (out.created) await this.auditJan(a, 'PAULA_SEND', id);
    return this.source.message(out.messageId);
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
      const mid = `MSG#${randomUUID()}`;
      await tx.$executeRaw`
        INSERT INTO messages (message_id, session_id, role, direction, type, visibility, content, author_id, author_name, created_at)
        VALUES (${mid}, ${id}, 'advisor'::"MessageRole", 'INTERNAL'::"MessageDirection", 'internal_note'::"MessageType", 'INTERNAL'::"MessageVisibility",
                ${body}, ${a.mirrorId}, ${a.name}, ${NOW_UTC})`;
      return mid;
    });
    await this.auditJan(a, 'PAULA_NOTE', id);
    return this.source.message(messageId);
  }

  async returnToBot(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.ownerOrSupervisor(a, s);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación está cerrada.');
      const phone = s.contact_phone ?? s.phone_e164;
      const messageId = `MSG#${randomUUID()}`;
      await tx.$executeRaw(this.touch(id, Prisma.sql`mode = 'AUTOMATIC'::"ConversationMode", flow = 'MENU_PRINCIPAL', flow_context = NULL, assigned_to = NULL, assigned_to_name = NULL, assignment_key = 'UNASSIGNED',
        message_count = message_count + 1, last_message_at = ${NOW_UTC}, last_message_preview = ${HANDBACK_TEXT.slice(0, 160)}, last_message_direction = 'OUTBOUND'::"MessageDirection"`));
      await tx.$executeRaw`
        INSERT INTO messages (message_id, session_id, role, direction, type, visibility, content, delivery_status, created_at)
        VALUES (${messageId}, ${id}, 'assistant'::"MessageRole", 'OUTBOUND'::"MessageDirection", 'text'::"MessageType", 'PUBLIC'::"MessageVisibility",
                ${HANDBACK_TEXT}, 'PENDING'::"DeliveryStatus", ${NOW_UTC})`;
      await tx.$executeRaw`
        INSERT INTO outbound_messages (id, session_id, phone_e164, message_id, kind, content, status, enqueued_by, created_at)
        VALUES (${randomUUID()}, ${id}, ${phone}, ${messageId}, 'text', ${HANDBACK_TEXT}, 'PENDING'::"OutboundStatus", ${a.mirrorId}, ${NOW_UTC})`;
      await this.auditPaula(tx, id, 'RETURNED_TO_BOT', a, { mode: s.mode, assignedTo: s.assigned_to }, { mode: 'AUTOMATIC', flow: 'MENU_PRINCIPAL', assignedTo: null });
    });
    await this.auditJan(a, 'PAULA_RETURN', id, { mode: 'AUTOMATIC' });
    return this.source.conversation(id);
  }

  async close(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    await this.source.client().$transaction(async (tx) => {
      const s = await this.lock(tx, id);
      this.ownerOrSupervisor(a, s);
      if (s.status === 'CLOSED') throw new ConflictException('La conversación ya está cerrada.');
      await tx.$executeRaw(this.touch(id, Prisma.sql`status = 'CLOSED'::"ConversationStatus", close_reason = 'MANUAL'::"CloseReason", closed_at = ${NOW_UTC}`));
      await this.auditPaula(tx, id, 'SESSION_CLOSED', a, { status: s.status }, { status: 'CLOSED', closeReason: 'MANUAL' });
    });
    await this.auditJan(a, 'PAULA_CLOSE', id, { closeReason: 'MANUAL' });
    return this.source.conversation(id);
  }

  /**
   * Eliminacion logica (soft-delete) de un mensaje del ASESOR (igual que Paula): solo role=advisor; lo borra su autor o
   * quien tiene "assign" (supervisor/admin). El contenido se conserva en la base para auditoria; la API deja de exponerlo.
   * Idempotente. Si el mensaje ya salio por WhatsApp, la persona puede seguir viendolo.
   */
  async deleteMessage(id: string, messageId: string, reason: string | undefined, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const why = reason?.trim() ? reason.trim().slice(0, 300) : null;
    const done = await this.source.client().$transaction(async (tx) => {
      await this.lock(tx, id);
      const rows = await tx.$queryRaw<{ role: string; author_id: string | null; is_deleted: boolean }[]>`
        SELECT role::text AS role, author_id, is_deleted FROM messages WHERE message_id = ${messageId} AND session_id = ${id} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('El mensaje no existe en esta conversación.');
      const m = rows[0];
      if (m.role !== 'advisor') throw new ForbiddenException('Solo se pueden eliminar mensajes enviados por un asesor.');
      const isAuthor = !!m.author_id && m.author_id === a.mirrorId;
      if (!isAuthor && !a.can('conversations.assign')) throw new ForbiddenException('No puedes eliminar mensajes de otros usuarios.');
      if (m.is_deleted) return false;
      await tx.$executeRaw`
        UPDATE messages SET is_deleted = true, deleted_at = ${NOW_UTC}, deleted_by = ${a.mirrorId}, delete_reason = ${why}
         WHERE message_id = ${messageId}`;
      await this.auditPaula(tx, id, 'MESSAGE_DELETED', a, { messageId, deleted: false }, { messageId, deleted: true, reason: why });
      return true;
    });
    if (done) await this.auditJan(a, 'PAULA_DELETE_MESSAGE', id, { messageId, withReason: !!why });
    return this.source.message(messageId);
  }

  /** Linea de tiempo de auditoria de la conversacion: solo supervisor/admin (permiso conversations.assign). */
  async timeline(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    return this.source.audit(id);
  }

  // ───────────────────────── directorio ─────────────────────────

  async dirCreate(dto: { username: string; phoneE164?: string; nit?: string; bsuid?: string; displayName?: string }, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const username = normalizarUsername(dto.username);
    if (!username) throw new BadRequestException('El usuario (@username) es obligatorio.');
    const phone = dto.phoneE164?.trim() ? normalizarTelefono(dto.phoneE164) : null;
    const nit = dto.nit?.trim() || null;
    const bsuid = dto.bsuid?.trim() || null;
    const displayName = dto.displayName?.trim() || null;
    const db = this.source.client();

    const existing = (await db.$queryRaw<{ id: string; is_deleted: boolean }[]>`SELECT id, is_deleted FROM phone_directory WHERE username = ${username}`)[0];
    if (existing && !existing.is_deleted) throw new ConflictException(`Ya existe una entrada con el usuario @${username}.`);
    await this.assertPhoneFree(phone, existing?.id ?? null);
    await this.assertBsuidFree(bsuid, existing?.id ?? null);

    let id: string;
    try {
      if (existing) {
        id = existing.id;
        await db.$executeRaw`
          UPDATE phone_directory SET is_deleted = false, deleted_at = NULL, phone_e164 = ${phone}, nit = ${nit}, bsuid = ${bsuid}, display_name = ${displayName},
                 auth_status = 'AUTHORIZED'::"PhoneAuthStatus", updated_at = ${NOW_UTC} WHERE id = ${id}`;
      } else {
        id = randomUUID();
        await db.$executeRaw`
          INSERT INTO phone_directory (id, phone_e164, nit, bsuid, username, display_name, auth_status, is_deleted, created_by, created_at, updated_at)
          VALUES (${id}, ${phone}, ${nit}, ${bsuid}, ${username}, ${displayName}, 'AUTHORIZED'::"PhoneAuthStatus", false, ${a.mirrorId}, ${NOW_UTC}, ${NOW_UTC})`;
      }
    } catch (e) {
      if (esUnica(e)) throw new ConflictException('Ya existe una entrada con ese usuario o teléfono.');
      throw e;
    }
    await this.auditJan(a, 'PAULA_DIR_CREATE', id, { username, reactivated: !!existing });
    return this.item(id);
  }

  async dirUpdate(id: string, dto: { username?: string; phoneE164?: string; nit?: string; bsuid?: string; displayName?: string }, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.operate');
    const db = this.source.client();
    const cur = await this.source.directoryItem(id);
    if (!cur || cur.is_deleted) throw new NotFoundException('La entrada del directorio no existe.');
    const username = dto.username !== undefined ? normalizarUsername(dto.username) : cur.username;
    if (!username) throw new BadRequestException('El usuario (@username) no puede quedar vacío.');
    const phone = dto.phoneE164 !== undefined ? (dto.phoneE164.trim() ? normalizarTelefono(dto.phoneE164) : null) : cur.phone_e164;
    const nit = dto.nit !== undefined ? dto.nit.trim() || null : cur.nit;
    const displayName = dto.displayName !== undefined ? dto.displayName.trim() || null : cur.display_name;
    const bsuid = dto.bsuid !== undefined ? dto.bsuid.trim() || null : cur.bsuid;
    await this.assertBsuidFree(bsuid, id);

    if (username !== cur.username) {
      const other = await db.$queryRaw<{ id: string; is_deleted: boolean }[]>`SELECT id, is_deleted FROM phone_directory WHERE username = ${username} AND id <> ${id}`;
      if (other.length) throw new ConflictException(`Ya existe una entrada con el usuario @${username}${other[0].is_deleted ? ' (eliminada)' : ''}.`);
    }
    await this.assertPhoneFree(phone, id);
    try {
      await db.$executeRaw`UPDATE phone_directory SET username = ${username}, phone_e164 = ${phone}, nit = ${nit}, bsuid = ${bsuid}, display_name = ${displayName}, updated_at = ${NOW_UTC} WHERE id = ${id}`;
    } catch (e) {
      if (esUnica(e)) throw new ConflictException('Ya existe una entrada con ese usuario o teléfono.');
      throw e;
    }
    await this.auditJan(a, 'PAULA_DIR_UPDATE', id, { username });
    return this.item(id);
  }

  async dirAuthStatus(id: string, status: 'AUTHORIZED' | 'NOT_AUTHORIZED', actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    const cur = await this.source.directoryItem(id);
    if (!cur || cur.is_deleted) throw new NotFoundException('La entrada del directorio no existe.');
    await this.source.client().$executeRaw`UPDATE phone_directory SET auth_status = ${status}::"PhoneAuthStatus", updated_at = ${NOW_UTC} WHERE id = ${id}`;
    await this.auditJan(a, 'PAULA_DIR_AUTH', id, { authStatus: status }, { authStatus: cur.auth_status });
    return this.item(id);
  }

  async dirDelete(id: string, actorId?: string) {
    const a = await this.actor(actorId);
    this.require(a, 'conversations.assign');
    const cur = await this.source.directoryItem(id);
    if (!cur || cur.is_deleted) throw new NotFoundException('La entrada del directorio no existe.');
    await this.source.client().$executeRaw`UPDATE phone_directory SET is_deleted = true, deleted_at = ${NOW_UTC}, updated_at = ${NOW_UTC} WHERE id = ${id}`;
    await this.auditJan(a, 'PAULA_DIR_DELETE', id, { deleted: true });
    return { id };
  }

  /** El telefono es UNICO en toda la tabla (incluidas las eliminadas). 409 si lo tiene otra entrada. */
  private async assertPhoneFree(phone: string | null, excludeId: string | null) {
    if (!phone) return;
    const rows = await this.source.client().$queryRaw<{ id: string; is_deleted: boolean }[]>`
      SELECT id, is_deleted FROM phone_directory WHERE phone_e164 = ${phone} AND id <> ${excludeId ?? ''}`;
    if (!rows.length) return;
    throw new ConflictException(
      rows[0].is_deleted
        ? 'Ese teléfono pertenece a una entrada eliminada del directorio. Restáurala o usa otro teléfono.'
        : 'Ya existe una entrada con ese teléfono.',
    );
  }

  /** El BSUID (identificador de WhatsApp) es UNICO en toda la tabla. 409 si lo tiene otra entrada. */
  private async assertBsuidFree(bsuid: string | null, excludeId: string | null) {
    if (!bsuid) return;
    const rows = await this.source.client().$queryRaw<{ id: string; is_deleted: boolean }[]>`
      SELECT id, is_deleted FROM phone_directory WHERE bsuid = ${bsuid} AND id <> ${excludeId ?? ''}`;
    if (rows.length) throw new ConflictException(rows[0].is_deleted ? 'Ese BSUID pertenece a una entrada eliminada del directorio.' : 'Ya existe una entrada con ese identificador de WhatsApp (BSUID).');
  }

  private async item(id: string) {
    const r = await this.source.directoryItem(id);
    if (!r) throw new NotFoundException('La entrada del directorio no existe.');
    return toDirItem(r);
  }
}
