import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { AssignDto, AuthStatusDto, ConversationsQueryDto, CreateDirectoryDto, DeleteMessageDto, DirectoryQueryDto, MessagesQueryDto, NoteDto, SendMessageDto, UpdateDirectoryDto } from './paula.dto';
import { PaulaSource } from './paula-source';
import { PaulaService } from './paula.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El id de sesion de Paula es texto (SES#...). Se acepta cualquier valor razonable. */
function sid(id: string) {
  if (!id || id.length > 120) throw new BadRequestException('Identificador de conversación inválido.');
  return id;
}

/**
 * Consola de Paula en el portal: lecturas (sin actor, como el resto de lecturas de administracion)
 * y escrituras que exigen X-Actor-Id de un usuario activo con permiso (o SUPERADMIN).
 * Las lecturas y escrituras van a la base de Paula (PaulaSource); la auditoria, a la del portal.
 */
@Controller('admin/paula')
export class PaulaController {
  constructor(
    private readonly source: PaulaSource,
    private readonly svc: PaulaService,
  ) {}

  // ───────────── lecturas ─────────────

  @Get('status')
  async status() {
    return { data: await this.source.status() };
  }

  @Get('conversations')
  async conversations(@Query() q: ConversationsQueryDto, @Headers('x-actor-id') actorId?: string) {
    const fetchedAt = new Date().toISOString();
    if (!this.source.configured()) return { data: [], fetchedAt, configured: false };
    const mirror = actorId && UUID.test(actorId.trim()) ? `jan-${actorId.trim()}` : null;
    const page = await this.source.conversationsPage(q.view ?? 'all', q.limit ?? 200, mirror, { status: q.status, mode: q.mode, q: q.q, offset: q.offset });
    return { data: page.rows, fetchedAt, configured: true, hasMore: page.hasMore, nextOffset: page.nextOffset };
  }

  /** Mensajes: los ultimos `limit` (1000 por defecto) o, con `before` (ISO), los anteriores a esa fecha. */
  @Get('conversations/:id/messages')
  async messages(@Param('id') id: string, @Query() q: MessagesQueryDto) {
    const r = await this.source.messages(sid(id), q.before, q.limit ?? 1000);
    return { data: r.items, hasMore: r.hasMore };
  }

  /** Linea de tiempo de auditoria de la conversacion (solo supervisor/admin: permiso conversations.assign). */
  @Get('conversations/:id/audit')
  async audit(@Param('id') id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.timeline(sid(id), actorId) };
  }

  /** Eliminacion logica de un mensaje del asesor (autor o supervisor/admin). Motivo opcional. */
  @Delete('conversations/:id/messages/:messageId')
  async deleteMessage(@Param('id') id: string, @Param('messageId') messageId: string, @Query() dto: DeleteMessageDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.deleteMessage(sid(id), sid(messageId), dto?.reason, actorId) };
  }

  @Get('directory')
  async directory(@Query() q: DirectoryQueryDto) {
    return { data: await this.source.directory(q.q, q.filter ?? 'all') };
  }

  // ───────────── escrituras: conversaciones ─────────────

  @Post('conversations/:id/take')
  @HttpCode(200)
  async take(@Param('id') id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.take(sid(id), actorId) };
  }

  @Post('conversations/:id/assign')
  @HttpCode(200)
  async assign(@Param('id') id: string, @Body() dto: AssignDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.assign(sid(id), dto.userId, actorId) };
  }

  @Post('conversations/:id/messages')
  @HttpCode(201)
  async send(@Param('id') id: string, @Body() dto: SendMessageDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.send(sid(id), dto.text, dto.clientMessageId, actorId) };
  }

  @Post('conversations/:id/notes')
  @HttpCode(201)
  async note(@Param('id') id: string, @Body() dto: NoteDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.note(sid(id), dto.text, actorId) };
  }

  @Post('conversations/:id/return')
  @HttpCode(200)
  async giveBack(@Param('id') id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.returnToBot(sid(id), actorId) };
  }

  @Post('conversations/:id/close')
  @HttpCode(200)
  async close(@Param('id') id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.close(sid(id), actorId) };
  }

  // ───────────── escrituras: directorio ─────────────

  @Post('directory')
  @HttpCode(201)
  async dirCreate(@Body() dto: CreateDirectoryDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.dirCreate(dto, actorId) };
  }

  @Patch('directory/:id')
  async dirUpdate(@Param('id') id: string, @Body() dto: UpdateDirectoryDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.dirUpdate(sid(id), dto, actorId) };
  }

  @Patch('directory/:id/auth-status')
  async dirAuth(@Param('id') id: string, @Body() dto: AuthStatusDto, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.dirAuthStatus(sid(id), dto.status, actorId) };
  }

  @Delete('directory/:id')
  async dirDelete(@Param('id') id: string, @Headers('x-actor-id') actorId?: string) {
    return { data: await this.svc.dirDelete(sid(id), actorId) };
  }
}
