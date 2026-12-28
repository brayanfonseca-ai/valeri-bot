import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatPhone } from '../../infrastructure/phone-format';

/**
 * Acceso a la base de Paula (`paula`, PostgreSQL) con un PrismaClient aparte y SQL crudo
 * (el esquema del portal no describe esas tablas). Lecturas y la conexion; las escrituras
 * viven en PaulaService.
 *
 * Conexion: env PAULA_DATABASE_URL. Si falta y NODE_ENV !== 'production', se lee la linea
 * `DATABASE_URL=` del archivo PAULA_ENV_FILE o, por defecto, `<portal>/../paula-bot/.env.local-db`.
 * El valor nunca se registra en logs.
 *
 * Los telefonos y NIT se enmascaran antes de salir del servidor (salvo phoneE164 del directorio,
 * que los operadores editan).
 */

/** Fragmento SQL: ahora en UTC como `timestamp` sin zona (asi guarda Paula sus fechas). */
export const NOW_UTC = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

/** Ventana de reactivacion (horas) de una conversacion cerrada por inactividad. */
const REACTIVATION_WINDOW_HOURS = Number(process.env.REACTIVATION_WINDOW_HOURS ?? 24);

export const CLOSE_ES: Record<string, string> = {
  USER_FINISHED: 'Finalizada por el usuario',
  AGENT_FINISHED: 'Finalizada por el agente',
  TIMEOUT: 'Cerrada por inactividad',
  MANUAL: 'Cerrada por un asesor',
  SYSTEM_ERROR: 'Cierre técnico por error',
};

/** Textos visibles de las opciones del menu de Paula (paula-bot/src/display-text.ts). */
export const MENU_LABELS: Record<string, string> = {
  menu_1: 'Consultar extracto',
  menu_2: 'Certificados de retención',
  menu_3: 'Realizar PQR',
  menu_4: 'Hablar con agente',
  menu_5: 'Radicar factura',
  menu_6: 'Portal Aliados',
  agente_humano: 'Hablar con un asesor',
};

const MODE_LABEL: Record<string, string> = { AUTOMATIC: 'Paula (menú)', AGENT: 'Agente IA', MANUAL: 'Asesor' };

/** Teléfono completo y legible para la consola ("+57 320 985 6416"). Antes se enmascaraba. */
export function maskPhone(v: string | null | undefined) {
  return formatPhone(v);
}

/** NIT: solo los ultimos 4 visibles. */
export function maskNit(v: string | null | undefined) {
  const t = (v ?? '').trim();
  if (!t) return null;
  return t.length > 4 ? `••••••${t.slice(-4)}` : '••••';
}

/** Una sesion cerrada por inactividad sigue siendo reactivable 24 h desde el ultimo mensaje del cliente. */
export function esReactivable(row: { status: string; close_reason: string | null; last_user_activity_at: Date | null; closed_at: Date | null }) {
  if (row.status !== 'CLOSED' || row.close_reason !== 'TIMEOUT') return false;
  const ref = row.last_user_activity_at ?? row.closed_at;
  if (!ref) return false;
  return Date.now() <= new Date(ref).getTime() + REACTIVATION_WINDOW_HOURS * 3600_000;
}

export type PaulaView = 'all' | 'mine' | 'unassigned' | 'closed' | 'attention';
export type DirFilter = 'all' | 'pending' | 'authorized' | 'not_authorized';

interface ConvRow {
  id: string; phone_e164: string; third_party_id: string | null; third_party_name: string | null; flow: string | null;
  mode: string; status: string; assigned_to: string | null; assigned_to_name: string | null;
  created_at: Date; last_message_at: Date | null; last_user_activity_at: Date | null; closed_at: Date | null;
  close_reason: string | null; message_count: number; version: number; last_preview: string | null;
  last_direction: string | null; display_name: string | null; provider_profile_name: string | null;
  last_role: string | null; last_content: string | null; last_display: string | null;
}
interface MsgRow {
  id: string; author_id: string | null; deleted_at: Date | null; role: string; type: string; visibility: string; content: string | null; display_text: string | null;
  attachments: unknown; author_name: string | null; is_deleted: boolean; delivery_status: string | null; created_at: Date;
}
export interface DirRow {
  id: string; phone_e164: string | null; nit: string | null; bsuid: string | null; username: string; display_name: string | null;
  auth_status: string; is_deleted: boolean; created_at: Date; updated_at: Date;
}

