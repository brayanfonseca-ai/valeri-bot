import { BadRequestException, Body, Controller, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ValeriSource } from '../valeri/valeri-source';
import { PaulaSource } from '../paula/paula-source';

/**
 * Conversaciones TRANSVERSALES (todos los agentes). SOLO LECTURA.
 *
 * - `agentId` con el id del agente (UUID, codigo `valeri` o referencia `AGT-0002`) => solo ese agente.
 * - `agentId` vacio ("") o ausente => todos los agentes registrados en el portal.
 *
 * Cada agente aporta sus conversaciones desde su propia fuente. Hoy solo Valeri tiene fuente real
 * (base `valeri_bot`); los demas aparecen en `sources` con estado `SIN_FUENTE` hasta conectarlos.
 */
export class ConsultarConversacionesDto {
  @IsOptional() @IsString() @MaxLength(80)
  agentId?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;
}

export class ConsultarMensajesDto {
  @IsString() @IsNotEmpty() @MaxLength(80)
  agentId!: string;

  /** UUID en Valeri; en Paula es texto (SES#...). Se valida por agente en messages(). */
  @IsString() @IsNotEmpty() @MaxLength(120)
  conversationId!: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AgentRow = { id: string; ref: string; code: string; name: string };
type Fuente = {
  conversations: (limit: number) => Promise<Record<string, unknown>[]>;
  messages: (id: string) => Promise<unknown[]>;
};

@Controller('admin/conversations')
export class ConversationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valeri: ValeriSource,
    private readonly paula: PaulaSource,
  ) {}

  /** Fuente de datos por codigo de agente. Agregar aqui cada agente nuevo que tenga conversaciones. */
  private fuente(code: string): Fuente | null {
    if (code === 'valeri' && this.valeri.configured()) {
      return { conversations: (n) => this.valeri.conversations(n), messages: (id) => this.valeri.messages(id) };
    }
    if (code === 'paula' && this.paula.configured()) {
      return { conversations: (n) => this.paula.conversations('all', n), messages: async (id) => (await this.paula.messages(id)).items };
    }
    return null;
  }

  /** Busca el agente por UUID, codigo o referencia (sin distinguir mayusculas). 404 si no existe. */
  private async agente(ref: string): Promise<AgentRow> {
    const v = ref.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
    const a = await this.prisma.agent.findFirst({
      where: { OR: [...(isUuid ? [{ id: v }] : []), { code: v.toLowerCase() }, { ref: v.toUpperCase() }] },
      select: { id: true, ref: true, code: true, name: true },
    });
    if (!a) throw new NotFoundException(`No existe el agente "${v}".`);
    return a;
  }

  @Post('search')
  @HttpCode(200)
  async search(@Body() dto: ConsultarConversacionesDto) {
    const limit = dto.limit ?? 200;
    const agentes: AgentRow[] = dto.agentId?.trim()
      ? [await this.agente(dto.agentId)]
      : await this.prisma.agent.findMany({ select: { id: true, ref: true, code: true, name: true }, orderBy: { name: 'asc' } });

    const data: Record<string, unknown>[] = [];
    const sources: { agentId: string; code: string; name: string; status: 'OK' | 'SIN_FUENTE' | 'ERROR'; count: number; error?: string }[] = [];

    for (const a of agentes) {
      const f = this.fuente(a.code);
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
    const f = this.fuente(a.code);
    if (!f) throw new NotFoundException(`El agente ${a.name} todavía no tiene una fuente de conversaciones conectada.`);
    return { data: await f.messages(dto.conversationId), agent: { id: a.id, ref: a.ref, code: a.code, name: a.name } };
  }
}
