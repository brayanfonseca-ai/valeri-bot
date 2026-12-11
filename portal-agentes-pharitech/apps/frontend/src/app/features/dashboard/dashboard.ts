import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES, agentByCode, companyByCode, companyName } from '../../core/catalog';
import { Ids, newIds } from '../../core/ids';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';
import { WelcomeTour } from '../../shared/welcome-tour';
import { GovernanceStore } from '../config/governance.store';

@Component({
  selector: 'ph-dashboard',
  imports: [FormsModule, RouterLink, Icon, Hint, WelcomeTour],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  private readonly store = inject(GovernanceStore);
  protected readonly user = this.auth.user;
  protected access(code: string) {
    return this.auth.agentAccess(code);
  }
  protected get agents() { return AGENTS(); }
  protected get companies() { return COMPANIES(); }
  protected get roles() { return this.store.botRoles(); }
  protected readonly companyName = companyName;

  protected readonly company = signal('TVIGIA');
  protected readonly agent = signal('valeri');
  protected readonly skill = signal('certificado_laboral');
  protected readonly role = signal('BOT_EMPLOYEE');
  /** Cada evaluacion es un evento con su propio id de decision (decisionId en docs/api.yaml). */
  protected readonly result = signal<{ allowed: boolean; reason: string; decision: Ids } | null>(null);

  /** Todas las habilidades del catalogo, para poder probar "habilidad de otro agente". */
  protected get allSkills() {
    return AGENTS().flatMap((a) => a.skills.map((s) => ({ ...s, agent: a.name })));
  }

  protected readonly skillCount = computed(() => AGENTS().reduce((n, a) => n + a.skills.filter((s) => s.status === 'Activa').length, 0));

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  });

  protected readonly audit = [
    { when: 'hace 4 min', who: 'Admin PhariTech', what: 'Habilitó «Días de vacaciones» de Valeri para Vilogic', ok: true },
    { when: 'hace 22 min', who: 'Servicio Valeri', what: 'Solicitó la habilidad «Consulta SOAT» de Paula', ok: false },
    { when: 'hace 1 h', who: 'Laura Mendoza', what: 'Habilitó a Paula para Vigía Especial', ok: true },
  ];

  /**
   * Mismo orden que el motor (design.md): empresa activa -> agente habilitado ->
   * habilidad del agente -> activa -> habilitada en la empresa -> concedida al rol (alcance).
   */
  protected simulate() {
    const a = agentByCode(this.agent())!;
    const c = companyByCode(this.company());
    const deny = (reason: string) => this.result.set({ allowed: false, reason, decision: newIds('decision') });
    const roleName = this.store.roleByCode(this.role())?.name ?? this.role();

    if (c?.status !== 'Activa') return deny(`COMPANY_INACTIVE · ${c?.name ?? this.company()} no está activa.`);
    if (a.status !== 'Activo') return deny(`AGENT_SUSPENDED · ${a.name} está suspendido.`);
    if (!a.companies.includes(this.company())) return deny(`COMPANY_AGENT_DISABLED · ${a.name} no está habilitado para ${c.name}.`);
    const skill = a.skills.find((s) => s.code === this.skill());
    if (!skill) return deny(`SKILL_UNAVAILABLE · La habilidad no pertenece a ${a.name} (es de otro agente).`);
    if (skill.status !== 'Activa') return deny(`SKILL_INACTIVE · «${skill.name}» está en estado ${skill.status}.`);
    if (!skill.companies.includes(this.company())) return deny(`SKILL_DISABLED · «${skill.name}» no está habilitada para ${c.name}.`);
    const grant = skill.grants.find((g) => g.role === this.role());
    if (!grant) return deny(`NO_GRANT · El rol ${roleName} no tiene «${skill.name}».`);
    this.result.set({ allowed: true, reason: `ALLOW · ${roleName} puede usar «${skill.name}» (${skill.ref}) de ${a.name} en ${c.name}, alcance ${grant.scope}.`, decision: newIds('decision') });
  }
}
