import { Body, Controller, Headers, Post } from '@nestjs/common';
import { IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AccessPoliciesService } from '../access-policies/access-policies.service';
import { AuthorizationEngine } from './authorization.engine';

class ResourceDto {
  @IsString() @IsNotEmpty() type!: string;
  @IsString() @IsNotEmpty() id!: string;
}

class EvaluateDto {
  @IsString() @IsNotEmpty() agentCode!: string;
  @IsString() @IsNotEmpty() skillCode!: string;
  @ValidateNested() @Type(() => ResourceDto) resource!: ResourceDto;
}

/** Version de la regla simple vigente (se incrementa si cambia la regla). */
export const SIMPLE_POLICY_VERSION = 'simple-v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Regla simple y determinista (NO es @Public: exige el JWT global; la persona evaluada es el usuario del token).
 *  1. El agente (codigo, referencia o UUID) existe        -> si no: AGENT_NOT_FOUND
 *  2. El agente esta ACTIVE y no archivado                -> si no: AGENT_NOT_ACTIVE
 *  3. La habilidad (codigo, referencia o UUID) existe en ese agente -> si no: SKILL_NOT_FOUND
 *  4. La habilidad esta ACTIVE y no archivada             -> si no: SKILL_NOT_ACTIVE
 *  5. Ninguna politica DENY activa y vigente aplica al usuario/empresa sobre el agente (AccessPoliciesService.evaluate)
 *                                                          -> si hay: POLICY_DENY
 *  Faltan datos (usuario del token no resoluble, valores vacios) -> CONTEXT_UNRESOLVED. Todo lo demas: ALLOW.
 * Solo el DENY explicito bloquea: no se exige una politica ALLOW (eso lo hace /admin/access-policies/evaluate).
 */
@Controller('runtime/authorization')
export class AuthorizationController {
  constructor(
    private readonly engine: AuthorizationEngine,
    private readonly prisma: PrismaService,
    private readonly policies: AccessPoliciesService,
  ) {}

  @Post('evaluate')
  async evaluate(@Body() dto: EvaluateDto, @Headers('x-actor-id') actorId?: string) {
    const d = (allowed: boolean, reason: string) => this.engine.decide(allowed, reason, SIMPLE_POLICY_VERSION);
    const agentRef = dto.agentCode.trim();
    const skillRef = dto.skillCode.trim();
    if (!agentRef || !skillRef || !actorId) return { data: this.engine.denyUnresolved() };
    const user = await this.prisma.user.findUnique({ where: { id: actorId }, select: { id: true } }).catch(() => null);
    if (!user) return { data: this.engine.denyUnresolved() };

    const agent = await this.prisma.agent.findFirst({
      where: { OR: [...(UUID_RE.test(agentRef) ? [{ id: agentRef.toLowerCase() }] : []), { code: agentRef.toLowerCase() }, { ref: agentRef.toUpperCase() }] },
      select: { id: true, status: true, archivedAt: true },
    });
    if (!agent) return { data: d(false, 'AGENT_NOT_FOUND') };
    if (agent.status !== 'ACTIVE' || agent.archivedAt) return { data: d(false, 'AGENT_NOT_ACTIVE') };

    const skill = await this.prisma.skill.findFirst({
      where: { agentId: agent.id, OR: [...(UUID_RE.test(skillRef) ? [{ id: skillRef.toLowerCase() }] : []), { code: skillRef }, { code: skillRef.toLowerCase() }, { ref: skillRef.toUpperCase() }] },
      select: { status: true, archivedAt: true },
    });
    if (!skill) return { data: d(false, 'SKILL_NOT_FOUND') };
    if (skill.status !== 'ACTIVE' || skill.archivedAt) return { data: d(false, 'SKILL_NOT_ACTIVE') };

    const access = await this.policies.evaluate(user.id, agent.id);
    if (access.code === 'EXPLICIT_DENY') return { data: d(false, 'POLICY_DENY') };
    return { data: d(true, 'ALLOW') };
  }
}
