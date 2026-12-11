import { Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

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

  private client(): PrismaClient {
    const url = process.env.VALERI_DATABASE_URL?.trim();
    if (!url) throw new ServiceUnavailableException('Falta VALERI_DATABASE_URL: la base de Valeri no está configurada.');
    this.db ??= new PrismaClient({ datasourceUrl: url });
    return this.db;
  }

  async onModuleDestroy() {
    await this.db?.$disconnect();
  }

  /** Conversaciones (sesiones) con el ultimo mensaje, de la mas reciente a la mas antigua. */
  async conversations(limit: number) {
    const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const rows = await this.client().$queryRaw<ConvRow[]>`
      SELECT s.id, s.wa_id, s.status::text AS status, s.agent_mode, s.started_at, s.last_activity_at,
             s.closed_at, s.close_reason::text AS close_reason, s.message_count,
             c.profile_name, c.verified_at, c.phone_declared,
             lm.content AS last_content, lm.direction::text AS last_direction, lm.created_at AS last_at
        FROM sessions s
        JOIN contacts c ON c.wa_id = s.wa_id
        LEFT JOIN LATERAL (
          SELECT m.content, m.direction, m.created_at FROM messages m
           WHERE m.session_id = s.id ORDER BY m.created_at DESC LIMIT 1
        ) lm ON true
       ORDER BY s.last_activity_at DESC
       LIMIT ${n}`;
    return rows.map(toConversation);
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
    const rows = await db.$queryRaw<MsgRow[]>`
      SELECT id, direction::text AS direction, type, content, payload, created_at
        FROM messages WHERE session_id = ${id} ORDER BY created_at ASC`;
    return rows.map((m) => ({
      id: m.id,
      from: m.direction === 'INBOUND' ? 'user' : 'bot',
      type: m.type,
      text: m.content ?? describe(m.type, m.payload),
      at: m.created_at,
    }));
  }
}

interface ConvRow {
  id: string; wa_id: string; status: string; agent_mode: boolean; started_at: Date; last_activity_at: Date;
  closed_at: Date | null; close_reason: string | null; message_count: number;
  profile_name: string | null; verified_at: Date | null; phone_declared: string | null;
  last_content: string | null; last_direction: string | null; last_at: Date | null;
}
interface MsgRow { id: string; direction: string; type: string; content: string | null; payload: unknown; created_at: Date; }

const CLOSE_ES: Record<string, string> = { USER_FINISHED: 'Finalizada por el usuario', TIMEOUT: 'Cerrada por inactividad', SYSTEM: 'Cierre técnico' };

/** "573001234567" -> "••• ••• 4567" (el numero completo no sale del servidor). */
function mask(wa: string | null) {
  return wa ? `••• ••• ${wa.slice(-4)}` : '—';
}

function toConversation(r: ConvRow) {
  return {
    id: r.id,
    name: r.profile_name?.trim() || `WhatsApp ${mask(r.wa_id)}`,
    phone: mask(r.wa_id),
    status: r.status === 'ACTIVE' ? 'Activa' : 'Cerrada',
    mode: r.agent_mode ? 'Agente IA' : 'Menú',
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
