import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';

/**
 * SOLO LECTURA de catalogo publico. Pendiente (B02/B05): proteger con sesion del portal
 * y permiso agents.read antes de exponerlo fuera de local.
 */
@Controller('portal/agents')
export class AgentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const data = await this.prisma.agent.findMany({
      select: { id: true, ref: true, code: true, name: true, description: true, type: true, mode: true, status: true },
      orderBy: { name: 'asc' },
      take: 100,
    });
    return { data };
  }
}
