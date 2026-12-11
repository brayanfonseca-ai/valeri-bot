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
