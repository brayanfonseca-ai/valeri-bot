import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  ConversationEventDto, IngestEventsDto, MAX_TRACE_JSON_BYTES, MessageEventDto, TraceEventDto,
} from './agent-ingest.dto';
import { AGENTES_CON_FUENTE_PROPIA, maskUser } from './agent-store.source';

/**
 * Permiso de ingesta: rol SUPERADMIN o permiso `conversations.operate` (el mismo que ya exigen las escrituras
 * de las consolas de Valeri y Paula). Se evalua con el usuario del JWT (X-Actor-Id lo fija el guard global).
 */
export const INGEST_PERMISSION = 'conversations.operate';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConvState = {
  id: string; startedAt: Date; lastActivityAt: Date;
  /** La conversacion nacio en este lote por un message/trace (sin evento `conversation` previo). */
  auto: boolean;
  addMessages: number; minAt: Date | null; maxAt: Date | null;
};

/** Quita NUL (\u0000): Postgres no lo admite en text ni en jsonb. */
const clean = (s: string) => s.replace(/\u0000/g, '');

/** JSON a guardar con tope de tamano. Si excede, se guarda un recorte como texto y se marca truncated. */
export function limitJson(value: unknown): { value: Prisma.InputJsonValue | typeof Prisma.DbNull; truncated: boolean } {
  if (value === undefined || value === null) return { value: Prisma.DbNull, truncated: false };
  let s: string;
  try { s = JSON.stringify(value) ?? 'null'; } catch { s = JSON.stringify(String(value)); }
  s = s.replace(/\\u0000/g, '');
  if (Buffer.byteLength(s, 'utf8') <= MAX_TRACE_JSON_BYTES) return { value: JSON.parse(s) as Prisma.InputJsonValue, truncated: false };
  // Recorte por caracteres con margen, para no pasar del tope en UTF-8 multibyte.
  let cut = s.slice(0, MAX_TRACE_JSON_BYTES / 2);
  while (Buffer.byteLength(cut, 'utf8') > MAX_TRACE_JSON_BYTES - 200) cut = cut.slice(0, Math.floor(cut.length * 0.9));
  return { value: { _truncated: true, originalBytes: Buffer.byteLength(s, 'utf8'), preview: cut } as Prisma.InputJsonValue, truncated: true };
}

@Injectable()
export class AgentIngestService {
  private readonly log = new Logger('AgentIngest');

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Usuario ACTIVO del portal con SUPERADMIN o conversations.operate. 403 si no. */
  async requireActor(actorId?: string) {
    const u = actorId
      ? await this.prisma.user
          .findUnique({ where: { id: actorId }, include: { portalRole: { include: { permissions: { include: { permission: true } } } } } })
          .catch(() => null)
      : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException('Inicia sesión con un usuario activo del portal.');
    const ok = u.portalRole?.code === 'SUPERADMIN' || (u.portalRole?.permissions ?? []).some((rp) => rp.permission?.code === INGEST_PERMISSION);
    if (!ok) throw new ForbiddenException(`Tu rol no tiene el permiso "Atender conversaciones" (${INGEST_PERMISSION}). Pídelo en Roles → Matriz.`);
    return { id: u.id, ref: u.ref };
  }

  /** Agente por UUID, codigo o referencia. */
  async resolveAgent(ref: string) {
    const v = ref.trim();
    const a = await this.prisma.agent.findFirst({
      where: { OR: [...(UUID_RE.test(v) ? [{ id: v.toLowerCase() }] : []), { code: v.toLowerCase() }, { ref: v.toUpperCase() }] },
      select: { id: true, ref: true, code: true, name: true, archivedAt: true },
    });
    if (!a) throw new NotFoundException(`No existe el agente "${v}".`);
    return a;
  }

  async ingest(dto: IngestEventsDto, actorId?: string) {
    const actor = await this.requireActor(actorId);
    const agent = await this.resolveAgent(dto.agentId);
    if (AGENTES_CON_FUENTE_PROPIA.includes(agent.code)) {
      throw new BadRequestException(`${agent.name} tiene su propia fuente de conversaciones (su base de datos); no se ingesta por este endpoint.`);
    }
    if (agent.archivedAt) throw new BadRequestException(`El agente ${agent.ref} está archivado.`);

    const result = await this.prisma.$transaction((tx) => this.procesar(tx, agent.id, dto), { timeout: 30_000, maxWait: 10_000 });

    // Auditoria agregada por llamada: cuentas, nunca texto de mensajes ni identificadores.
    try {
      await this.audit.record({
        actorRef: actor.ref, eventType: 'AGENT_INGEST', agentId: agent.id, resourceRef: agent.ref,
        after: { received: dto.events.length, accepted: result.accepted, duplicates: result.duplicates, conversations: Object.keys(result.conversationIds).length, byType: result.byType },
      });
    } catch (e) {
      this.log.error(`No se pudo registrar la auditoría AGENT_INGEST: ${(e as Error).message}`);
    }
    return { accepted: result.accepted, duplicates: result.duplicates, conversationIds: result.conversationIds };
  }

