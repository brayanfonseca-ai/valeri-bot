import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { CreateSkillDto } from './dto/skill.dto';

const WITH_LINKS = { companyAgentSkill: { include: { company: true } }, roleSkills: { include: { role: true } } } as const;

@Injectable()
export class SkillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
  ) {}

  list(agentId?: string) {
    // Lo archivado (la habilidad o su agente) solo aparece en /admin/archive.
    return this.prisma.skill.findMany({
      where: { archivedAt: null, agent: { archivedAt: null }, ...(agentId ? { agentId } : {}) },
      orderBy: { ref: 'asc' },
      include: WITH_LINKS,
    });
  }

  async get(id: string) {
    const s = await this.prisma.skill.findUnique({ where: { id }, include: WITH_LINKS });
    if (!s) throw new NotFoundException('Habilidad no encontrada.');
    return s;
  }

  /** Crea en PENDING (borrador), sin empresas ni roles: nunca se habilita automaticamente. */
  async create(dto: CreateSkillDto, actorRef: string, status: 'PENDING' | 'ACTIVE' = 'PENDING') {
    const agent = await this.prisma.agent.findUnique({ where: { id: dto.agentId } });
    if (!agent) throw new BadRequestException('Agente no encontrado.');
    const code = dto.code.trim().toLowerCase();
    if (await this.prisma.skill.findUnique({ where: { agentId_code: { agentId: dto.agentId, code } } })) {
      throw new ConflictException(`${agent.name} ya tiene una habilidad con código ${code}.`);
    }

    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('HAB', tx);
      const skill = await tx.skill.create({
        data: { ref, agentId: dto.agentId, code, name: dto.name.trim(), type: dto.type, riskLevel: dto.riskLevel, toolRef: dto.toolRef?.trim(), status },
      });
      await this.audit.record({ actorRef, eventType: 'CREATE_SKILL', agentId: agent.id, resourceRef: skill.ref, after: skill }, tx);
      return skill;
    });
  }

  /** Cambia nombre y/o referencia técnica (no el código ni el estado). */
  async updateBasics(id: string, patch: { name?: string; toolRef?: string }, actorRef: string) {
    const before = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const skill = await tx.skill.update({ where: { id }, data: { name: patch.name?.trim() || undefined, toolRef: patch.toolRef } });
      await this.audit.record({ actorRef, eventType: 'UPDATE_SKILL', agentId: skill.agentId, resourceRef: skill.ref, before: { name: before.name, toolRef: before.toolRef }, after: { name: skill.name, toolRef: skill.toolRef } }, tx);
      return skill;
    });
  }

  async setStatus(id: string, status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE', actorRef: string) {
    const before = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const skill = await tx.skill.update({ where: { id }, data: { status } });
      await this.audit.record({ actorRef, eventType: 'SET_SKILL_STATUS', agentId: skill.agentId, resourceRef: skill.ref, before: { status: before.status }, after: { status } }, tx);
      return skill;
    });
  }

  /** Habilita/deshabilita la habilidad en una empresa. Solo si el agente ya esta habilitado ahi. */
  async toggleCompany(id: string, companyId: string, enabled: boolean, actorRef: string) {
    const skill = await this.get(id);
    const agentCompany = await this.prisma.agentCompany.findUnique({ where: { agentId_companyId: { agentId: skill.agentId, companyId } } });
    if (!agentCompany) throw new BadRequestException('El agente no está habilitado para esa empresa.');

    await this.prisma.$transaction(async (tx) => {
      if (enabled) {
        await tx.companyAgentSkill.upsert({
          where: { companyId_agentId_skillId: { companyId, agentId: skill.agentId, skillId: id } },
          create: { companyId, agentId: skill.agentId, skillId: id, enabled: true },
          update: { enabled: true },
        });
      } else {
        await tx.companyAgentSkill.deleteMany({ where: { companyId, agentId: skill.agentId, skillId: id } });
      }
      await this.audit.record({
        actorRef, eventType: enabled ? 'ENABLE_SKILL_COMPANY' : 'DISABLE_SKILL_COMPANY',
        agentId: skill.agentId, companyId, resourceRef: skill.ref, after: { enabled },
      }, tx);
    });
    return this.get(id);
  }

  /** Concede o retira la habilidad a un rol de bot con un alcance de datos. */
  async setGrant(id: string, roleId: string, dataScope: 'SELF' | 'TEAM' | 'COMPANY' | null, actorRef: string) {
    const skill = await this.get(id);
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException('Rol no encontrado.');
    if (role.roleType !== 'BOT' && role.roleType !== 'SERVICE') throw new BadRequestException('Solo los roles de bots reciben habilidades.');

    await this.prisma.$transaction(async (tx) => {
      if (dataScope) {
        await tx.roleSkill.upsert({
          where: { roleId_skillId: { roleId, skillId: id } },
          create: { roleId, skillId: id, dataScope },
          update: { dataScope },
        });
      } else {
        await tx.roleSkill.deleteMany({ where: { roleId, skillId: id } });
      }
      await this.audit.record({
        actorRef, eventType: dataScope ? 'GRANT_SKILL' : 'REVOKE_SKILL',
        agentId: skill.agentId, resourceRef: skill.ref, after: { role: role.code, dataScope },
      }, tx);
    });
    return this.get(id);
  }

  /** Elimina una habilidad. Solo si no esta activa y no tiene empresas ni roles concedidos. */
  async remove(id: string, actorRef: string) {
    const skill = await this.get(id);
    if (skill.status === 'ACTIVE') throw new BadRequestException(`${skill.name} está activa. Desactívala antes de eliminarla.`);
    if (skill.companyAgentSkill.length > 0) throw new BadRequestException(`${skill.name} sigue habilitada en ${skill.companyAgentSkill.length} empresa(s). Retírala antes.`);
    if (skill.roleSkills.length > 0) throw new BadRequestException(`${skill.name} sigue concedida a ${skill.roleSkills.length} rol(es). Retírala antes.`);

    await this.prisma.$transaction(async (tx) => {
      await tx.skill.delete({ where: { id } });
      await this.audit.record({ actorRef, eventType: 'DELETE_SKILL', agentId: skill.agentId, resourceRef: skill.ref, before: skill }, tx);
    });
    return { ok: true as const };
  }
}
