import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { RolesService } from './roles.service';
import { CreateRoleDto, SetRolePermissionsDto, UpdateRoleDto } from './dto/role.dto';

/** CRUD administrativo de roles. PENDIENTE (B02): proteger con permiso roles.manage / roles.delete. */
@Controller('admin/roles')
export class RolesController {
  constructor(private readonly service: RolesService) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateRoleDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Post(':id/duplicate')
  duplicate(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.duplicate(id, actorRef).then((data) => ({ data }));
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.update(id, dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/permissions')
  setPermissions(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetRolePermissionsDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.setPermissions(id, dto.permissionIds, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.remove(id, actorRef);
  }
}
