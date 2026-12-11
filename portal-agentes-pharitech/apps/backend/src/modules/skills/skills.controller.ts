import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { SkillsService } from './skills.service';
import { CreateSkillDto, ToggleSkillCompanyDto, UpdateSkillStatusDto } from './dto/skill.dto';

class SetGrantDto {
  @IsUUID('4')
  roleId!: string;

  @IsOptional() @IsIn(['SELF', 'TEAM', 'COMPANY'])
  dataScope?: 'SELF' | 'TEAM' | 'COMPANY';
}

/** CRUD administrativo de habilidades. PENDIENTE (B02): proteger con permiso skills.manage / skills.delete. */
@Controller('admin/skills')
export class SkillsController {
  constructor(private readonly service: SkillsService) {}

  @Get()
  list(@Query('agentId') agentId?: string) {
    return this.service.list(agentId).then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateSkillDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/status')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSkillStatusDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.setStatus(id, dto.status, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/company')
  toggleCompany(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ToggleSkillCompanyDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.toggleCompany(id, dto.companyId, dto.enabled, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/grant')
  setGrant(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetGrantDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.setGrant(id, dto.roleId, dto.dataScope ?? null, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.remove(id, actorRef);
  }
}
