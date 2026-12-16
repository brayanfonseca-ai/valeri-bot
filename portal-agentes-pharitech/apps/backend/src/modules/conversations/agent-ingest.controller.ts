import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AgentIngestService } from './agent-ingest.service';
import { IngestEventsDto, TraceQueryDto } from './agent-ingest.dto';
import { AgentStoreSource } from './agent-store.source';

/**
 * Ingesta de conversaciones de agentes SIN fuente propia (AgentCore). NO es @Public: usa el guard JWT global,
 * el mismo token de login del portal (`Authorization: Bearer`, dura 8 h). Permiso: SUPERADMIN o conversations.operate.
 */
@Controller('runtime/conversations')
export class RuntimeConversationsController {
  constructor(private readonly ingest: AgentIngestService) {}

  @Post('events')
  @HttpCode(200)
  async events(@Body() dto: IngestEventsDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.ingest.ingest(dto, actorId) };
  }
}

/** Traza de una conversacion de agente ingestada. Mismo acceso que /admin/conversations/*: JWT del guard global. */
@Controller('admin/agent-conversations')
export class AgentConversationsController {
  constructor(private readonly store: AgentStoreSource) {}

  @Get(':id/trace')
  async trace(@Param('id', ParseUUIDPipe) id: string, @Query() q: TraceQueryDto) {
    return this.store.trace(id, q.limit ?? 100, q.offset ?? 0);
  }
}
