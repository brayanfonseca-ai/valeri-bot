import { Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { formatPhone } from '../../infrastructure/phone-format';

/**
 * Lectura (SOLO LECTURA) de las conversaciones de Valeri en su propia base `valeri_bot`
 * (tablas sessions, messages, contacts). Conexion en .env: VALERI_DATABASE_URL.
 *
 * Se usa un PrismaClient aparte solo para $queryRaw (el esquema del portal no describe
 * esas tablas). Los numeros de telefono se enmascaran antes de salir del servidor.
 * La usan la consola de Valeri (/admin/valeri/...) y el endpoint transversal /admin/conversations.
 */
@Injectable()
export class ValeriSource implements OnModuleDestroy {
  private db?: PrismaClient;

  /** true si la base de Valeri esta configurada en el .env. */
  configured() {
    return !!process.env.VALERI_DATABASE_URL?.trim();
  }

  /** Cliente para SQL crudo y transacciones (lo usa ValeriService). 503 si no esta configurada. */
  client(): PrismaClient {
    const url = process.env.VALERI_DATABASE_URL?.trim();
    if (!url) throw new ServiceUnavailableException('Falta VALERI_DATABASE_URL: la base de Valeri no está configurada.');
    this.db ??= new PrismaClient({ datasourceUrl: url });
    return this.db;
  }

  async onModuleDestroy() {
    await this.db?.$disconnect();
  }

  /**
   * Conversaciones (sesiones) con el ultimo mensaje, de la mas reciente a la mas antigua.
   * Forma LEGADA (la usan /admin/conversations y el dashboard). Las notas internas no cuentan como "ultimo mensaje".
   */
  async conversations(limit: number) {
    const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const rows = await this.client().$queryRaw<ConvRow[]>`${CONV_SELECT} ${Prisma.empty} ORDER BY s.last_activity_at DESC LIMIT ${n}`;
    return rows.map(toConversation);
  }

  // ───────────────────────── consola de asesor (JAN) ─────────────────────────

  /** Estado de la cola de salida (outbound_messages). */
  async status() {
    const queue = { pending: 0, sending: 0, sent: 0, failed: 0, oldestPendingAgeMs: 0 };
    if (!this.configured()) return { configured: false, queue };
    const rows = await this.client().$queryRaw<{ s: string; n: number; oldest: Date | null }[]>`
      SELECT status AS s, count(*)::int AS n, min(created_at) AS oldest FROM outbound_messages GROUP BY 1`;
    for (const r of rows) {
      const k = r.s.toLowerCase() as 'pending' | 'sending' | 'sent' | 'failed';
      if (k in queue) queue[k] = Number(r.n);
      if (k === 'pending' && r.oldest) queue.oldestPendingAgeMs = Math.max(0, Date.now() - new Date(r.oldest).getTime());
    }
    return { configured: true, queue };
  }

  /**
   * Bandejas de la consola (mismas reglas que Paula):
   *  - all: todas. mine: asignadas a `jan-<uuid>` del actor. closed: status CLOSED.
   *  - unassigned: abiertas en MANUAL sin asesor (pidieron asesor).
   *  - attention: abiertas en modo AGENT (IA) o MANUAL sin asignar.
   * Filtros: status (ACTIVE|CLOSED), mode (AUTOMATIC|AGENT|MANUAL), q (nombre, ultimos digitos o id). Paginado por offset.
   */
  async conversationsPage(view: ValeriView, limit: number, mirrorId?: string | null, opts: { status?: string; mode?: string; q?: string; offset?: number; agentKind?: string } = {}) {
    const n = Math.min(Math.max(Math.trunc(limit) || 30, 1), 500);
    const offset = Math.max(Math.trunc(opts.offset ?? 0) || 0, 0);
    const conds: Prisma.Sql[] = [];
    if (view === 'unassigned') conds.push(Prisma.sql`s.status::text <> 'CLOSED' AND s.mode = 'MANUAL' AND s.assigned_to IS NULL`);
    else if (view === 'closed') conds.push(Prisma.sql`s.status::text = 'CLOSED'`);
    else if (view === 'attention') conds.push(Prisma.sql`s.status::text <> 'CLOSED' AND ((s.mode = 'AUTOMATIC' AND s.agent_mode) OR (s.mode = 'MANUAL' AND s.assigned_to IS NULL))`);
    else if (view === 'mine') {
      if (!mirrorId) return { rows: [] as ReturnType<typeof toConsoleConversation>[], hasMore: false, nextOffset: null as number | null };
      conds.push(Prisma.sql`s.assigned_to = ${mirrorId}`);
    }
    if (opts.status && ['ACTIVE', 'CLOSED'].includes(opts.status)) conds.push(Prisma.sql`s.status::text = ${opts.status}`);
    if (opts.mode === 'MANUAL') conds.push(Prisma.sql`s.mode = 'MANUAL'`);
    else if (opts.mode === 'AGENT') conds.push(Prisma.sql`s.mode = 'AUTOMATIC' AND s.agent_mode`);
    else if (opts.mode === 'AUTOMATIC') conds.push(Prisma.sql`s.mode = 'AUTOMATIC' AND NOT s.agent_mode`);
    if (opts.agentKind && (AGENT_KINDS as readonly string[]).includes(opts.agentKind)) conds.push(Prisma.sql`s.agent_kind = ${opts.agentKind}`);
    const term = (opts.q ?? '').trim();
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(Prisma.sql`(s.wa_id ILIKE ${like} OR s.id ILIKE ${like} OR c.profile_name ILIKE ${like} OR s.assigned_to_name ILIKE ${like})`);
    }
    const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const rows = await this.client().$queryRaw<ConvRow[]>`${CONV_SELECT} ${where} ORDER BY s.last_activity_at DESC LIMIT ${n + 1} OFFSET ${offset}`;
    const hasMore = rows.length > n;
    return { rows: (hasMore ? rows.slice(0, n) : rows).map(toConsoleConversation), hasMore, nextOffset: hasMore ? offset + n : (null as number | null) };
  }

  /** Una conversacion en la forma de la consola (404 si no existe). */
  async conversation(id: string, db: Prisma.TransactionClient | PrismaClient = this.client()) {
    const rows = await db.$queryRaw<ConvRow[]>`${CONV_SELECT} WHERE s.id = ${id} LIMIT 1`;
    if (!rows.length) throw new NotFoundException('Conversación no encontrada.');
    return toConsoleConversation(rows[0]);
  }

  /** Mensajes para la consola: incluye notas internas (from='note'). 404 si la conversacion no existe. */
  async consoleMessages(id: string) {
    const db = this.client();
    const exists = await db.$queryRaw<{ id: string }[]>`SELECT id FROM sessions WHERE id = ${id}`;
    if (!exists.length) throw new NotFoundException('Conversación no encontrada.');
    const rows = await db.$queryRaw<MsgRow[]>`${MSG_SELECT} WHERE session_id = ${id} ORDER BY created_at ASC`;
    return rows.map(toConsoleMessage);
  }

  async consoleMessage(messageId: string, db: Prisma.TransactionClient | PrismaClient = this.client()) {
    const rows = await db.$queryRaw<MsgRow[]>`${MSG_SELECT} WHERE id = ${messageId}`;
    if (!rows.length) throw new NotFoundException('Mensaje no encontrado.');
    return toConsoleMessage(rows[0]);
  }

  /** Linea de tiempo de auditoria de la conversacion (audit_events de Valeri), orden cronologico. */
  async audit(id: string) {
    const db = this.client();
    const exists = await db.$queryRaw<{ id: string }[]>`SELECT id FROM sessions WHERE id = ${id}`;
    if (!exists.length) throw new NotFoundException('Conversación no encontrada.');
    const rows = await db.$queryRaw<{ id: string; action: string; actor_id: string | null; actor_name: string | null; created_at: Date }[]>`
      SELECT id, event_type AS action, actor_id, actor_name, created_at
        FROM audit_events WHERE session_id = ${id} ORDER BY created_at ASC LIMIT 500`;
    return rows.map((e) => ({ id: e.id, action: e.action, actorType: e.actor_id ? 'USER' : 'SYSTEM', actorName: e.actor_name, at: e.created_at }));
  }

  /**
   * Uso agregado para el tablero de Inicio (SOLO cifras, sin datos personales). Zona horaria Bogotá.
   * - Conversaciones por día (últimos 14 días, con ceros).
   * - Opciones del menú elegidas (= habilidades), sin los pasos de empresa/año/mes.
   * - Mensajes de personas por hora del día, modo menú vs agente IA, autenticaciones y cierres.
   */
  async usage(days = 30) {
    const db = this.client();
    const d = Math.min(Math.max(Math.trunc(days) || 30, 1), 180);
    const [tot] = await db.$queryRaw<{ sessions: number; people: number; messages: number; ai: number; active: number }[]>`
      SELECT count(*)::int AS sessions, count(DISTINCT wa_id)::int AS people, coalesce(sum(message_count), 0)::int AS messages,
             (count(*) FILTER (WHERE agent_mode))::int AS ai, (count(*) FILTER (WHERE status::text = 'ACTIVE'))::int AS active
        FROM sessions WHERE started_at >= now() - make_interval(days => ${d}::int)`;
    const daily = await db.$queryRaw<{ day: string; sessions: number; people: number }[]>`
      SELECT to_char(g.d, 'YYYY-MM-DD') AS day, count(s.id)::int AS sessions, count(DISTINCT s.wa_id)::int AS people
        FROM generate_series((now() AT TIME ZONE 'America/Bogota')::date - 13, (now() AT TIME ZONE 'America/Bogota')::date, interval '1 day') AS g(d)
        LEFT JOIN sessions s ON (s.started_at AT TIME ZONE 'America/Bogota')::date = g.d::date
       GROUP BY g.d ORDER BY g.d`;
    const skills = await db.$queryRaw<{ id: string; label: string; n: number }[]>`
      SELECT payload->>'idFila' AS id, max(content) AS label, count(*)::int AS n
        FROM messages
       WHERE direction::text = 'INBOUND' AND type = 'list' AND payload->>'idFila' IS NOT NULL
         AND payload->>'idFila' !~ '^(empresa_|anio_|mes_)'
         AND created_at >= now() - make_interval(days => ${d}::int)
       GROUP BY 1 ORDER BY 3 DESC LIMIT 8`;
    const hours = await db.$queryRaw<{ h: number; n: number }[]>`
      SELECT extract(hour FROM created_at AT TIME ZONE 'America/Bogota')::int AS h, count(*)::int AS n
        FROM messages WHERE direction::text = 'INBOUND' AND created_at >= now() - make_interval(days => ${d}::int)
       GROUP BY 1 ORDER BY 1`;
    const auth = await db.$queryRaw<{ r: string; n: number }[]>`
      SELECT result::text AS r, count(*)::int AS n FROM auth_attempts
       WHERE created_at >= now() - make_interval(days => ${d}::int) GROUP BY 1 ORDER BY 2 DESC`;
    const closes = await db.$queryRaw<{ r: string; n: number }[]>`
      SELECT coalesce(close_reason::text, 'OPEN') AS r, count(*)::int AS n FROM sessions
       WHERE started_at >= now() - make_interval(days => ${d}::int) GROUP BY 1 ORDER BY 2 DESC`;
    const byHour = Array.from({ length: 24 }, (_, h) => hours.find((x) => Number(x.h) === h)?.n ?? 0);
    return {
      rangeDays: d,
      totals: { conversations: tot?.sessions ?? 0, people: tot?.people ?? 0, messages: tot?.messages ?? 0, aiConversations: tot?.ai ?? 0, activeNow: tot?.active ?? 0 },
      daily: daily.map((x) => ({ day: x.day, conversations: Number(x.sessions), people: Number(x.people) })),
      skills: skills.map((x) => ({ id: x.id, label: x.label ?? x.id, uses: Number(x.n) })),
      hours: byHour.map(Number),
      auth: auth.map((x) => ({ result: x.r, count: Number(x.n) })),
      closes: closes.map((x) => ({ reason: CLOSE_ES[x.r] ?? (x.r === 'OPEN' ? 'Abierta' : x.r), count: Number(x.n) })),
    };
  }

  /** Mensajes de una conversacion, en orden cronologico. 404 si no existe. */
  async messages(id: string) {
    const db = this.client();
    const exists = await db.$queryRaw<{ id: string }[]>`SELECT id FROM sessions WHERE id = ${id}`;
    if (!exists.length) throw new NotFoundException('Conversación no encontrada.');
    // Las notas internas (visibility='INTERNAL') NO salen por aqui (lo usa /admin/conversations); solo la consola las ve.
    const rows = await db.$queryRaw<MsgRow[]>`${MSG_SELECT} WHERE session_id = ${id} AND visibility <> 'INTERNAL' ORDER BY created_at ASC`;
    return rows.map((m) => ({
      id: m.id,
      from: m.role === 'advisor' ? 'advisor' : m.direction === 'INBOUND' ? 'user' : 'bot',
      type: m.type,
      text: m.content ?? describe(m.type, m.payload),
      at: m.created_at,
    }));
  }
}

