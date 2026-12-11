import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { CreateCompanyDto, UpdateCompanyDto } from './dto/create-company.dto';

/**
 * CRUD de empresas. PENDIENTE (B02): proteger con sesion del portal y permiso
 * companies.manage / companies.delete; hoy el actor se toma del header X-Actor-Ref
 * solo para auditoria local, NUNCA como mecanismo de autorizacion real.
 */
@Controller('admin/companies')
export class CompaniesController {
  constructor(private readonly service: CompaniesService) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateCompanyDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCompanyDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.update(id, dto, actorRef).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.remove(id, actorRef);
  }
}
