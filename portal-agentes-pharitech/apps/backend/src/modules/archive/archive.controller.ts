import {
  BadRequestException, Controller, ForbiddenException, Get, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Habilitacion por empresa retirada al archivar/restaurar un agente (QA H-025). */
export interface HabilitacionRetirada {
  companyId: string; companyRef: string; companyCode: string; companyName: string; estado: string;
  habilidades: { ref: string; code: string; enabled: boolean }[];
}

/**
 * ARCHIVO (borrado lógico) de agentes y habilidades. Nada se elimina: se marca `archivedAt`,
 * queda inactivo y desaparece de los listados. Ver y restaurar el archivo es solo del SUPERADMIN.
 *
 * Al archivar, el estado pasa a INACTIVE (los bots dejan de ofrecerlo) y se retiran sus habilitaciones
 * por empresa. Al restaurar vuelve como SUSPENDED y sin empresas: alguien tiene que reactivarlo y
 * habilitarlo a propósito, nunca queda en línea ni con accesos heredados por accidente (QA H-025).
 *
 * PENDIENTE (B02): el actor llega por X-Actor-Id / X-Actor-Ref (sin sesión real todavía).
 */
@Injectable()
export class ArchiveService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async assertSuperadmin(actorId?: string) {
    if (!actorId) throw new ForbiddenException('Solo el Superadministrador puede ver o restaurar el archivo.');
    const u = await this.prisma.user.findUnique({ where: { id: actorId }, include: { portalRole: true } }).catch(() => null);
    if (u?.portalRole?.code !== 'SUPERADMIN') throw new ForbiddenException('Solo el Superadministrador puede ver o restaurar el archivo.');
  }

  async list() {
    const [agents, skills] = await Promise.all([
      this.prisma.agent.findMany({
        where: { archivedAt: { not: null } },
        orderBy: { archivedAt: 'desc' },
        include: { _count: { select: { skills: true } } },
      }),
      this.prisma.skill.findMany({
        where: { archivedAt: { not: null } },
        orderBy: { archivedAt: 'desc' },
        include: { agent: { select: { id: true, ref: true, code: true, name: true, archivedAt: true } } },
      }),
    ]);
    return { agents, skills };
  }

  async archiveAgent(id: string, actorRef: string) {
    const a = await this.prisma.agent.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Agente no encontrado.');
    if (a.archivedAt) throw new BadRequestException(`${a.name} ya está archivado.`);
    return this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.update({ where: { id }, data: { archivedAt: new Date(), archivedBy: actorRef.slice(0, 16), status: 'INACTIVE' } });
      // H-025: al archivar se retiran sus habilitaciones por empresa (mismo efecto que «Retirar de la
      // empresa»). El detalle queda en la auditoria para poder rehacerlas a mano si hace falta.
      const habilitacionesRetiradas = await this.retirarHabilitaciones(tx, id);
      await this.audit.record({
        actorRef, eventType: 'ARCHIVE_AGENT', agentId: id, resourceRef: a.ref,
        before: { status: a.status, habilitaciones: habilitacionesRetiradas },
        after: { status: 'INACTIVE', archived: true, habilitaciones: [] },
      }, tx);
      return { ...agent, habilitacionesRetiradas };
    });
  }

  /**
   * H-025 (seguridad): restaurar NUNCA reactiva habilitaciones por empresa. El agente vuelve SUSPENDIDO y
   * sin empresas; si quedara alguna (agentes archivados antes de esta regla) se retira aqui y se informa
   * en la respuesta y en la auditoria.
   */
  async restoreAgent(id: string, actorRef: string) {
    const a = await this.prisma.agent.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Agente no encontrado.');
    if (!a.archivedAt) throw new BadRequestException(`${a.name} no está archivado.`);
    return this.prisma.$transaction(async (tx) => {
      const habilitacionesRetiradas = await this.retirarHabilitaciones(tx, id);
      const agent = await tx.agent.update({ where: { id }, data: { archivedAt: null, archivedBy: null, status: 'SUSPENDED' } });
      await this.audit.record({
        actorRef, eventType: 'RESTORE_AGENT', agentId: id, resourceRef: a.ref,
        before: { habilitaciones: habilitacionesRetiradas },
        after: { status: 'SUSPENDED', archived: false, habilitaciones: [] },
      }, tx);
      return { ...agent, habilitacionesRetiradas };
    });
  }

  /** Borra agent_companies y company_agent_skills del agente y devuelve lo que habia (para auditoria). */
  private async retirarHabilitaciones(tx: Prisma.TransactionClient, agentId: string) {
    const rows = await tx.agentCompany.findMany({
      where: { agentId },
      include: { company: { select: { id: true, ref: true, code: true, name: true } }, skills: { include: { skill: { select: { ref: true, code: true } } } } },
    });
    if (!rows.length) return [] as HabilitacionRetirada[];
    await tx.companyAgentSkill.deleteMany({ where: { agentId } });
    await tx.agentCompany.deleteMany({ where: { agentId } });
    return rows.map((r): HabilitacionRetirada => ({
      companyId: r.company.id, companyRef: r.company.ref, companyCode: r.company.code, companyName: r.company.name,
      estado: r.status,
      habilidades: r.skills.map((s) => ({ ref: s.skill.ref, code: s.skill.code, enabled: s.enabled })),
    }));
  }

  async archiveSkill(id: string, actorRef: string) {
    const s = await this.prisma.skill.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Habilidad no encontrada.');
    if (s.archivedAt) throw new BadRequestException(`${s.name} ya está archivada.`);
    return this.prisma.$transaction(async (tx) => {
      const skill = await tx.skill.update({ where: { id }, data: { archivedAt: new Date(), archivedBy: actorRef.slice(0, 16), status: 'INACTIVE' } });
      await this.audit.record({ actorRef, eventType: 'ARCHIVE_SKILL', agentId: s.agentId, resourceRef: s.ref, before: { status: s.status }, after: { status: 'INACTIVE', archived: true } }, tx);
      return skill;
    });
  }

  async restoreSkill(id: string, actorRef: string) {
    const s = await this.prisma.skill.findUnique({ where: { id }, include: { agent: true } });
    if (!s) throw new NotFoundException('Habilidad no encontrada.');
    if (!s.archivedAt) throw new BadRequestException(`${s.name} no está archivada.`);
    if (s.agent.archivedAt) throw new BadRequestException(`Su agente ${s.agent.name} está archivado. Restaura primero el agente.`);
    return this.prisma.$transaction(async (tx) => {
      const skill = await tx.skill.update({ where: { id }, data: { archivedAt: null, archivedBy: null, status: 'SUSPENDED' } });
      await this.audit.record({ actorRef, eventType: 'RESTORE_SKILL', agentId: s.agentId, resourceRef: s.ref, after: { status: 'SUSPENDED', archived: false } }, tx);
      return skill;
    });
  }
}

@Controller('admin/archive')
export class ArchiveController {
  constructor(private readonly service: ArchiveService) {}

  /** Contenido del archivo, en dos partes: agentes y habilidades. Solo SUPERADMIN. */
  @Get()
  async list(@Headers('x-actor-id') actorId?: string) {
    await this.service.assertSuperadmin(actorId);
    return { data: await this.service.list() };
  }

  /** Archivar = el reemplazo de "eliminar" para agentes y habilidades. */
  @Post('agents/:id')
  @HttpCode(200)
  archiveAgent(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.archiveAgent(id, actorRef).then((data) => ({ data }));
  }

  @Post('agents/:id/restore')
  @HttpCode(200)
  async restoreAgent(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    await this.service.assertSuperadmin(actorId);
    return this.service.restoreAgent(id, actorRef).then((data) => ({ data }));
  }

  @Post('skills/:id')
  @HttpCode(200)
  archiveSkill(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.archiveSkill(id, actorRef).then((data) => ({ data }));
  }

  @Post('skills/:id/restore')
  @HttpCode(200)
  async restoreSkill(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    await this.service.assertSuperadmin(actorId);
    return this.service.restoreSkill(id, actorRef).then((data) => ({ data }));
  }
}