/** Ventana (horas) de reactivacion de una conversacion cerrada por inactividad (igual que ValeriService). */
const REACTIVATION_WINDOW_HOURS = Number(process.env.REACTIVATION_WINDOW_HOURS ?? 24);

export type ValeriView = 'all' | 'mine' | 'unassigned' | 'closed' | 'attention';

interface ConvRow {
  id: string; wa_id: string; status: string; agent_mode: boolean; agent_kind: string | null; started_at: Date; last_activity_at: Date;
  closed_at: Date | null; close_reason: string | null; message_count: number;
  mode: string; assigned_to: string | null; assigned_to_name: string | null; advisor_requested_at: Date | null; version: number;
  profile_name: string | null; verified_at: Date | null; phone_declared: string | null;
  last_content: string | null; last_direction: string | null; last_at: Date | null; last_role: string | null;
}
interface MsgRow {
  id: string; direction: string; type: string; content: string | null; payload: unknown; created_at: Date;
  role: string | null; visibility: string; author_id: string | null; author_name: string | null; delivery_status: string | null;
}

/** El ultimo mensaje ignora las notas internas. */
const CONV_SELECT = Prisma.sql`
  SELECT s.id, s.wa_id, s.status::text AS status, s.agent_mode, s.agent_kind, s.started_at, s.last_activity_at,
         s.closed_at, s.close_reason::text AS close_reason, s.message_count,
         s.mode, s.assigned_to, s.assigned_to_name, s.advisor_requested_at, s.version,
         c.profile_name, c.verified_at, c.phone_declared,
         lm.content AS last_content, lm.direction::text AS last_direction, lm.created_at AS last_at, lm.role AS last_role
    FROM sessions s
    JOIN contacts c ON c.wa_id = s.wa_id
    LEFT JOIN LATERAL (
      SELECT m.content, m.direction, m.created_at, m.role FROM messages m
       WHERE m.session_id = s.id AND m.visibility <> 'INTERNAL' ORDER BY m.created_at DESC LIMIT 1
    ) lm ON true`;

