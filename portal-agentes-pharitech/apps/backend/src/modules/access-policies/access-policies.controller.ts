import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AccessPoliciesService } from './access-policies.service';
import { CreateAccessPolicyDto } from './dto/access-policy.dto';

/** CRUD de políticas de acceso ALLOW/DENY + evaluación de acceso efectivo. PENDIENTE (B02): permiso policies.manage. */
@Controller('admin/access-policies')
export class AccessPoliciesController {
  constructor(private readonly service: AccessPoliciesService) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get('evaluate')
  evaluate(@Query('userId', ParseUUIDPipe) userId: string, @Query('agentId', ParseUUIDPipe) agentId: string) {
    return this.service.evaluate(userId, agentId).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateAccessPolicyDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/toggle')
  toggle(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.toggle(id, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.remove(id, actorRef);
  }
}
