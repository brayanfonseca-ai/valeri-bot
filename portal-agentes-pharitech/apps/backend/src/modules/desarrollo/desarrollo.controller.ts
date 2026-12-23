import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ConexionesService } from '../conexiones/conexiones.service';
import type { Request } from 'express';
import { DesarrolloAccess, DesarrolloGuard } from './desarrollo.guard';
import { DesarrolloService } from './desarrollo.service';
import { AgentcoreService } from './agentcore.service';
import { ProbarAgentcoreDto } from './dto/agentcore.dto';
import { SaveFlowDto } from './dto/save-flow.dto';
import { CreateTemplateDto, UpsertSystemTemplateDto } from './dto/template.dto';

/**
 * Estudio "Desarrollo" (solo pruebas). Todo exige sesión (guard global) y que el correo del usuario esté en
 * DESARROLLO_EMAILS (DesarrolloGuard). Excepción: /acceso, que responde allowed true/false sin 403.
 */
@Controller('admin/desarrollo')
export class DesarrolloController {
  constructor(
    private readonly service: DesarrolloService,
    private readonly access: DesarrolloAccess,
    private readonly agentcore: AgentcoreService,
    private readonly conexiones: ConexionesService,
  ) {}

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
  save(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() dto: SaveFlowDto,
    @Req() req: Request & { sessionUser?: { id: string } },
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    return this.service.save(agentId, dto, actorRef, req.sessionUser?.id ?? '').then((data) => ({ data }));
  }

  @Post('flujos/:agentId/publicar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  publicar(@Param('agentId', ParseUUIDPipe) agentId: string, @Req() req: Request & { sessionUser?: { id: string } }, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.publicar(agentId, actorRef, req.sessionUser?.id ?? '').then((data) => ({ data }));
  }

  /** Conexiones ACTIVE visibles para el usuario (módulo Conexiones), sin secretos. Para la paleta del editor. */
  @Get('conexiones-disponibles')
  @UseGuards(DesarrolloGuard)
  conexionesDisponibles(@Req() req: Request & { sessionUser?: { id: string } }) {
    return this.conexiones.disponibles(req.sessionUser?.id ?? '').then((data) => ({ data }));
  }

  @Get('flujos/:agentId/habilidades')
  @UseGuards(DesarrolloGuard)
  habilidades(@Param('agentId', ParseUUIDPipe) agentId: string) {
    return this.service.habilidades(agentId).then((data) => ({ data }));
  }

  @Post('flujos/:agentId/desde-plantilla/:plantillaId')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  desdePlantilla(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('plantillaId', ParseUUIDPipe) plantillaId: string,
    @Req() req: Request & { sessionUser?: { id: string } },
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    return this.service.desdePlantilla(agentId, plantillaId, actorRef, req.sessionUser?.id ?? '').then((data) => ({ data }));
  }

  /** Prueba real contra un harness de AgentCore (solo ARN de AGENTCORE_ARN_PERMITIDOS). No guarda el texto. */
  @Post('agentcore/probar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async probarAgentcore(
    @Body() dto: ProbarAgentcoreDto,
    @Req() req: Request & { sessionUser?: { id: string } },
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    const usuario = req.sessionUser?.id ?? actorRef;
    // Credencial AWS fijada en el nodo (conexión AWS): reemplaza la de la conexión AgentCore o la del servidor.
    const aws = dto.awsConexionId ? await this.conexiones.paraCredencialAws(dto.awsConexionId, req.sessionUser?.id ?? '') : undefined;
    if (dto.conexionId) {
      // ARN y qualifier salen de la conexión (acceso y estado validados); se ignora lo que mande el cliente.
      const c = await this.conexiones.paraProbarAgentcore(dto.conexionId, req.sessionUser?.id ?? '');
      const opciones = aws ? { ...c.opciones, credentials: aws.credentials, region: c.opciones.region ?? aws.region } : c.opciones;
      return { data: await this.agentcore.probar({ ...dto, arn: c.arn, qualifier: c.qualifier }, usuario, actorRef, opciones) };
    }
    if (!dto.arn) throw new BadRequestException('Indica el ARN del harness o una conexión AgentCore (conexionId).');
    // Sin conexión AgentCore la región sale del ARN; la conexión AWS solo aporta las claves (no relaja AGENTCORE_ARN_PERMITIDOS).
    const opciones = aws ? { credentials: aws.credentials, region: dto.arn.split(':')[3] || aws.region } : undefined;
    return this.agentcore.probar({ ...dto, arn: dto.arn }, usuario, actorRef, opciones).then((data) => ({ data }));
  }

  @Get('plantillas')
  @UseGuards(DesarrolloGuard)
  plantillas(@Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.listarPlantillas(actorRef).then((data) => ({ data }));
  }

  // Ruta fija antes de ':id'.
  @Put('plantillas/sistema')
  @UseGuards(DesarrolloGuard)
  plantillaSistema(@Body() dto: UpsertSystemTemplateDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.upsertPlantillaSistema(dto, actorRef).then((data) => ({ data }));
  }

  @Get('plantillas/:id')
  @UseGuards(DesarrolloGuard)
  plantilla(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtenerPlantilla(id).then((data) => ({ data }));
  }

  @Post('plantillas')
  @UseGuards(DesarrolloGuard)
  crearPlantilla(@Body() dto: CreateTemplateDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.crearPlantilla(dto, actorRef).then((data) => ({ data }));
  }

  @Delete('plantillas/:id')
  @UseGuards(DesarrolloGuard)
  eliminarPlantilla(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.eliminarPlantilla(id, actorRef);
  }
}