const MSG_SELECT = Prisma.sql`
  SELECT id, direction::text AS direction, type, content, payload, created_at, role, visibility, author_id, author_name, delivery_status
    FROM messages`;

export const AGENT_KINDS = ['rrhh', 'vial', 'prueba'] as const;
const AGENT_KIND_LABEL: Record<string, string> = { rrhh: 'Agente IA (RR. HH.)', vial: 'Novedades viales', prueba: 'Agente de prueba' };
/** Tipo de agente IA de la sesion (null si no usa agente o el valor no es conocido). */
function kindOf(r: ConvRow) {
  const k = r.agent_kind && (AGENT_KINDS as readonly string[]).includes(r.agent_kind) ? (r.agent_kind as (typeof AGENT_KINDS)[number]) : null;
  return { agentKind: k, agentKindLabel: k ? AGENT_KIND_LABEL[k] : null };
}

const CLOSE_ES: Record<string, string> = {
  USER_FINISHED: 'Finalizada por el usuario', TIMEOUT: 'Cerrada por inactividad', SYSTEM: 'Cierre técnico', MANUAL: 'Cerrada por un asesor',
};

/** Teléfono completo y legible para la consola ("+57 320 985 6416"). Antes se enmascaraba. */
function mask(wa: string | null) {
  return wa ? formatPhone(wa) : '—';
}

