import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { DesarrolloAccess, DesarrolloGuard } from './desarrollo.guard';
import { DesarrolloService } from './desarrollo.service';
import { SaveFlowDto } from './dto/save-flow.dto';

/**
 * Estudio "Desarrollo" (solo pruebas). Todo exige sesión (guard global) y que el correo del usuario esté en
 * DESARROLLO_EMAILS (DesarrolloGuard). Excepción: /acceso, que responde allowed true/false sin 403.
 */
@Controller('admin/desarrollo')
export class DesarrolloController {
  constructor(private readonly service: DesarrolloService, private readonly access: DesarrolloAccess) {}

  @Get('acceso')
  async acceso(@Req() req: Request & { sessionUser?: { id: string } }) {
    return { data: { allowed: await this.access.permitido(req.sessionUser?.id) } };
  }

  @Get('flujos')
  @UseGuards(DesarrolloGuard)
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get('flujos/:agentId')
  @UseGuards(DesarrolloGuard)
  get(@Param('agentId', ParseUUIDPipe) agentId: string) {
    return this.service.get(agentId).then((data) => ({ data }));
  }

  @Put('flujos/:agentId')
  @UseGuards(DesarrolloGuard)
  save(@Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: SaveFlowDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.save(agentId, dto, actorRef).then((data) => ({ data }));
  }
}
