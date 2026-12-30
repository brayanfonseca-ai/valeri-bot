import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ConexionesService } from '../conexiones/conexiones.service';
import type { Request } from 'express';
import { AgentAdminAccess } from '../agents/agent-admin.access';
import { DesarrolloAccess, DesarrolloGuard } from './desarrollo.guard';
import { DesarrolloService } from './desarrollo.service';
import { AgentcoreService } from './agentcore.service';
import { ProbarAgentcoreDto } from './dto/agentcore.dto';
import { ImportTemplateDto, PublishFlowDto, SaveFlowDto, ValidateFlowDto } from './dto/save-flow.dto';
import { CreateTemplateDto, UpdateTemplateDto, UpsertSystemTemplateDto } from './dto/template.dto';

type Req_ = Request & { sessionUser?: { id: string } };

/** Límite de pruebas reales contra AgentCore por usuario (en memoria del proceso). */
const AGENTCORE_MAX = 20;
const AGENTCORE_VENTANA_MS = 60_000;

/**
 * Estudio "Desarrollo". Todo exige sesión (guard global) y que el correo del usuario esté en
 * DESARROLLO_EMAILS (DesarrolloGuard). Excepción: /acceso, que responde allowed true/false sin 403.
 * Además:
 * - El autor de cada cambio sale de la SESIÓN (ref del usuario), nunca de la cabecera x-actor-ref.
 * - Aislamiento por empresa: si el agente tiene empresas administradoras, solo las de esa empresa
 *   (o el SUPERADMIN) lo ven y lo editan. READ para ver; FULL para guardar, aplicar plantilla y publicar.
 * - Plantillas del sistema: solo SUPERADMIN.
 */
@Controller('admin/desarrollo')
export class DesarrolloController {
  private readonly agentcoreUso = new Map<string, number[]>();

  constructor(
    private readonly service: DesarrolloService,
    private readonly access: DesarrolloAccess,
    private readonly agentcore: AgentcoreService,
    private readonly conexiones: ConexionesService,
    private readonly adminAccess: AgentAdminAccess,
  ) {}

  @Get('acceso')
  async acceso(@Req() req: Req_) {
    return { data: { allowed: await this.access.permitido(req.sessionUser?.id) } };
  }

  @Get('flujos')
  @UseGuards(DesarrolloGuard)
  async list(@Req() req: Req_) {
    const ocultos = await this.adminAccess.hiddenAgentIds(req.sessionUser?.id);
    const data = await this.service.list();
    return { data: data.filter((x) => !ocultos.has(x.agent.id)) };
  }

