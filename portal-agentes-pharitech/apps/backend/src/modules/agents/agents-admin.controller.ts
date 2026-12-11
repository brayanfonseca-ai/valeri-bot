import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AgentsService } from './agents.service';
import { CreateAgentDto, ToggleAgentCompanyDto, UpdateAgentDto } from './dto/create-agent.dto';

/**
 * CRUD administrativo de agentes. PENDIENTE (B02): proteger con sesion del portal y
 * permisos agents.create / agents.update / agents.delete; el header X-Actor-Ref hoy
 * solo alimenta la auditoria local, nunca es un mecanismo de autorizacion real.
 */
@Controller('admin/agents')
export class AgentsAdminController {
  constructor(private readonly service: AgentsService) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateAgentDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAgentDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.update(id, dto, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.remove(id, actorRef);
  }

  @Patch(':id/companies/:companyId')
  toggleCompany(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: ToggleAgentCompanyDto,
    @Headers('x-actor-ref') actorRef = 'desconocido',
  ) {
    return this.service.toggleCompany(id, companyId, dto.enabled, actorRef).then((data) => ({ data }));
  }
}
