import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

/**
 * Contexto ya VERIFICADO por el backend (no proviene del body del cliente).
 * Cada bandera representa un paso del diagrama del motor en design.md.
 */
export interface DecisionContext {
  identityActive: boolean;
  companyEnabledForAgent: boolean;
  skillAvailable: boolean; // existe, activa y habilitada para la empresa
  explicitDeny: boolean;
  grantApplies: boolean; // rol/asignacion vigente
  resourceInScope: boolean;
}

export interface Decision {
  allowed: boolean;
  decisionId: string;
  reasonCode: string;
  policyVersion: string;
}

/** Evaluacion determinista: deniega por defecto y el deny explicito prevalece. */
@Injectable()
export class AuthorizationEngine {
  evaluate(ctx: DecisionContext, policyVersion = 'draft'): Decision {
    const decide = (allowed: boolean, reasonCode: string): Decision => ({
      allowed,
      decisionId: randomUUID(),
      reasonCode,
      policyVersion,
    });
    if (!ctx.identityActive) return decide(false, 'IDENTITY_INACTIVE');
    if (!ctx.companyEnabledForAgent) return decide(false, 'COMPANY_AGENT_DISABLED');
    if (!ctx.skillAvailable) return decide(false, 'SKILL_UNAVAILABLE');
    if (ctx.explicitDeny) return decide(false, 'EXPLICIT_DENY');
    if (!ctx.grantApplies) return decide(false, 'NO_GRANT');
    if (!ctx.resourceInScope) return decide(false, 'OUT_OF_SCOPE');
    return decide(true, 'ALLOW');
  }

  /** Decision de la regla simple (agente/habilidad ACTIVE + sin DENY aplicable). */
  decide(allowed: boolean, reasonCode: string, policyVersion: string): Decision {
    return { allowed, decisionId: randomUUID(), reasonCode, policyVersion };
  }

  /** Motor no disponible o contexto sin resolver: nunca ejecutar. */
  denyUnresolved(): Decision {
    return { allowed: false, decisionId: randomUUID(), reasonCode: 'CONTEXT_UNRESOLVED', policyVersion: 'n/a' };
  }
}
