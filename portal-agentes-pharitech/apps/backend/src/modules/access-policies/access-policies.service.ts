import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { CreateAccessPolicyDto } from './dto/access-policy.dto';

export interface AccessStep { label: string; ok: boolean | null; detail: string; }
export interface AccessDecision { allowed: boolean; code: string; reason: string; origin: string; steps: AccessStep[]; }

@Injectable()
export class AccessPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly auditor: AuditService,
  ) {}

  /** include user acotado: antes "user: true" devolvia el passwordHash en la respuesta. */
  list() {
    return this.prisma.accessPolicySimple.findMany({
      orderBy: { createdAt: 'desc' },
      include: { agent: true, company: true, user: { select: { id: true, ref: true, displayName: true } } },
    });
  }

  async create(dto: CreateAccessPolicyDto, actorRef: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: dto.agentId } });
    if (!agent) throw new BadRequestException('Agente no encontrado.');
    if (dto.subjectType === 'COMPANY' && !dto.companyId) throw new BadRequestException('Falta la empresa.');
    if (dto.subjectType === 'USER' && !dto.userId) throw new BadRequestException('Falta el usuario.');
    if (dto.validUntil && new Date(dto.validUntil) < startOfToday()) throw new BadRequestException('La vigencia no puede estar en el pasado.');

    // Solo se guarda el sujeto que corresponde al tipo: evita politicas con empresa Y usuario a la vez.
    const companyId = dto.subjectType === 'COMPANY' ? dto.companyId : undefined;
    const userId = dto.subjectType === 'USER' ? dto.userId : undefined;
    const subject = companyId
      ? await this.prisma.company.findUnique({ where: { id: companyId } })
      : await this.prisma.user.findUnique({ where: { id: userId! } });
    if (!subject) throw new BadRequestException(dto.subjectType === 'COMPANY' ? 'Empresa no encontrada.' : 'Usuario no encontrado.');
    const subjectName = 'displayName' in subject ? subject.displayName : subject.name;
    const name = `${dto.effect === 'ALLOW' ? 'Acceso' : 'Bloqueo'} ${agent.name} · ${subjectName}`;

    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('POL', tx);
      const policy = await tx.accessPolicySimple.create({
        data: {
          ref, name, effect: dto.effect, agentId: dto.agentId, subjectType: dto.subjectType,
          companyId, userId,
          validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
          reason: dto.reason.trim(), createdBy: actorRef, status: 'ACTIVE',
        },
        include: { agent: true, company: true, user: { select: { id: true, ref: true, displayName: true } } },
      });
      await this.auditor.record({ actorRef, eventType: `CREATE_POLICY_${dto.effect}`, agentId: dto.agentId, companyId, resourceRef: policy.ref, after: policy }, tx);
      return policy;
    });
  }

  async toggle(id: string, actorRef: string) {
    const policy = await this.prisma.accessPolicySimple.findUnique({ where: { id } });
    if (!policy) throw new NotFoundException('Política no encontrada.');
    const status = policy.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.accessPolicySimple.update({
        where: { id }, data: { status },
        include: { agent: true, company: true, user: { select: { id: true, ref: true, displayName: true } } },
      });
      await this.auditor.record({
        actorRef, eventType: status === 'ACTIVE' ? 'REACTIVATE_POLICY' : 'SUSPEND_POLICY',
        agentId: policy.agentId, companyId: policy.companyId, resourceRef: policy.ref, before: { status: policy.status }, after: { status },
      }, tx);
      return after;
    });
  }

  async remove(id: string, actorRef: string) {
    const policy = await this.prisma.accessPolicySimple.findUnique({ where: { id } });
    if (!policy) throw new NotFoundException('Política no encontrada.');
    await this.prisma.$transaction(async (tx) => {
      await tx.accessPolicySimple.delete({ where: { id } });
      await this.auditor.record({ actorRef, eventType: 'DELETE_POLICY', agentId: policy.agentId, companyId: policy.companyId, resourceRef: policy.ref, before: policy }, tx);
    });
    return { ok: true as const };
  }

  /**
   * Decide si un usuario del portal puede operar un agente. Mismo orden que el motor de
   * demostracion (features/config/governance.store.ts#agentAccess): estado del usuario,
   * rol global, empresa activa, agente activo y habilitado, deny explicito, allow aplicable.
   */
  async evaluate(userId: string, agentId: string): Promise<AccessDecision> {
    const steps: AccessStep[] = [];
    const done = (allowed: boolean, code: string, reason: string, origin: string): AccessDecision => ({ allowed, code, reason, origin, steps });

    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { portalRole: true, homeCompany: true } });
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!user) return done(false, 'USER_UNKNOWN', 'Usuario no registrado.', '—');
    if (!agent) return done(false, 'AGENT_UNKNOWN', 'Agente no registrado.', '—');

    const active = user.status === 'ACTIVE';
    steps.push({ label: 'Usuario activo', ok: active, detail: `Estado: ${user.status}` });
    if (!active) return done(false, 'USER_INACTIVE', `El usuario está ${user.status.toLowerCase()}.`, 'Estado del usuario');

    // H-016: un agente suspendido, inactivo o archivado no da acceso a nadie, tampoco al alcance
    // global del Superadministrador. Por eso este paso va ANTES del rol global.
    if (agent.status !== 'ACTIVE' || agent.archivedAt) {
      steps.push({ label: 'Agente activo', ok: false, detail: `${agent.name}: ${agent.archivedAt ? 'ARCHIVADO' : agent.status}` });
      return done(false, 'AGENT_SUSPENDED', `${agent.name} no está activo: nadie puede usarlo, tampoco el Superadministrador.`, 'Estado del agente');
    }
    steps.push({ label: 'Agente activo', ok: true, detail: `${agent.name}: ACTIVE` });

    if (user.portalRole?.code === 'SUPERADMIN') {
      steps.push({ label: 'Rol global', ok: true, detail: 'Superadministrador: gobierno global' });
      return done(true, 'GLOBAL_ROLE', 'Superadministrador con alcance global.', 'Rol Superadministrador');
    }
    steps.push({ label: 'Rol global', ok: null, detail: 'No aplica' });

    const companyOk = user.homeCompany?.status === 'ACTIVE';
    steps.push({ label: 'Empresa activa', ok: companyOk, detail: user.homeCompany ? `${user.homeCompany.name}: ${user.homeCompany.status}` : 'Sin empresa asignada' });
    if (!companyOk) return done(false, 'COMPANY_INACTIVE', `La empresa ${user.homeCompany?.name ?? ''} no está activa.`, 'Estado de la empresa');

    const enabled = await this.prisma.agentCompany.findUnique({ where: { agentId_companyId: { agentId, companyId: user.homeCompanyId! } } });
    steps.push({ label: 'Agente habilitado en su empresa', ok: !!enabled, detail: `${agent.name} en ${user.homeCompany?.name}` });
    if (!enabled) return done(false, 'COMPANY_AGENT_DISABLED', `${agent.name} no está habilitado para ${user.homeCompany?.name}. Ninguna política puede superar ese límite.`, 'Habilitación por empresa');

    // valid_until es DATE (00:00) e inclusivo: se compara contra el inicio de hoy, no contra "ahora".
    const today = startOfToday();
    const applicable = await this.prisma.accessPolicySimple.findMany({
      where: {
        agentId, status: 'ACTIVE', OR: [{ validUntil: null }, { validUntil: { gte: today } }],
        AND: [{ OR: [{ subjectType: 'COMPANY', companyId: user.homeCompanyId }, { subjectType: 'USER', userId: user.id }] }],
      },
    });
    const deny = applicable.find((p) => p.effect === 'DENY');
    steps.push({ label: 'Denegación explícita', ok: deny ? false : null, detail: deny ? `${deny.ref} · ${deny.reason}` : 'Ninguna' });
    if (deny) return done(false, 'EXPLICIT_DENY', `Denegado por ${deny.ref}: ${deny.reason}.`, `${deny.ref} · ${deny.name}`);

    const allow = applicable.find((p) => p.subjectType === 'USER' && p.effect === 'ALLOW') ?? applicable.find((p) => p.effect === 'ALLOW');
    steps.push({ label: 'Política que concede', ok: !!allow, detail: allow ? `${allow.ref} · ${allow.name}` : 'Ninguna' });
    if (allow) return done(true, 'ALLOW', `Permitido por ${allow.ref}${allow.validUntil ? ` (vigente hasta ${allow.validUntil.toISOString().slice(0, 10)})` : ''}.`, `${allow.ref} · ${allow.name}`);

    return done(false, 'DEFAULT_DENY', `No hay política que conceda ${agent.name} a ${user.homeCompany?.name} ni a esta persona.`, 'Denegación por defecto');
  }

}

/** Inicio del dia en UTC: las columnas DATE de Postgres se leen como medianoche UTC. */
function startOfToday(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