@Injectable()
export class PaulaSource implements OnModuleDestroy {
  private readonly log = new Logger('PaulaSource');
  private db?: PrismaClient;
  private readonly url: string | null;

  constructor() {
    this.url = this.resolveUrl();
    if (this.url) this.log.log('Base de Paula configurada.');
    else this.log.warn('Base de Paula NO configurada (PAULA_DATABASE_URL).');
  }

  private resolveUrl(): string | null {
    const env = process.env.PAULA_DATABASE_URL?.trim();
    if (env) return env;
    if (process.env.NODE_ENV === 'production') return null;
    const root = resolve(__dirname, '../../../../..'); // <portal> (src/modules/paula o dist/modules/paula)
    const candidates = [
      process.env.PAULA_ENV_FILE?.trim(),
      resolve(root, '..', 'paula-bot', '.env.local-db'),
      resolve(process.cwd(), '..', 'paula-bot', '.env.local-db'),
      resolve(process.cwd(), '..', '..', '..', 'paula-bot', '.env.local-db'),
    ].filter((p): p is string => !!p);
    for (const file of candidates) {
      try {
        if (!existsSync(file)) continue;
        for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
          const m = /^\s*DATABASE_URL\s*=\s*(.*)\s*$/.exec(raw);
          if (!m) continue;
          const v = m[1].trim().replace(/^(["'])(.*)\1$/, '$2').trim();
          if (v) return v;
        }
      } catch {
        /* siguiente candidato */
      }
    }
    return null;
  }

  /** true si hay una URL resuelta. */
  configured() {
    return !!this.url;
  }

  /** Cliente para SQL crudo y transacciones. 503 si no esta configurada. */
  client(): PrismaClient {
    if (!this.url) throw new ServiceUnavailableException('La base de Paula no está configurada (PAULA_DATABASE_URL).');
    this.db ??= new PrismaClient({ datasourceUrl: this.url });
    return this.db;
  }

  async onModuleDestroy() {
    await this.db?.$disconnect();
  }

  // ───────────────────────── estado ─────────────────────────

  async status() {
    const queue = { pending: 0, sending: 0, sent: 0, failed: 0, oldestPendingAgeMs: 0 };
    if (!this.configured()) return { configured: false, queue, agent: { code: 'paula' as const } };
    const rows = await this.client().$queryRaw<{ s: string; n: number; oldest: Date | null }[]>`
      SELECT status::text AS s, count(*)::int AS n, min(created_at) AS oldest FROM outbound_messages GROUP BY 1`;
    for (const r of rows) {
      const k = r.s.toLowerCase() as 'pending' | 'sending' | 'sent' | 'failed';
      if (k in queue) queue[k] = Number(r.n);
      if (k === 'pending' && r.oldest) queue.oldestPendingAgeMs = Math.max(0, Date.now() - new Date(r.oldest).getTime());
    }
    return { configured: true, queue, agent: { code: 'paula' as const } };
  }

  // ───────────────────────── conversaciones ─────────────────────────

  private async select(where: Prisma.Sql, limit: number, db: Prisma.TransactionClient | PrismaClient = this.client(), offset = 0) {
    const rows = await db.$queryRaw<ConvRow[]>`
      SELECT s.session_id AS id, s.phone_e164, s.third_party_id, s.third_party_name, s.flow, s.mode::text AS mode,
             s.status::text AS status, s.assigned_to, coalesce(s.assigned_to_name, u.name) AS assigned_to_name,
             s.created_at, s.last_message_at, s.last_user_activity_at, s.closed_at, s.close_reason::text AS close_reason,
             s.message_count, s.version, s.last_message_preview AS last_preview, s.last_message_direction::text AS last_direction,
             c.display_name, c.provider_profile_name,
             lm.role::text AS last_role, lm.content AS last_content, lm.display_text AS last_display
        FROM sessions s
        LEFT JOIN contacts c ON c.contact_id = s.contact_id
        LEFT JOIN users u ON u.id = s.assigned_to
        LEFT JOIN LATERAL (
          SELECT m.role, m.content, m.display_text FROM messages m
           WHERE m.session_id = s.session_id AND m.visibility::text = 'PUBLIC'
           ORDER BY m.created_at DESC LIMIT 1
        ) lm ON true
        ${where}
       ORDER BY coalesce(s.last_message_at, s.created_at) DESC
       LIMIT ${limit} OFFSET ${offset}`;
    return rows.map(toConversation);
  }

  /**
   * Bandejas (reglas del portal de Paula):
   *  - all: todas. mine: asignadas a mi usuario (cualquier estado). closed: status CLOSED.
   *  - unassigned: sin asesor asignado y no cerradas (assignedTo = null).
   *  - attention (extra de JAN para la campana y los avisos): no cerradas en modo AGENT (IA) o MANUAL sin asignar (handoff).
   * Filtros opcionales: status, mode, q (nombre, telefono, NIT o id). Paginacion por offset ("cargar mas").
   */
  async conversationsPage(view: PaulaView, limit: number, mirrorId?: string | null, opts: { status?: string; mode?: string; q?: string; offset?: number } = {}) {
    const n = Math.min(Math.max(Math.trunc(limit) || 30, 1), 500);
    const offset = Math.max(Math.trunc(opts.offset ?? 0) || 0, 0);
    const conds: Prisma.Sql[] = [];
    if (view === 'unassigned') conds.push(Prisma.sql`s.assigned_to IS NULL AND s.status::text <> 'CLOSED'`);
    else if (view === 'closed') conds.push(Prisma.sql`s.status::text = 'CLOSED'`);
    else if (view === 'attention') conds.push(Prisma.sql`s.status::text <> 'CLOSED' AND (s.mode::text = 'AGENT' OR (s.mode::text = 'MANUAL' AND s.assigned_to IS NULL))`);
    else if (view === 'mine') {
      if (!mirrorId) return { rows: [] as ReturnType<typeof toConversation>[], hasMore: false, nextOffset: null as number | null };
      conds.push(Prisma.sql`s.assigned_to = ${mirrorId}`);
    }
    if (opts.status && ['CREATED', 'ACTIVE', 'PENDING_TIMEOUT', 'CLOSED', 'ERROR'].includes(opts.status)) conds.push(Prisma.sql`s.status::text = ${opts.status}`);
    if (opts.mode && ['AUTOMATIC', 'AGENT', 'MANUAL'].includes(opts.mode)) conds.push(Prisma.sql`s.mode::text = ${opts.mode}`);
    const term = (opts.q ?? '').trim();
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(Prisma.sql`(s.phone_e164 ILIKE ${like} OR s.third_party_id ILIKE ${like} OR s.session_id ILIKE ${like} OR c.display_name ILIKE ${like} OR c.provider_profile_name ILIKE ${like} OR s.third_party_name ILIKE ${like})`);
    }
    const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const rows = await this.select(where, n + 1, this.client(), offset);
    const hasMore = rows.length > n;
    return { rows: hasMore ? rows.slice(0, n) : rows, hasMore, nextOffset: hasMore ? offset + n : (null as number | null) };
  }

  async conversations(view: PaulaView, limit: number, mirrorId?: string | null) {
    return (await this.conversationsPage(view, limit || 200, mirrorId)).rows;
  }

  /** Una conversacion por id (404 si no existe). */
  async conversation(id: string, db?: Prisma.TransactionClient | PrismaClient) {
    const rows = await this.select(Prisma.sql`WHERE s.session_id = ${id}`, 1, db);
    if (!rows.length) throw new NotFoundException('Conversación no encontrada.');
    return rows[0];
  }

  /**
   * Mensajes en orden cronologico. Sin `before`: los ultimos `limit` (por defecto 1000). Con `before` (ISO): los `limit`
   * anteriores a esa fecha (paginacion hacia atras). `hasMore` indica que hay mensajes mas antiguos.
   * 404 si la conversacion no existe.
   */
  async messages(id: string, before?: string, limit = 1000) {
    const db = this.client();
    const exists = await db.$queryRaw<{ id: string }[]>`SELECT session_id AS id FROM sessions WHERE session_id = ${id}`;
    if (!exists.length) throw new NotFoundException('Conversación no encontrada.');
    const n = Math.min(Math.max(Math.trunc(limit) || 1000, 1), 1000);
    let cutoff = Prisma.empty;
    if (before) {
      const d = new Date(before);
      if (Number.isNaN(d.getTime())) throw new BadRequestException('El parámetro "before" no es una fecha válida.');
      cutoff = Prisma.sql`AND created_at < ${d.toISOString()}::timestamp`;
    }
    const rows = await db.$queryRaw<MsgRow[]>`
      SELECT * FROM (
        SELECT message_id AS id, author_id, deleted_at, role::text AS role, type::text AS type, visibility::text AS visibility, content, display_text,
               attachments, author_name, is_deleted, delivery_status::text AS delivery_status, created_at
          FROM messages WHERE session_id = ${id} ${cutoff} ORDER BY created_at DESC LIMIT ${n + 1}
      ) t ORDER BY t.created_at ASC`;
    const hasMore = rows.length > n;
    return { items: (hasMore ? rows.slice(1) : rows).map(toMessage), hasMore };
  }

  /** Linea de tiempo de auditoria de una conversacion (tabla audit_events de Paula), orden cronologico. */
  async audit(id: string) {
    const db = this.client();
    const exists = await db.$queryRaw<{ id: string }[]>`SELECT session_id AS id FROM sessions WHERE session_id = ${id}`;
    if (!exists.length) throw new NotFoundException('Conversación no encontrada.');
    const rows = await db.$queryRaw<{ id: string; action: string; actor_type: string; actor_name: string | null; created_at: Date }[]>`
      SELECT event_id AS id, event_type AS action, actor_type::text AS actor_type, actor_name, created_at
        FROM audit_events WHERE session_id = ${id} ORDER BY created_at ASC LIMIT 500`;
    return rows.map((e) => ({ id: e.id, action: e.action, actorType: e.actor_type, actorName: e.actor_name, at: e.created_at }));
  }

  async message(messageId: string, db: Prisma.TransactionClient | PrismaClient = this.client()) {
    const rows = await db.$queryRaw<MsgRow[]>`
      SELECT message_id AS id, author_id, deleted_at, role::text AS role, type::text AS type, visibility::text AS visibility, content, display_text,
             attachments, author_name, is_deleted, delivery_status::text AS delivery_status, created_at
        FROM messages WHERE message_id = ${messageId}`;
    if (!rows.length) throw new NotFoundException('Mensaje no encontrado.');
    return toMessage(rows[0]);
  }

  // ───────────────────────── directorio ─────────────────────────

  async directory(q?: string, filter: DirFilter = 'all') {
    const term = (q ?? '').trim();
    const conds: Prisma.Sql[] = [Prisma.sql`is_deleted = false`];
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(Prisma.sql`(username ILIKE ${like} OR nit ILIKE ${like} OR phone_e164 ILIKE ${like} OR display_name ILIKE ${like} OR bsuid ILIKE ${like})`);
    }
    if (filter === 'pending') conds.push(Prisma.sql`phone_e164 IS NULL AND auth_status::text = 'AUTHORIZED'`);
    else if (filter === 'authorized') conds.push(Prisma.sql`phone_e164 IS NOT NULL AND auth_status::text = 'AUTHORIZED'`);
    else if (filter === 'not_authorized') conds.push(Prisma.sql`auth_status::text = 'NOT_AUTHORIZED'`);
    const rows = await this.client().$queryRaw<DirRow[]>`
      SELECT id, phone_e164, nit, bsuid, username, display_name, auth_status::text AS auth_status, is_deleted, created_at, updated_at
        FROM phone_directory WHERE ${Prisma.join(conds, ' AND ')} ORDER BY username ASC LIMIT 500`;
    return rows.map(toDirItem);
  }

