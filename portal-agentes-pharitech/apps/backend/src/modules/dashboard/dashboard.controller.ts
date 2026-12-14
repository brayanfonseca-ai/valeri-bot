import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ValeriSource } from '../valeri/valeri-source';
import { PaulaSource } from '../paula/paula-source';

/**
 * Tablero de Inicio: uso de cada agente (SOLO LECTURA, cifras agregadas, últimos 30 días).
 * Cada agente aporta su uso desde su propia fuente; los que aún no tienen fuente salen como SIN_FUENTE.
 */
@Controller('admin/dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valeri: ValeriSource,
    private readonly paula: PaulaSource,
  ) {}

  @Get('usage')
  async usage() {
    const agents = await this.prisma.agent.findMany({ select: { id: true, ref: true, code: true, name: true }, orderBy: { name: 'asc' } });
    const data = [];
    for (const a of agents) {
      const base = { agentId: a.id, ref: a.ref, code: a.code, name: a.name };
      if (a.code === 'valeri' && this.valeri.configured()) {
        try { data.push({ ...base, status: 'OK' as const, usage: await this.valeri.usage(30) }); }
        catch (err) { data.push({ ...base, status: 'ERROR' as const, error: (err as Error).message }); }
      } else if (a.code === 'paula' && this.paula.configured()) {
        try { data.push({ ...base, status: 'OK' as const, usage: await this.paula.usage(30) }); }
        catch (err) { data.push({ ...base, status: 'ERROR' as const, error: (err as Error).message }); }
      } else {
        data.push({ ...base, status: 'SIN_FUENTE' as const });
      }
    }
    return { data, generatedAt: new Date().toISOString() };
  }
}