function toConversation(r: ConvRow) {
  return {
    id: r.id,
    name: r.profile_name?.trim() || `WhatsApp ${mask(r.wa_id)}`,
    phone: mask(r.wa_id),
    status: r.status === 'ACTIVE' ? 'Activa' : 'Cerrada',
    mode: r.mode === 'MANUAL' ? 'Asesor' : r.agent_mode ? 'Agente IA' : 'Menú',
    ...kindOf(r),
    assignedToName: r.assigned_to ? r.assigned_to_name : null,
    ...kindOf(r),
    verified: !!r.verified_at,
    verifiedAt: r.verified_at,
    phoneDeclared: r.phone_declared ? mask(r.phone_declared) : null,
    startedAt: r.started_at,
    lastActivityAt: r.last_activity_at,
    closedAt: r.closed_at,
    closeReason: r.close_reason ? CLOSE_ES[r.close_reason] ?? r.close_reason : null,
    messageCount: Number(r.message_count),
    last: r.last_content ?? '',
    lastFrom: r.last_direction === 'INBOUND' ? 'user' : 'bot',
  };
}

const MODE_LABEL = { AUTOMATIC: 'Valeri (menú)', AGENT: 'Agente IA', MANUAL: 'Asesor' } as const;

/** Conversacion en la forma de la consola de asesor (paridad con Paula). */
function toConsoleConversation(r: ConvRow) {
  const closed = r.status === 'CLOSED';
  const mode: 'AUTOMATIC' | 'AGENT' | 'MANUAL' = r.mode === 'MANUAL' ? 'MANUAL' : r.agent_mode ? 'AGENT' : 'AUTOMATIC';
  const lastFrom: 'user' | 'bot' | 'advisor' = r.last_direction === 'INBOUND' ? 'user' : r.last_role === 'advisor' ? 'advisor' : 'bot';
  return {
    id: r.id,
    name: r.profile_name?.trim() || `WhatsApp ${mask(r.wa_id)}`,
    phone: mask(r.wa_id),
    status: (closed ? 'Cerrada' : 'Activa') as 'Activa' | 'Cerrada',
    rawStatus: r.status,
    mode,
    modeLabel: MODE_LABEL[mode],
    ...kindOf(r),
    ...kindOf(r),
    assignedTo: r.assigned_to,
    assignedToName: r.assigned_to ? r.assigned_to_name ?? null : null,
    needsAdvisor: mode === 'MANUAL' && !r.assigned_to && !closed,
    /** Cerrada por inactividad y dentro de la ventana de reactivacion: se reactiva al tomarla. */
    reactivable: closed && r.close_reason === 'TIMEOUT' && Date.now() <= new Date(r.last_activity_at).getTime() + REACTIVATION_WINDOW_HOURS * 3600_000,
    advisorRequestedAt: r.advisor_requested_at,
    version: Number(r.version),
    messageCount: Number(r.message_count),
    verified: !!r.verified_at,
    verifiedAt: r.verified_at,
    phoneDeclared: r.phone_declared ? mask(r.phone_declared) : null,
    startedAt: r.started_at,
    lastActivityAt: r.last_activity_at,
    closedAt: r.closed_at,
    closeReason: r.close_reason ? CLOSE_ES[r.close_reason] ?? r.close_reason : null,
    lastPreview: r.last_content ?? '',
    last: r.last_content ?? '',
    lastFrom,
  };
}

