import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Catalogo de permisos, fijo del seed. No tiene CRUD: se crean solo por migracion/seed. */
@Controller('admin/permissions')
export class PermissionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const data = await this.prisma.permission.findMany({ orderBy: { ref: 'asc' } });
    return { data };
  }
}
