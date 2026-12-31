import { Body, Controller, ForbiddenException, Get, Header, HttpCode, NotFoundException, Param, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/public.decorator';
import { firmaValida, verificarToken } from './canal-whatsapp.core';
import { CanalWhatsappService } from './canal-whatsapp.service';

/**
 * Webhook público de Meta para cualquier agente de Desarrollo: /api/v1/canal/whatsapp/:conexionRef/webhook.
 * Sin sesión de portal: la autenticidad la dan el token de verificación (GET) y la firma X-Hub-Signature-256 (POST).
 * No toca los webhooks de Valeri (/webhook) ni Paula (/paula/webhook).
 */
@Public()
@Controller('canal/whatsapp')
export class CanalWhatsappController {
  constructor(private readonly service: CanalWhatsappService) {}

  @Get(':conexionRef/webhook')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async verificar(
    @Param('conexionRef') ref: string,
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    const con = await this.service.conexion(ref);
    if (!con || !verificarToken(mode, token, con.verifyToken) || typeof challenge !== 'string') throw new ForbiddenException();
    return challenge;
  }

  @Post(':conexionRef/webhook')
  @HttpCode(200)
  async recibir(@Param('conexionRef') ref: string, @Body() body: unknown, @Req() req: Request & { rawBody?: Buffer }) {
    const con = await this.service.conexion(ref);
    if (!con) throw new NotFoundException();
    // Conexión de un bot propio (Valeri, Paula): el mensaje se le reenvía TAL CUAL (mismo cuerpo y firma de Meta),
    // para que ese bot conteste con su menú. El canal genérico no lo procesa.
    if (con.webhookPath && /^\/[A-Za-z0-9/_-]{2,120}$/.test(con.webhookPath) && !con.webhookPath.startsWith('/api/')) {
      await this.service.reenviarABot(con.webhookPath, req.rawBody, req.headers);
      return { ok: true };
    }
    if (con.appSecret && !firmaValida(req.rawBody, req.headers['x-hub-signature-256'], con.appSecret)) throw new UnauthorizedException();
    // 200 inmediato: el procesamiento (AgentCore puede tardar) sigue en segundo plano.
    setImmediate(() => void this.service.procesar(con, body));
    return { ok: true };
  }
}