  private async procesar(tx: Prisma.TransactionClient, agentId: string, dto: IngestEventsDto) {
    const states = new Map<string, ConvState>();
    const seen = new Set<string>();
    const byType = { conversation: 0, message: 0, trace: 0 };
    let accepted = 0;
    let duplicates = 0;

    /** Obtiene (o crea ACTIVE) la conversacion de la sesion. `at` = momento del evento que la origina. */
    const ensure = async (sessionId: string, at: Date): Promise<ConvState> => {
      const hit = states.get(sessionId);
      if (hit) return hit;
      const existing = await tx.agentConversation.findUnique({
        where: { agentId_externalSessionId: { agentId, externalSessionId: sessionId } },
        select: { id: true, startedAt: true, lastActivityAt: true },
      });
      let st: ConvState;
      if (existing) {
        st = { ...existing, auto: false, addMessages: 0, minAt: null, maxAt: null };
      } else {
        const c = await tx.agentConversation.upsert({
          where: { agentId_externalSessionId: { agentId, externalSessionId: sessionId } },
          create: { agentId, externalSessionId: sessionId, status: 'ACTIVE', startedAt: at, lastActivityAt: at },
          update: {},
          select: { id: true, startedAt: true, lastActivityAt: true },
        });
        st = { ...c, auto: true, addMessages: 0, minAt: null, maxAt: null };
      }
      states.set(sessionId, st);
      return st;
    };
    const touch = (st: ConvState, at: Date) => {
      if (!st.minAt || at < st.minAt) st.minAt = at;
      if (!st.maxAt || at > st.maxAt) st.maxAt = at;
    };

    for (const ev of dto.events) {
      if (seen.has(`${ev.type}:${ev.eventId}`)) { duplicates++; continue; }
      seen.add(`${ev.type}:${ev.eventId}`);

      if (ev.type === 'conversation') {
        const e = ev as ConversationEventDto;
        const now = new Date();
        const st = await ensure(e.externalSessionId, e.startedAt ? new Date(e.startedAt) : now);
        const data: Prisma.AgentConversationUpdateInput = {};
        if (e.user !== undefined) { const raw = clean(e.user); data.userRaw = raw; data.userRef = maskUser(raw); }
        if (e.channel !== undefined) data.channel = clean(e.channel);
        if (e.mode !== undefined) data.mode = clean(e.mode);
        if (e.status !== undefined) data.status = e.status;
        if (e.startedAt) data.startedAt = new Date(e.startedAt);
        if (e.closeReason !== undefined) data.closeReason = clean(e.closeReason);
        if (e.closedAt) data.closedAt = new Date(e.closedAt);
        else if (e.status === 'CLOSED') data.closedAt = e.lastActivityAt ? new Date(e.lastActivityAt) : now;
        else if (e.status === 'ACTIVE') { data.closedAt = null; data.closeReason = e.closeReason !== undefined ? clean(e.closeReason) : null; }
        // lastActivityAt solo avanza: un reintento atrasado no lo retrocede.
        if (e.lastActivityAt) { const la = new Date(e.lastActivityAt); if (la > st.lastActivityAt) { data.lastActivityAt = la; st.lastActivityAt = la; } }
        const row = await tx.agentConversation.update({ where: { id: st.id }, data, select: { startedAt: true, lastActivityAt: true } });
        st.startedAt = row.startedAt; st.lastActivityAt = row.lastActivityAt; st.auto = false;
        byType.conversation++; accepted++;
      } else if (ev.type === 'message') {
        const e = ev as MessageEventDto;
        const at = new Date(e.at);
        const st = await ensure(e.externalSessionId, at);
        // ON CONFLICT DO NOTHING: tambien es seguro frente a lotes concurrentes con el mismo eventId.
        const r = await tx.agentMessage.createMany({
          data: [{ conversationId: st.id, eventId: e.eventId, from: e.from, type: clean(e.messageType ?? 'text'), text: clean(e.text), at }],
          skipDuplicates: true,
        });
        if (r.count === 0) { duplicates++; continue; }
        st.addMessages++; touch(st, at); byType.message++; accepted++;
      } else {
        const e = ev as TraceEventDto;
        const at = new Date(e.at);
        const st = await ensure(e.externalSessionId, at);
        const input = limitJson(e.input);
        const output = limitJson(e.output);
        const r = await tx.agentTraceEvent.createMany({
          data: [{
            conversationId: st.id, eventId: e.eventId, kind: e.kind, tool: e.tool === undefined ? null : clean(e.tool),
            input: input.value as Prisma.InputJsonValue, output: output.value as Prisma.InputJsonValue,
            truncated: input.truncated || output.truncated,
            latencyMs: e.latencyMs ?? null, error: e.error === undefined ? null : clean(e.error),
            tokensIn: e.tokensIn ?? null, tokensOut: e.tokensOut ?? null,
            costUsd: e.costUsd === undefined ? null : new Prisma.Decimal(e.costUsd), at,
          }],
          skipDuplicates: true,
        });
        if (r.count === 0) { duplicates++; continue; }
        touch(st, at); byType.trace++; accepted++;
      }
    }

    // Una sola actualizacion por conversacion: contador de mensajes, ultima actividad (solo avanza) e inicio.
    for (const st of states.values()) {
      if (!st.maxAt && !st.addMessages) continue;
      const data: Prisma.AgentConversationUpdateInput = {};
      if (st.addMessages) data.messageCount = { increment: st.addMessages };
      if (st.maxAt && st.maxAt > st.lastActivityAt) data.lastActivityAt = st.maxAt;
      if (st.auto && st.minAt && st.minAt < st.startedAt) data.startedAt = st.minAt;
      if (Object.keys(data).length) await tx.agentConversation.update({ where: { id: st.id }, data });
    }

    const conversationIds: Record<string, string> = {};
    for (const [sid, st] of states) conversationIds[sid] = st.id;
    return { accepted, duplicates, conversationIds, byType };
  }
}