/** Mensaje en la forma de la consola: incluye notas internas (from='note'). */
function toConsoleMessage(m: MsgRow) {
  const note = m.visibility === 'INTERNAL' || m.type === 'internal_note';
  const from: 'user' | 'bot' | 'advisor' | 'note' | 'system' =
    note ? 'note'
    : m.role === 'advisor' ? 'advisor'
    : m.role === 'system' ? 'system'
    : m.direction === 'INBOUND' ? 'user'
    : 'bot';
  return {
    id: m.id,
    from,
    type: m.type,
    text: m.content ?? describe(m.type, m.payload),
    at: m.created_at,
    authorName: m.author_name ?? null,
    authorId: m.author_id ?? null,
    deliveryStatus: m.delivery_status ?? null,
    deleted: false,
  };
}

/** Texto legible para mensajes sin contenido (listas, ventanas, documentos). */
function describe(type: string, payload: unknown): string {
  const p = (payload ?? {}) as { cuerpo?: { type?: string; filas?: { titulo?: string }[]; botones?: string[] } };
  const c = p.cuerpo;
  if (c?.type === 'list' && c.filas?.length) return `📋 Lista: ${c.filas.map((f) => f.titulo).join(' · ')}`;
  if (c?.type === 'buttons' && c.botones?.length) return `🔘 Botones: ${c.botones.join(' · ')}`;
  if (c?.type === 'flow' || type === 'flow') return '🪟 Ventana de registro';
  if (type === 'document') return '📄 Documento';
  if (type === 'image') return '🖼️ Imagen';
  return `(${type})`;
}