  async directoryItem(id: string, db: Prisma.TransactionClient | PrismaClient = this.client()) {
    const rows = await db.$queryRaw<DirRow[]>`
      SELECT id, phone_e164, nit, bsuid, username, display_name, auth_status::text AS auth_status, is_deleted, created_at, updated_at
        FROM phone_directory WHERE id = ${id}`;
    return rows[0] ?? null;
  }

  // ───────────────────────── uso (tablero de Inicio) ─────────────────────────

  /**
   * Uso agregado (SOLO cifras). Misma forma que ValeriSource.usage. Zona horaria Bogota.
   * Habilidades = opciones del menu elegidas por las personas (menu_1..menu_6, agente_humano).
   * Autenticaciones = eventos AUTENTICACION.OWNER_* que el bot deja en audit_events.
   */
  async usage(days = 30) {
    const db = this.client();
    const d = Math.min(Math.max(Math.trunc(days) || 30, 1), 180);
    const since = Prisma.sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${d}::int)`;
    const [tot] = await db.$queryRaw<{ sessions: number; people: number; messages: number; ai: number; active: number }[]>`
      SELECT count(*)::int AS sessions, count(DISTINCT s.phone_e164)::int AS people, coalesce(sum(s.message_count), 0)::int AS messages,
             (count(*) FILTER (WHERE s.mode::text = 'AGENT' OR s.flow = 'AGENTE_IA'
                OR EXISTS (SELECT 1 FROM audit_events e WHERE e.session_id = s.session_id AND e.event_type = 'AI_AGENT_STARTED')))::int AS ai,
             (count(*) FILTER (WHERE s.status::text = 'ACTIVE'))::int AS active
        FROM sessions s WHERE s.created_at >= ${since}`;
    const daily = await db.$queryRaw<{ day: string; sessions: number; people: number }[]>`
      SELECT to_char(g.d, 'YYYY-MM-DD') AS day, count(s.session_id)::int AS sessions, count(DISTINCT s.phone_e164)::int AS people
        FROM generate_series((now() AT TIME ZONE 'America/Bogota')::date - 13, (now() AT TIME ZONE 'America/Bogota')::date, interval '1 day') AS g(d)
        LEFT JOIN sessions s ON ((s.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Bogota')::date = g.d::date
       GROUP BY g.d ORDER BY g.d`;
    const skills = await db.$queryRaw<{ id: string; n: number }[]>`
      SELECT content AS id, count(*)::int AS n FROM messages
       WHERE direction::text = 'INBOUND' AND role::text = 'user'
         AND content IN ('menu_1','menu_2','menu_3','menu_4','menu_5','menu_6','agente_humano')
         AND created_at >= ${since}
       GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
    const hours = await db.$queryRaw<{ h: number; n: number }[]>`
      SELECT extract(hour FROM (created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Bogota')::int AS h, count(*)::int AS n
        FROM messages WHERE direction::text = 'INBOUND' AND created_at >= ${since} GROUP BY 1 ORDER BY 1`;
    const auth = await db.$queryRaw<{ r: string; n: number }[]>`
      SELECT substring(event_type from 'AUTENTICACION\\.(.*)$') AS r, count(*)::int AS n FROM audit_events
       WHERE event_type LIKE 'AUTENTICACION.OWNER\\_%' AND created_at >= ${since} GROUP BY 1 ORDER BY 2 DESC`;
    const closes = await db.$queryRaw<{ r: string; n: number }[]>`
      SELECT coalesce(close_reason::text, 'OPEN') AS r, count(*)::int AS n FROM sessions
       WHERE created_at >= ${since} GROUP BY 1 ORDER BY 2 DESC`;
    const byHour = Array.from({ length: 24 }, (_, h) => hours.find((x) => Number(x.h) === h)?.n ?? 0);
    return {
      rangeDays: d,
      totals: { conversations: tot?.sessions ?? 0, people: tot?.people ?? 0, messages: tot?.messages ?? 0, aiConversations: tot?.ai ?? 0, activeNow: tot?.active ?? 0 },
      daily: daily.map((x) => ({ day: x.day, conversations: Number(x.sessions), people: Number(x.people) })),
      skills: skills.map((x) => ({ id: x.id, label: MENU_LABELS[x.id] ?? x.id, uses: Number(x.n) })),
      hours: byHour.map(Number),
      auth: auth.filter((x) => x.r).map((x) => ({ result: x.r, count: Number(x.n) })),
      closes: closes.map((x) => ({ reason: CLOSE_ES[x.r] ?? (x.r === 'OPEN' ? 'Abierta' : x.r), count: Number(x.n) })),
    };
  }
}

// ───────────────────────── mapeos ─────────────────────────

function readable(text: string | null | undefined) {
  const t = text ?? '';
  return MENU_LABELS[t] ?? t;
}

function toConversation(r: ConvRow) {
  const closed = r.status === 'CLOSED';
  const status = closed ? 'Cerrada' : r.status === 'ACTIVE' ? 'Activa' : 'Pendiente';
  const mode = (['AUTOMATIC', 'AGENT', 'MANUAL'].includes(r.mode) ? r.mode : 'AUTOMATIC') as 'AUTOMATIC' | 'AGENT' | 'MANUAL';
  const lastFrom: 'user' | 'bot' | 'advisor' =
    r.last_role === 'user' ? 'user'
    : r.last_role === 'advisor' ? 'advisor'
    : r.last_role ? 'bot'
    : r.last_direction === 'INBOUND' ? 'user' : 'bot';
  return {
    id: r.id,
    name: r.display_name?.trim() || r.provider_profile_name?.trim() || `WhatsApp ${maskPhone(r.phone_e164)}`,
    phone: maskPhone(r.phone_e164),
    nit: maskNit(r.third_party_id),
    thirdPartyName: r.third_party_name ?? null,
    status: status as 'Activa' | 'Cerrada' | 'Pendiente',
    rawStatus: r.status,
    mode,
    modeLabel: MODE_LABEL[mode] as 'Paula (menú)' | 'Agente IA' | 'Asesor',
    assignedTo: r.assigned_to,
    assignedToName: r.assigned_to ? r.assigned_to_name ?? null : null,
    flow: r.flow ?? null,
    startedAt: r.created_at,
    lastActivityAt: r.last_message_at ?? r.created_at,
    closedAt: r.closed_at,
    closeReason: r.close_reason ? CLOSE_ES[r.close_reason] ?? r.close_reason : null,
    messageCount: Number(r.message_count),
    last: readable(r.last_preview ?? r.last_display ?? r.last_content),
    lastFrom,
    version: Number(r.version),
    reactivable: esReactivable(r),
    needsAdvisor: mode === 'MANUAL' && !r.assigned_to && !closed,
  };
}

function describeMessage(type: string, attachments: unknown): string {
  if (type === 'image') return '🖼️ Imagen';
  if (type === 'document') return '📄 Documento';
  if (type === 'system_event') return '⚙️ Evento del sistema';
  if (type === 'tool_call') return '🔧 Consulta interna';
  const a = attachments as { filename?: string } | null;
  return a?.filename ? `📎 ${a.filename}` : `(${type})`;
}

function toMessage(m: MsgRow) {
  const note = m.type === 'internal_note' || m.visibility === 'INTERNAL';
  const from: 'user' | 'bot' | 'advisor' | 'note' | 'system' =
    note ? 'note'
    : m.role === 'user' ? 'user'
    : m.role === 'advisor' ? 'advisor'
    : m.role === 'assistant' ? 'bot'
    : 'system';
  const raw = m.display_text ?? m.content;
  return {
    id: m.id,
    from,
    type: m.type === 'tool_call' ? 'system_event' : m.type,
    text: m.is_deleted ? 'Mensaje eliminado' : raw ? readable(raw) : describeMessage(m.type, m.attachments),
    at: m.created_at,
    authorName: m.author_name ?? null,
    deleted: m.is_deleted === true,
    deletedAt: m.deleted_at ?? null,
    authorId: m.author_id ?? null,
    deliveryStatus: m.delivery_status ?? null,
  };
}

export function toDirItem(r: DirRow) {
  const state: 'pending' | 'authorized' | 'not_authorized' =
    r.auth_status === 'NOT_AUTHORIZED' ? 'not_authorized' : r.phone_e164 ? 'authorized' : 'pending';
  return {
    id: r.id,
    username: r.username,
    phone: maskPhone(r.phone_e164),
    phoneE164: r.phone_e164,
    nit: r.nit,
    bsuid: r.bsuid,
    displayName: r.display_name,
    authStatus: r.auth_status,
    state,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
