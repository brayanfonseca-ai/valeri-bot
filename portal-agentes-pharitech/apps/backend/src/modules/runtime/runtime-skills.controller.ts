import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';

/**
 * Lo que consulta cada bot (Valeri, Paula…) para saber qué habilidades puede ofrecer AHORA.
 * Una habilidad está habilitada solo si: el agente está ACTIVE y no archivado, y la habilidad
 * está ACTIVE y no archivada. Cualquier otro estado (PENDING, SUSPENDED = mantenimiento,
 * INACTIVE, archivada) la deja deshabilitada y el bot no la muestra.
 *
 * Solo lectura y sin datos personales. PENDIENTE (B02): autenticar al bot con cuenta de servicio.
 */
@Controller('runtime/agents')
export class RuntimeSkillsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(':code/skills')
  async skills(@Param('code') code: string) {
    const agent = await this.prisma.agent.findUnique({
      where: { code: code.trim().toLowerCase() },
      include: { skills: { orderBy: { ref: 'asc' } } },
    });
    if (!agent) throw new NotFoundException(`No existe el agente "${code}".`);
    const agentEnabled = agent.status === 'ACTIVE' && !agent.archivedAt;
    return {
      data: {
        agent: { code: agent.code, name: agent.name, status: agent.status, archived: !!agent.archivedAt, enabled: agentEnabled },
        skills: agent.skills.map((s) => ({
          code: s.code,
          ref: s.ref,
          name: s.name,
          status: s.status,
          archived: !!s.archivedAt,
          enabled: agentEnabled && s.status === 'ACTIVE' && !s.archivedAt,
        })),
        fetchedAt: new Date().toISOString(),
      },
    };
  }
}
