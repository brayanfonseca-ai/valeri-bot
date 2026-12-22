import { BadRequestException, Body, Controller, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ValeriSource } from '../valeri/valeri-source';
import { PaulaSource } from '../paula/paula-source';
import { AGENTES_CON_FUENTE_PROPIA, AgentStoreSource } from './agent-store.source';

/**
 * Conversaciones TRANSVERSALES (todos los agentes). SOLO LECTURA.
 *
 * - `agentId` es OBLIGATORIO: id del agente (UUID, codigo `valeri` o referencia `AGT-0004`) => todas
 *   las conversaciones de ese agente, sea Valeri, Paula o un agente nuevo de ingesta.
 *
 * Cada agente aporta sus conversaciones desde su propia fuente; si no tiene, sale en `sources` como `SIN_FUENTE`.
 */
export class ConsultarConversacionesDto {
  @IsString({ message: 'agentId es obligatorio' }) @IsNotEmpty({ message: 'agentId es obligatorio' }) @MaxLength(80)
  agentId!: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;
}

export class ConsultarMensajesDto {
  @IsString({ message: 'agentId es obligatorio' }) @IsNotEmpty({ message: 'agentId es obligatorio' }) @MaxLength(80)
  agentId!: string;

  /** UUID en Valeri; en Paula es texto (SES#...). Se valida por agente en messages(). */
  @IsString() @IsNotEmpty() @MaxLength(120)
  conversationId!: string;

  /** Solo agentes de AgentStore (p. ej. AGT-0004): intercala la traza como from:'trace'. Por defecto false. */
  @IsOptional() @IsBoolean()
  includeTrace?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AgentRow = { id: string; ref: string; code: string; name: string; type: string };
type Fuente = {
  conversations: (limit: number) => Promise<Record<string, unknown>[]>;
  messages: (id: string, includeTrace?: boolean) => Promise<unknown[]>;
};

@Controller('admin/conversations')
export class ConversationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valeri: ValeriSource,
    private readonly paula: PaulaSource,
    private readonly store: AgentStoreSource,
  ) {}

  /** Fuente de datos por codigo de agente. Agregar aqui cada agente nuevo que tenga conversaciones. */
  private async fuente(a: AgentRow): Promise<Fuente | null> {
    const code = a.code;
    if (code === 'valeri' && this.valeri.configured()) {
      return { conversations: (n) => this.valeri.conversations(n), messages: (id) => this.valeri.messages(id) };
    }
    if (code === 'paula' && this.paula.configured()) {
      return { conversations: (n) => this.paula.conversations('all', n), messages: async (id) => (await this.paula.messages(id)).items };
    }
    // Agentes sin base propia (p. ej. AGT-0004 en AgentCore): tablas agent_* alimentadas por la ingesta.
    // Es fuente OK si el agente es AI_AGENT o si ya tiene conversaciones guardadas.
    if (!AGENTES_CON_FUENTE_PROPIA.includes(code) && (a.type === 'AI_AGENT' || (await this.store.hasData(a.id)))) {
      return { conversations: (n) => this.store.conversations(a.id, n), messages: (id, trace) => this.store.messages(a.id, id, trace) };
    }
    return null;
  }

  /** Busca el agente por UUID, codigo o referencia (sin distinguir mayusculas). 404 si no existe. */
  private async agente(ref: string): Promise<AgentRow> {
    const v = ref.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
    const a = await this.prisma.agent.findFirst({
      where: { OR: [...(isUuid ? [{ id: v }] : []), { code: v.toLowerCase() }, { ref: v.toUpperCase() }] },
      select: { id: true, ref: true, code: true, name: true, type: true },
    });
    if (!a) throw new NotFoundException(`No existe el agente "${v}".`);
    return a;
  }

  @Post('search')
  @HttpCode(200)
  async search(@Body() dto: ConsultarConversacionesDto) {
    const limit = dto.limit ?? 200;
    // `@IsNotEmpty` deja pasar "   "; un agentId de solo espacios tambien es 400.
    if (!dto.agentId.trim()) throw new BadRequestException(['agentId es obligatorio']);
    const agentes: AgentRow[] = [await this.agente(dto.agentId)];

    const data: Record<string, unknown>[] = [];
    const sources: { agentId: string; code: string; name: string; status: 'OK' | 'SIN_FUENTE' | 'ERROR'; count: number; error?: string }[] = [];

    for (const a of agentes) {
      const f = await this.fuente(a);
      const base = { agentId: a.id, code: a.code, name: a.name };
      if (!f) { sources.push({ ...base, status: 'SIN_FUENTE', count: 0 }); continue; }
      try {
        const convs = await f.conversations(limit);
        for (const c of convs) data.push({ ...c, agent: { id: a.id, ref: a.ref, code: a.code, name: a.name } });
        sources.push({ ...base, status: 'OK', count: convs.length });
      } catch (err) {
        sources.push({ ...base, status: 'ERROR', count: 0, error: (err as Error).message });
      }
    }

    // Todas juntas, de la mas reciente a la mas antigua.
    data.sort((x, y) => new Date(String(y.lastActivityAt)).getTime() - new Date(String(x.lastActivityAt)).getTime());
    return { data: data.slice(0, limit), sources, fetchedAt: new Date().toISOString() };
  }

  @Post('messages')
  @HttpCode(200)
  async messages(@Body() dto: ConsultarMensajesDto) {
    const a = await this.agente(dto.agentId);
    if (a.code !== 'paula' && !UUID_RE.test(dto.conversationId)) throw new BadRequestException(['conversationId must be a UUID']);
    const f = await this.fuente(a);
    if (!f) throw new NotFoundException(`El agente ${a.name} todavía no tiene una fuente de conversaciones conectada.`);
    return { data: await f.messages(dto.conversationId, dto.includeTrace === true), agent: { id: a.id, ref: a.ref, code: a.code, name: a.name } };
  }
}
