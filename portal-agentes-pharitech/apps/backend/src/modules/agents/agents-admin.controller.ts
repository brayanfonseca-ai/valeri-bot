import { Body, Controller, Delete, ForbiddenException, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { AgentAdminAccess } from './agent-admin.access';
import { CreateAgentDto, SetAdminCompanyDto, ToggleAgentCompanyDto, UpdateAgentDto } from './dto/create-agent.dto';

/**
 * CRUD administrativo de agentes. El guard global exige JWT y pone x-actor-id/x-actor-ref del token;
 * aquí se validan además el permiso del rol y el alcance administrativo de la empresa (AgentAdminAccess).
 * La lectura sigue abierta a cualquier sesión (el catálogo la necesita para mostrar el acceso).
 */
@Controller('admin/agents')
export class AgentsAdminController {
  constructor(private readonly service: AgentsService, private readonly access: AgentAdminAccess) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  async create(@Body() dto: CreateAgentDto, @Headers('x-actor-id') actorId?: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    const a = await this.access.actor(actorId);
    if (!a.can('agents.create')) throw new ForbiddenException('No tienes el permiso «agents.create».');
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  /** Cambiar estado exige agents.suspend y alcance OPERATE; editar información exige agents.update y alcance FULL. */
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAgentDto, @Headers('x-actor-id') actorId?: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    const { status, ...rest } = dto;
    if (status !== undefined) await this.access.requireAgent(actorId, id, 'agents.suspend', 'OPERATE');
    if (Object.values(rest).some((v) => v !== undefined)) await this.access.requireAgent(actorId, id, 'agents.update', 'FULL');
    if (dto.ownerCompanyId !== undefined) await this.access.requireSuperadmin(actorId);
    return this.service.update(id, dto, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    await this.access.requireAgent(actorId, id, 'agents.delete', 'FULL');
    return this.service.remove(id, actorRef);
  }

  /** Consumo: habilitar o retirar el agente para una empresa (agent_companies). */
  @Patch(':id/companies/:companyId')
  async toggleCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: ToggleAgentCompanyDto,
    @Headers('x-actor-id') actorId?: string,
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    // Mismos permisos que ya usan Empresas (companies.manage) y la ficha del agente (agents.update).
    await this.access.requireAgent(actorId, id, ['agents.update', 'companies.manage'], 'FULL');
    return this.service.toggleCompany(id, companyId, dto.enabled, actorRef).then((data) => ({ data }));
  }

  // ---------------- Administración (independiente del consumo). Solo el SUPERADMIN la modifica.

  @Get(':id/admin-companies')
  adminCompanies(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminCompanies(id).then((data) => ({ data }));
  }

  @Put(':id/admin-companies/:companyId')
  async setAdminCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: SetAdminCompanyDto,
    @Headers('x-actor-id') actorId?: string,
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    await this.access.requireSuperadmin(actorId);
    return this.service.setAdminCompany(id, companyId, dto.scope, actorRef).then((data) => ({ data }));
  }

  @Delete(':id/admin-companies/:companyId')
  async removeAdminCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Headers('x-actor-id') actorId?: string,
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    await this.access.requireSuperadmin(actorId);
    return this.service.removeAdminCompany(id, companyId, actorRef).then((data) => ({ data }));
  }
}