  @Get('flujos/:agentId')
  @UseGuards(DesarrolloGuard)
  async get(@Param('agentId', ParseUUIDPipe) agentId: string, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'READ');
    return this.service.get(agentId).then((data) => ({ data }));
  }

  @Put('flujos/:agentId')
  @UseGuards(DesarrolloGuard)
  async save(@Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: SaveFlowDto, @Req() req: Req_) {
    const a = await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'FULL');
    return this.service.save(agentId, dto, a.ref, a.id).then((data) => ({ data }));
  }

  @Post('flujos/:agentId/publicar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async publicar(@Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: PublishFlowDto, @Req() req: Req_) {
    const a = await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'FULL');
    return this.service.publicar(agentId, a.ref, a.id, dto?.nota).then((data) => ({ data }));
  }

  /** Validación en el servidor con las mismas reglas del editor (no guarda nada). */
  @Post('flujos/:agentId/validar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async validar(@Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: ValidateFlowDto, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'READ');
    return this.service.validar(agentId, dto.definicion).then((data) => ({ data }));
  }

  // ---- Historial de versiones (inmutable) ----
  @Get('flujos/:agentId/versiones')
  @UseGuards(DesarrolloGuard)
  async versiones(@Param('agentId', ParseUUIDPipe) agentId: string, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'READ');
    return this.service.versiones(agentId).then((data) => ({ data }));
  }

  @Get('flujos/:agentId/versiones/:numero')
  @UseGuards(DesarrolloGuard)
  async version(@Param('agentId', ParseUUIDPipe) agentId: string, @Param('numero', ParseIntPipe) numero: number, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'READ');
    return this.service.version(agentId, numero).then((data) => ({ data }));
  }

  @Post('flujos/:agentId/versiones/:numero/restaurar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async restaurar(@Param('agentId', ParseUUIDPipe) agentId: string, @Param('numero', ParseIntPipe) numero: number, @Req() req: Req_) {
    const a = await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'FULL');
    return this.service.restaurar(agentId, numero, a.ref, a.id).then((data) => ({ data }));
  }

  /** Conexiones ACTIVE visibles para el usuario (módulo Conexiones), sin secretos. Para la paleta del editor. */
  @Get('conexiones-disponibles')
  @UseGuards(DesarrolloGuard)
  conexionesDisponibles(@Req() req: Req_) {
    return this.conexiones.disponibles(req.sessionUser?.id ?? '').then((data) => ({ data }));
  }

  @Get('flujos/:agentId/habilidades')
  @UseGuards(DesarrolloGuard)
  async habilidades(@Param('agentId', ParseUUIDPipe) agentId: string, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'READ');
    return this.service.habilidades(agentId).then((data) => ({ data }));
  }

  @Post('flujos/:agentId/desde-plantilla/:plantillaId')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async desdePlantilla(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('plantillaId', ParseUUIDPipe) plantillaId: string,
    @Req() req: Req_,
  ) {
    const a = await this.adminAccess.requireAgentScope(req.sessionUser?.id, agentId, 'FULL');
    return this.service.desdePlantilla(agentId, plantillaId, a.ref, a.id).then((data) => ({ data }));
  }

  /** Prueba real contra un harness de AgentCore (solo ARN de AGENTCORE_ARN_PERMITIDOS). No guarda el texto. */
  @Post('agentcore/probar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async probarAgentcore(@Body() dto: ProbarAgentcoreDto, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    this.limitarAgentcore(a.id);
    const usuario = a.id;
    // Credencial AWS fijada en el nodo (conexión AWS): reemplaza la de la conexión AgentCore o la del servidor.
    const aws = dto.awsConexionId ? await this.conexiones.paraCredencialAws(dto.awsConexionId, a.id) : undefined;
    if (dto.conexionId) {
      // ARN y qualifier salen de la conexión (acceso y estado validados); se ignora lo que mande el cliente.
      const c = await this.conexiones.paraProbarAgentcore(dto.conexionId, a.id);
      const opciones = aws ? { ...c.opciones, credentials: aws.credentials, region: c.opciones.region ?? aws.region } : c.opciones;
      return { data: await this.agentcore.probar({ ...dto, arn: c.arn, qualifier: c.qualifier }, usuario, a.ref, opciones) };
    }
    if (!dto.arn) throw new BadRequestException('Indica el ARN del harness o una conexión AgentCore (conexionId).');
    // Sin conexión AgentCore la región sale del ARN; la conexión AWS solo aporta las claves (no relaja AGENTCORE_ARN_PERMITIDOS).
    const opciones = aws ? { credentials: aws.credentials, region: dto.arn.split(':')[3] || aws.region } : undefined;
    return this.agentcore.probar({ ...dto, arn: dto.arn }, usuario, a.ref, opciones).then((data) => ({ data }));
  }

  @Get('plantillas')
  @UseGuards(DesarrolloGuard)
  async plantillas(@Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.listarPlantillas(a.ref, a.superadmin).then((data) => ({ data }));
  }

  // Ruta fija antes de ':id'. Solo SUPERADMIN publica plantillas del sistema.
  @Put('plantillas/sistema')
  @UseGuards(DesarrolloGuard)
  async plantillaSistema(@Body() dto: UpsertSystemTemplateDto, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    if (!a.superadmin) throw new HttpException('Solo el Superadministrador gestiona las plantillas del sistema.', HttpStatus.FORBIDDEN);
    return this.service.upsertPlantillaSistema(dto, a.ref).then((data) => ({ data }));
  }

  @Post('plantillas/importar')
  @UseGuards(DesarrolloGuard)
  async importarPlantilla(@Body() dto: ImportTemplateDto, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.importarPlantilla(dto, a.ref).then((data) => ({ data }));
  }

  @Get('plantillas/:id')
  @UseGuards(DesarrolloGuard)
  async plantilla(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.obtenerPlantilla(id, a.ref, a.superadmin).then((data) => ({ data }));
  }

  /** Cambia datos y/o contenido de la plantilla: crea una versión nueva. Propias: quien las creó; sistema: Superadministrador. */
  @Patch('plantillas/:id')
  @UseGuards(DesarrolloGuard)
  async actualizarPlantilla(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTemplateDto, @Req() req: Req_) {
    // Copiar el flujo de un agente exige poder verlo (aislamiento por empresa).
    if (dto.agentId) await this.adminAccess.requireAgentScope(req.sessionUser?.id, dto.agentId, 'READ');
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.actualizarPlantilla(id, dto, a.ref, a.superadmin).then((data) => ({ data }));
  }

  @Get('plantillas/:id/versiones')
  @UseGuards(DesarrolloGuard)
  versionesPlantilla(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.versionesPlantilla(id).then((data) => ({ data }));
  }

  @Get('plantillas/:id/versiones/:numero')
  @UseGuards(DesarrolloGuard)
  versionPlantilla(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number) {
    return this.service.versionPlantilla(id, numero).then((data) => ({ data }));
  }

  @Post('plantillas/:id/versiones/:numero/restaurar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  async restaurarPlantilla(@Param('id', ParseUUIDPipe) id: string, @Param('numero', ParseIntPipe) numero: number, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.restaurarPlantilla(id, numero, a.ref, a.superadmin).then((data) => ({ data }));
  }

  @Get('plantillas/:id/exportar')
  @UseGuards(DesarrolloGuard)
  exportarPlantilla(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.exportarPlantilla(id).then((data) => ({ data }));
  }

  @Post('plantillas/:id/duplicar')
  @UseGuards(DesarrolloGuard)
  async duplicarPlantilla(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.duplicarPlantilla(id, a.ref).then((data) => ({ data }));
  }

  @Post('plantillas')
  @UseGuards(DesarrolloGuard)
  async crearPlantilla(@Body() dto: CreateTemplateDto, @Req() req: Req_) {
    await this.adminAccess.requireAgentScope(req.sessionUser?.id, dto.agentId, 'READ');
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.crearPlantilla(dto, a.ref).then((data) => ({ data }));
  }

  @Delete('plantillas/:id')
  @UseGuards(DesarrolloGuard)
  async eliminarPlantilla(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_) {
    const a = await this.adminAccess.actor(req.sessionUser?.id);
    return this.service.eliminarPlantilla(id, a.ref);
  }

  private limitarAgentcore(userId: string) {
    const ahora = Date.now();
    const usos = (this.agentcoreUso.get(userId) ?? []).filter((t) => ahora - t < AGENTCORE_VENTANA_MS);
    if (usos.length >= AGENTCORE_MAX) {
      throw new HttpException(`Demasiadas pruebas reales de AgentCore: máximo ${AGENTCORE_MAX} por minuto.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    usos.push(ahora);
    this.agentcoreUso.set(userId, usos);
  }
}
