import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { CreateAgentDto, UpdateAgentDto } from './dto/create-agent.dto';
import { flujoInicial } from '../desarrollo/flujo-inicial';

/** CRUD de agentes. Cada mutacion y su auditoria son atomicas. */
@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
  ) {}

  /** Agentes vigentes: lo archivado (agente o habilidad) solo aparece en /admin/archive. */
  /**
   * Cada habilitacion por empresa trae dos conteos explicitos (QA H-019):
   * - habilidadesAgente: habilidades vigentes (no archivadas) del agente.
   * - habilidadesHabilitadasEmpresa: de esas, cuantas estan habilitadas para ESA empresa.
   */
  async list() {
    const agents = await this.prisma.agent.findMany({
      where: { archivedAt: null },
      orderBy: { ref: 'asc' },
      include: {
        companies: { include: { skills: { where: { enabled: true, skill: { archivedAt: null } }, select: { skillId: true } } } },
        skills: { where: { archivedAt: null } },
        adminCompanies: { select: { companyId: true, scope: true, status: true } },
      },
    });
    return agents.map((a) => ({
      ...a,
      companies: a.companies.map(({ skills, ...c }) => ({
        ...c,
        habilidadesAgente: a.skills.length,
        habilidadesHabilitadasEmpresa: skills.length,
      })),
    }));
  }

  async get(id: string) {
    const a = await this.prisma.agent.findUnique({ where: { id }, include: { companies: true, skills: true } });
    if (!a) throw new NotFoundException('Agente no encontrado.');
    return a;
  }

  async create(dto: CreateAgentDto, actorRef: string) {
    const code = dto.code.trim().toLowerCase();
    if (await this.prisma.agent.findUnique({ where: { code } })) {
      throw new ConflictException(`Ya existe un agente con código ${code}.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('AGT', tx);
      const agent = await tx.agent.create({
        data: { ref, code, name: dto.name.trim(), description: dto.description?.trim(), type: dto.type, mode: dto.mode, status: 'ACTIVE' },
      });
      await this.audit.record({ actorRef, eventType: 'CREATE_AGENT', agentId: agent.id, resourceRef: agent.ref, after: agent }, tx);
      // Nace con su flujo en borrador: solo el Inicio (webhook) ya configurado, igual desde Catálogo o Desarrollo.
      await tx.agentFlow.create({
        data: { agentId: agent.id, nombre: `Flujo de ${agent.name}`, definicion: flujoInicial(code), estado: 'BORRADOR', createdBy: actorRef, updatedBy: actorRef, version: 1 },
      });
      return agent;
    });
  }

  async update(id: string, dto: UpdateAgentDto, actorRef: string) {
    const before = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.update({
        where: { id },
        data: {
          ...(dto.name && { name: dto.name.trim() }),
          ...(dto.description !== undefined && { description: dto.description?.trim() }),
          ...(dto.type && { type: dto.type }),
          ...(dto.mode && { mode: dto.mode }),
          ...(dto.status && { status: dto.status }),
          ...(dto.environment !== undefined && { environment: dto.environment || null }),
          ...(dto.channels !== undefined && { channels: [...new Set(dto.channels)] }),
          ...(dto.ownerCompanyId !== undefined && { ownerCompanyId: dto.ownerCompanyId || null }),
        },
      });
      await this.audit.record({ actorRef, eventType: 'UPDATE_AGENT', agentId: id, resourceRef: agent.ref, before, after: agent }, tx);
      return agent;
    });
  }

  // ---------------------------------------------------------------- Administración (no es consumo)

  async adminCompanies(agentId: string) {
    await this.get(agentId);
    const rows = await this.prisma.agentAdminCompany.findMany({
      where: { agentId }, include: { company: { select: { id: true, ref: true, code: true, name: true, status: true } } }, orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ companyId: r.companyId, scope: r.scope, status: r.status, createdBy: r.createdBy, createdAt: r.createdAt, company: r.company }));
  }

  /** Concede o cambia el alcance administrativo. NO toca agent_companies (consumo). */
  async setAdminCompany(agentId: string, companyId: string, scope: 'FULL' | 'OPERATE' | 'READ', actorRef: string) {
    const agent = await this.get(agentId);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new BadRequestException('Empresa no encontrada.');
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.agentAdminCompany.findUnique({ where: { agentId_companyId: { agentId, companyId } } });
      await tx.agentAdminCompany.upsert({
        where: { agentId_companyId: { agentId, companyId } },
        create: { agentId, companyId, scope, status: 'ACTIVE', createdBy: actorRef.slice(0, 16) },
        update: { scope, status: 'ACTIVE' },
      });
      await this.audit.record({
        actorRef, eventType: before ? 'UPDATE_AGENT_ADMIN_COMPANY' : 'GRANT_AGENT_ADMIN_COMPANY', agentId, companyId, resourceRef: agent.ref,
        before: before ? { company: company.code, scope: before.scope } : undefined, after: { company: company.code, scope },
      }, tx);
    });
    return this.adminCompanies(agentId);
  }

  async removeAdminCompany(agentId: string, companyId: string, actorRef: string) {
    const agent = await this.get(agentId);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.agentAdminCompany.findUnique({ where: { agentId_companyId: { agentId, companyId } }, include: { company: true } });
      if (!before) throw new NotFoundException('Esa empresa no administra este agente.');
      await tx.agentAdminCompany.delete({ where: { agentId_companyId: { agentId, companyId } } });
      await this.audit.record({
        actorRef, eventType: 'REVOKE_AGENT_ADMIN_COMPANY', agentId, companyId, resourceRef: agent.ref,
        before: { company: before.company.code, scope: before.scope },
      }, tx);
    });
    return this.adminCompanies(agentId);
  }

  /**
   * Habilita/retira el agente en una empresa. Al retirarlo se quitan sus habilidades en esa
   * empresa; antes eran dos borrados sueltos y un fallo a mitad dejaba datos inconsistentes.
   */
  async toggleCompany(agentId: string, companyId: string, enabled: boolean, actorRef: string) {
    const before = await this.get(agentId);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new BadRequestException('Empresa no encontrada.');
    if (enabled && company.status !== 'ACTIVE') throw new BadRequestException(`${company.name} no está activa.`);

    await this.prisma.$transaction(async (tx) => {
      if (enabled) {
        await tx.agentCompany.upsert({
          where: { agentId_companyId: { agentId, companyId } },
          create: { agentId, companyId, status: 'ACTIVE' },
          update: { status: 'ACTIVE' },
        });
      } else {
        await tx.companyAgentSkill.deleteMany({ where: { agentId, companyId } });
        await tx.agentCompany.deleteMany({ where: { agentId, companyId } });
      }
      await this.audit.record({
        actorRef, eventType: enabled ? 'ENABLE_AGENT_COMPANY' : 'DISABLE_AGENT_COMPANY',
        agentId, companyId, resourceRef: before.ref, before: { company: company.code, enabled: !enabled }, after: { company: company.code, enabled },
      }, tx);
    });
    return this.get(agentId);
  }

  /**
   * access_policies_simple.agent_id es obligatoria (ON DELETE RESTRICT): sin este chequeo
   * el borrado fallaba con un 500 sin explicacion.
   */
  async remove(id: string, actorRef: string) {
    const agent = await this.get(id);
    const activeSkills = agent.skills.filter((s) => s.status === 'ACTIVE').length;
    if (activeSkills > 0) throw new BadRequestException(`${agent.name} tiene ${activeSkills} habilidad(es) activa(s). Desactívalas o elimínalas antes.`);
    if (agent.companies.length > 0) throw new BadRequestException(`${agent.name} sigue habilitado en ${agent.companies.length} empresa(s). Retíralo antes de eliminarlo.`);
    const [policies, grants] = await Promise.all([
      this.prisma.accessPolicySimple.count({ where: { agentId: id } }),
      this.prisma.roleSkill.count({ where: { skill: { agentId: id } } }),
    ]);
    if (policies > 0) throw new BadRequestException(`${agent.name} tiene ${policies} política(s) de acceso. Retíralas antes de eliminarlo.`);
    if (grants > 0) throw new BadRequestException(`Hay ${grants} habilidad(es) de ${agent.name} concedidas a roles. Retíralas antes de eliminarlo.`);

    await this.prisma.$transaction(async (tx) => {
      // Las habilidades en borrador/inactivas del agente se borran con el (no tienen empresas ni roles).
      await tx.skill.deleteMany({ where: { agentId: id } });
      await tx.agent.delete({ where: { id } });
      await this.audit.record({ actorRef, eventType: 'DELETE_AGENT', resourceRef: agent.ref, before: agent }, tx);
    });
    return { ok: true as const };
  }
}
