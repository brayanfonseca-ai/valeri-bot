import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ValeriAssignDto, ValeriConversationsQueryDto, ValeriNoteDto, ValeriSendMessageDto } from './valeri.dto';
import { ValeriService } from './valeri.service';
import { ValeriSource } from './valeri-source';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Consola de Valeri en el portal. Lecturas sin actor (como el resto de lecturas de administracion) y escrituras que
 * exigen X-Actor-Id de un usuario activo con permiso (o SUPERADMIN). Las lecturas y escrituras van a la base
 * `valeri_bot` (ValeriSource / ValeriService); la auditoria del portal, a la base de JAN.
 * Para integraciones usar el endpoint transversal /admin/conversations (sirve para cualquier agente).
 */
@Controller('admin/valeri')
export class ValeriConversationsController {
  constructor(
    private readonly valeri: ValeriSource,
    private readonly svc: ValeriService,
  ) {}

  // ───────────── lecturas ─────────────

  /** Estado de la cola de salida hacia WhatsApp. */
  @Get('status')
  async status() {
    return { data: await this.valeri.status() };
  }

  /** Bandejas: view=all|mine|unassigned|closed|attention. `mine` usa la cabecera X-Actor-Id. */
  @Get('conversations')
  async list(@Query() q: ValeriConversationsQueryDto, @Headers('x-actor-id') actorId?: string) {
    const fetchedAt = new Date().toISOString();
    if (!this.valeri.configured()) return { data: [], fetchedAt, configured: false };
    const mirror = actorId && UUID.test(actorId.trim()) ? `jan-${actorId.trim()}` : null;
    const page = await this.valeri.conversationsPage(q.view ?? 'all', q.limit ?? 200, mirror, { status: q.status, mode: q.mode, agentKind: q.agentKind, q: q.q, offset: q.offset });
    return { data: page.rows, fetchedAt, configured: true, hasMore: page.hasMore, nextOffset: page.nextOffset };
  }

  /** Mensajes de una conversacion, en orden cronologico (incluye notas internas: from='note'). */
  @Get('conversations/:id/messages')
  async messages(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.valeri.consoleMessages(id) };
  }

  /** Linea de tiempo de auditoria (solo supervisor/admin: permiso conversations.assign). */
  @Get('conversations/:id/audit')
  async audit(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.timeline(id, actorId) };
  }

  // ───────────── escrituras ─────────────

  @Post('conversations/:id/take')
  @HttpCode(200)
  async take(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.take(id, actorId) };
  }

  @Post('conversations/:id/assign')
  @HttpCode(200)
  async assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ValeriAssignDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.assign(id, dto.userId, actorId) };
  }

  @Post('conversations/:id/messages')
  @HttpCode(201)
  async send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ValeriSendMessageDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.send(id, dto.text, dto.clientMessageId, actorId) };
  }

  @Post('conversations/:id/notes')
  @HttpCode(201)
  async note(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ValeriNoteDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.note(id, dto.text, actorId) };
  }

  @Post('conversations/:id/return')
  @HttpCode(200)
  async giveBack(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.returnToBot(id, actorId) };
  }

  @Post('conversations/:id/close')
  @HttpCode(200)
  async close(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.close(id, actorId) };
  }
}
