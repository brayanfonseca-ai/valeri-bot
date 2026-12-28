import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatPhone } from '../../infrastructure/phone-format';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Agentes con fuente propia (su propia base): no usan las tablas agent_*. */
export const AGENTES_CON_FUENTE_PROPIA = ['valeri', 'paula'];

/**
 * "573001234567" -> "••• ••• 4567". Mismo criterio de Valeri/Paula; para identificadores que no son telefono
 * (correo, id) tambien deja los ultimos 4 caracteres. Con 4 o menos caracteres no se muestra nada.
 */
export function maskUser(v: string | null | undefined): string {
  // Ahora se muestra completo (teléfono legible o el identificador tal cual): los asesores necesitan verlo.
  return formatPhone(v);
}

type ConvRow = {
  id: string; userRef: string | null; channel: string | null; status: 'ACTIVE' | 'CLOSED'; mode: string | null;
  externalSessionId: string; startedAt: Date; lastActivityAt: Date; closedAt: Date | null; closeReason: string | null; messageCount: number;
};

/**
 * Fuente de conversaciones de agentes SIN base propia (p. ej. AGT-0004 en AgentCore). Lee las tablas
 * agent_conversations / agent_messages / agent_trace_events que llena POST /runtime/conversations/events.
 * Devuelve el mismo formato que ValeriSource (id, name, phone enmascarado, status 'Activa'|'Cerrada', last, lastFrom...).
 */
@Injectable()
export class AgentStoreSource {
  constructor(private readonly prisma: PrismaService) {}

  /** Tiene conversaciones guardadas (para mostrar la fuente como OK aunque el agente no sea AI_AGENT). */
  async hasData(agentId: string): Promise<boolean> {
    return (await this.prisma.agentConversation.count({ where: { agentId }, take: 1 })) > 0;
  }

  async conversations(agentId: string, limit: number) {
    const rows: ConvRow[] = await this.prisma.agentConversation.findMany({
      where: { agentId },
      orderBy: { lastActivityAt: 'desc' },
      take: limit,
      select: {
        id: true, userRef: true, channel: true, status: true, mode: true, externalSessionId: true,
        startedAt: true, lastActivityAt: true, closedAt: true, closeReason: true, messageCount: true,
      },
    });
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    // Ultimo mensaje de cada conversacion (un solo viaje, sin cargar todos los mensajes).
    const last = await this.prisma.$queryRaw<{ conversation_id: string; from_role: string; text: string }[]>(Prisma.sql`
      SELECT DISTINCT ON (conversation_id) conversation_id, from_role, left(text, 300) AS text
      FROM agent_messages WHERE conversation_id = ANY(${ids}::uuid[]) ORDER BY conversation_id, at DESC`);
    const lastBy = new Map(last.map((l) => [l.conversation_id, l]));
    return rows.map((r) => {
      const l = lastBy.get(r.id);
      const phone = r.userRef ?? '—';
      return {
        id: r.id,
        name: r.userRef ? `Usuario ${phone}` : `Sesión ${r.externalSessionId.slice(-8)}`,
        phone,
        status: r.status === 'ACTIVE' ? 'Activa' : 'Cerrada',
        mode: r.mode ?? 'Agente IA',
        channel: r.channel,
        externalSessionId: r.externalSessionId,
        verified: false,
        verifiedAt: null,
        phoneDeclared: null,
        startedAt: r.startedAt,
        lastActivityAt: r.lastActivityAt,
        closedAt: r.closedAt,
        closeReason: r.closeReason,
        messageCount: r.messageCount,
        last: l?.text ?? '',
        lastFrom: l?.from_role === 'user' ? 'user' : 'bot',
      };
    });
  }

  /** Mensajes en orden cronologico; con includeTrace intercala la traza (resumida) como from:'trace'. */
  async messages(agentId: string, conversationId: string, includeTrace = false) {
    const conv = await this.prisma.agentConversation.findFirst({ where: { id: conversationId, agentId }, select: { id: true } });
    if (!conv) throw new NotFoundException('Conversación no encontrada.');
    const msgs = await this.prisma.agentMessage.findMany({ where: { conversationId }, orderBy: { at: 'asc' } });
    const items: { id: string; from: string; type: string; text?: string; at: Date; [k: string]: unknown }[] = msgs.map((m) => ({
      id: m.id, from: m.from, type: m.type, text: m.text, at: m.at,
    }));
    if (includeTrace) {
      const tr = await this.prisma.agentTraceEvent.findMany({
        where: { conversationId }, orderBy: { at: 'asc' },
        select: { id: true, kind: true, tool: true, latencyMs: true, error: true, at: true },
      });
      for (const t of tr) items.push({ id: t.id, from: 'trace', type: 'trace', kind: t.kind, tool: t.tool, latencyMs: t.latencyMs, error: t.error, at: t.at });
      // Orden estable: ante empate de fecha, los mensajes quedan antes que la traza.
      items.sort((a, b) => a.at.getTime() - b.at.getTime());
    }
    return items;
  }

  /** Traza completa paginada + resumen sobre TODA la conversacion (no solo la pagina). */
  async trace(conversationId: string, limit: number, offset: number) {
    const conv = await this.prisma.agentConversation.findUnique({
      where: { id: conversationId },
      select: { id: true, agentId: true, externalSessionId: true, status: true, agent: { select: { ref: true, code: true, name: true } } },
    });
    if (!conv) throw new NotFoundException('Conversación no encontrada.');
    const where = { conversationId };
    const [rows, agg, errors, total] = await Promise.all([
      this.prisma.agentTraceEvent.findMany({ where, orderBy: [{ at: 'asc' }, { id: 'asc' }], take: limit, skip: offset }),
      this.prisma.agentTraceEvent.aggregate({ where, _sum: { tokensIn: true, tokensOut: true, costUsd: true }, _avg: { latencyMs: true } }),
      this.prisma.agentTraceEvent.count({ where: { conversationId, OR: [{ kind: 'error' }, { error: { not: null } }] } }),
      this.prisma.agentTraceEvent.count({ where }),
    ]);
    return {
      conversation: { id: conv.id, externalSessionId: conv.externalSessionId, status: conv.status, agent: { id: conv.agentId, ...conv.agent } },
      data: rows.map((t) => ({
        id: t.id, eventId: t.eventId, kind: t.kind, tool: t.tool, input: t.input, output: t.output, truncated: t.truncated,
        latencyMs: t.latencyMs, error: t.error, tokensIn: t.tokensIn, tokensOut: t.tokensOut,
        costUsd: t.costUsd === null ? null : Number(t.costUsd), at: t.at,
      })),
      summary: {
        events: total,
        tokensIn: agg._sum.tokensIn ?? 0,
        tokensOut: agg._sum.tokensOut ?? 0,
        costUsd: agg._sum.costUsd ? Number(agg._sum.costUsd) : 0,
        avgLatencyMs: agg._avg.latencyMs === null ? null : Math.round(agg._avg.latencyMs),
        errors,
      },
      page: { limit, offset, total },
    };
  }
}
