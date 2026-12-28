import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';

export type AdminScopeCode = 'FULL' | 'OPERATE' | 'READ';
/** Orden de alcances: FULL incluye OPERATE, que incluye READ. */
const RANK: Record<AdminScopeCode, number> = { READ: 1, OPERATE: 2, FULL: 3 };

export interface AdminActor { id: string; ref: string; superadmin: boolean; homeCompanyId: string | null; can: (perm: string) => boolean; }

/**
 * Reglas de ADMINISTRACIÓN de agentes en el backend (nunca solo en el frontend).
 * - El rol del portal debe tener el permiso pedido (SUPERADMIN siempre).
 * - Transición: si el agente NO tiene empresas administradoras registradas, basta el permiso (como antes).
 *   Si tiene al menos una, un usuario no SUPERADMIN solo administra si su empresa hogar está registrada
 *   con un alcance suficiente. Administrar NUNCA concede consumo.
 */
@Injectable()
export class AgentAdminAccess {
  constructor(private readonly prisma: PrismaService) {}

  async actor(actorId?: string): Promise<AdminActor> {
    if (!actorId) throw new UnauthorizedException('Debes iniciar sesión.');
    const u = await this.prisma.user.findUnique({
      where: { id: actorId },
      include: { portalRole: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!u || u.status !== 'ACTIVE') throw new UnauthorizedException('Usuario no activo.');
    const superadmin = u.portalRole?.code === 'SUPERADMIN';
    const perms = new Set((u.portalRole?.permissions ?? []).map((rp) => rp.permission?.code));
    return { id: u.id, ref: u.ref, superadmin, homeCompanyId: u.homeCompanyId, can: (p) => superadmin || perms.has(p) };
  }

  /** Exige el permiso de rol y, si el agente ya tiene administradoras, el alcance de la empresa del usuario. */
  async requireAgent(actorId: string | undefined, agentId: string, perm: string | string[], scope: AdminScopeCode): Promise<AdminActor> {
    const a = await this.actor(actorId);
    const perms = Array.isArray(perm) ? perm : [perm];
    if (!perms.some((p) => a.can(p))) throw new ForbiddenException(`No tienes el permiso «${perms.join('» ni «')}».`);
    if (a.superadmin) return a;
    const admins = await this.prisma.agentAdminCompany.findMany({ where: { agentId, status: 'ACTIVE' } });
    if (!admins.length) return a; // transición: el agente aún no tiene administradoras registradas
    const mine = admins.find((x) => x.companyId === a.homeCompanyId);
    if (!mine || RANK[mine.scope as AdminScopeCode] < RANK[scope]) {
      throw new ForbiddenException('Tu empresa no está autorizada para administrar este agente con ese alcance.');
    }
    return a;
  }

  /**
   * Solo el aislamiento por empresa (sin exigir permiso de rol): para módulos con su propia puerta de acceso
   * (Desarrollo). Sin administradoras registradas → permitido (transición).
   */
  async requireAgentScope(actorId: string | undefined, agentId: string, scope: AdminScopeCode): Promise<AdminActor> {
    const a = await this.actor(actorId);
    if (a.superadmin) return a;
    const admins = await this.prisma.agentAdminCompany.findMany({ where: { agentId, status: 'ACTIVE' } });
    if (!admins.length) return a;
    const mine = admins.find((x) => x.companyId === a.homeCompanyId);
    if (!mine || RANK[mine.scope as AdminScopeCode] < RANK[scope]) {
      throw new ForbiddenException('Tu empresa no está autorizada para administrar este agente con ese alcance.');
    }
    return a;
  }

  /** Ids de agentes que el actor NO puede ver por aislamiento de empresa (tienen administradoras y la suya no está). */
  async hiddenAgentIds(actorId: string | undefined): Promise<Set<string>> {
    const a = await this.actor(actorId);
    if (a.superadmin) return new Set();
    const rows = await this.prisma.agentAdminCompany.findMany({ where: { status: 'ACTIVE' }, select: { agentId: true, companyId: true } });
    const byAgent = new Map<string, string[]>();
    for (const r of rows) byAgent.set(r.agentId, [...(byAgent.get(r.agentId) ?? []), r.companyId]);
    return new Set([...byAgent].filter(([, cs]) => !a.homeCompanyId || !cs.includes(a.homeCompanyId)).map(([id]) => id));
  }

  /** Solo el SUPERADMIN gestiona quién administra cada agente. */
  async requireSuperadmin(actorId?: string): Promise<AdminActor> {
    const a = await this.actor(actorId);
    if (!a.superadmin) throw new ForbiddenException('Solo el Superadministrador gestiona las empresas administradoras.');
    return a;
  }
}
