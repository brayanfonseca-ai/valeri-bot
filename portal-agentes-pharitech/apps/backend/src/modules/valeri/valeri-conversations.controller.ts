import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ValeriSource } from './valeri-source';

/**
 * Rutas internas de la consola de Valeri en el portal (SOLO LECTURA). La lectura real vive en
 * ValeriSource. Para integraciones usar el endpoint transversal /admin/conversations (documentado
 * en Swagger), que sirve para cualquier agente.
 */
@Controller('admin/valeri')
export class ValeriConversationsController {
  constructor(private readonly valeri: ValeriSource) {}

  /** Lista de conversaciones (sesiones) con el ultimo mensaje. */
  @Get('conversations')
  async list(@Query('limit') limit = '200') {
    return { data: await this.valeri.conversations(Number(limit)), fetchedAt: new Date().toISOString() };
  }

  /** Mensajes de una conversacion, en orden cronologico. */
  @Get('conversations/:id/messages')
  async messages(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.valeri.messages(id) };
  }
}
