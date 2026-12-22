import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES, agentByCode, companyName } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';
import { AccessPolicy, GovernanceStore, PortalUser } from '../config/governance.store';

type View = 'politicas' | 'efectivo' | 'probar';

interface PolicyForm {
  effect: AccessPolicy['effect'];
  agent: string;
  subjectType: AccessPolicy['subjectType'];
  subject: string;
  validUntil: string;
  reason: string;
}

@Component({
  selector: 'ph-policies',
  imports: [FormsModule, Icon, Hint, ConfirmDialog],
  templateUrl: './policies.html',
  styleUrl: './policies.scss',
})
export class Policies {
  protected readonly store = inject(GovernanceStore);
  protected readonly auth = inject(AuthService);
  protected get agents() { return AGENTS(); }
  protected get companies() { return COMPANIES(); }
  protected readonly companyName = companyName;
  protected readonly agentName = (c: string) => agentByCode(c)?.name ?? c;

  protected readonly view = signal<View>('politicas');
  protected readonly canEdit = computed(() => this.auth.can('policies.manage'));

  // ----- Lista -----
  protected readonly fAgent = signal('');
  protected readonly fEffect = signal('');
  protected readonly list = computed(() =>
    this.store.policies().filter((p) => (!this.fAgent() || p.agent === this.fAgent()) && (!this.fEffect() || p.effect === this.fEffect())),
  );

  // ----- Formulario -----
  protected readonly showForm = signal(false);
  protected readonly form = signal<PolicyForm>({
    effect: 'ALLOW',
    agent: 'valeri',
    subjectType: 'COMPANY',
    subject: 'TVIGIA',
    validUntil: '',
    reason: '',
  });
  protected readonly formError = signal('');

  protected setForm(k: keyof PolicyForm, v: string) {
    this.form.update((f) => {
      const next = { ...f, [k]: v } as PolicyForm;
      if (k === 'subjectType') next.subject = v === 'COMPANY' ? 'TVIGIA' : (this.store.users()[1]?.id ?? '');
      return next;
    });
    this.formError.set('');
  }

  /** Aviso cuando la politica no tendria efecto porque el agente no esta habilitado para esa empresa. */
  protected readonly formWarning = computed(() => {
    const f = this.form();
    const agent = agentByCode(f.agent)!;
    const company = f.subjectType === 'COMPANY' ? f.subject : this.store.userById(f.subject)?.company;
    if (company && !agent.companies.includes(company)) {
      return `${agent.name} no está habilitado para ${companyName(company)}. Una política ALLOW no tendrá efecto: las políticas no superan la habilitación por empresa.`;
    }
    return '';
  });

  protected readonly dlg = viewChild.required(ConfirmDialog);
  protected clearFilters() { this.fAgent.set(''); this.fEffect.set(''); }

  /** H-018: política vigente que PERMITE un agente no habilitado en la empresa del sujeto: no tiene efecto. */
  protected noEffect(p: AccessPolicy): boolean {
    if (p.effect !== 'ALLOW' || !this.store.isPolicyLive(p)) return false;
    const company = p.subjectType === 'COMPANY' ? p.subject : this.store.userById(p.subject)?.company;
    const agent = agentByCode(p.agent);
    return !!company && !!agent && !agent.companies.includes(company);
  }

  protected readonly canDelete = computed(() => this.auth.can('policies.delete'));
  /** Resultado de la ultima accion (crear / suspender / eliminar) para mostrarlo bajo la tabla. */
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  /** id de la politica con una operacion en curso (evita doble clic). */
  protected readonly busy = signal<string | null>(null);

  protected async save() {
    const f = this.form();
    if (!f.reason.trim()) return this.formError.set('El motivo es obligatorio (queda en auditoría).');
    if (!f.subject) return this.formError.set('Selecciona a quién aplica.');
    if (f.validUntil && f.validUntil < new Date().toISOString().slice(0, 10)) return this.formError.set('La vigencia no puede estar en el pasado.');
    this.busy.set('new');
    const r = await this.store.addPolicy({ effect: f.effect, agent: f.agent, subjectType: f.subjectType, subject: f.subject, validUntil: f.validUntil || null, reason: f.reason.trim() });
    this.busy.set(null);
    if (!r.ok) return this.formError.set(r.reason);
    this.showForm.set(false);
    this.form.update((x) => ({ ...x, reason: '', validUntil: '' }));
    this.msg.set({ ok: true, text: 'Política creada y guardada en la base de datos.' });
  }

  protected async toggle(p: AccessPolicy) {
    this.busy.set(p.id);
    const r = await this.store.togglePolicy(p.id);
    this.busy.set(null);
    this.msg.set(r.ok ? { ok: true, text: `Política ${p.ref} ${p.status === 'Activa' ? 'suspendida' : 'reactivada'}.` } : { ok: false, text: r.reason });
  }

  protected async remove(p: AccessPolicy) {
    const ok = await this.dlg().ask({
      title: 'Eliminar política',
      message: `Vas a eliminar la política ${p.ref} «${p.name}».`,
      detail: 'Acción irreversible (queda en auditoría). Si solo quieres pausarla, usa «Suspender».',
      confirmLabel: 'Eliminar definitivamente',
      danger: true,
      requireText: p.ref,
    });
    if (!ok) return;
    this.busy.set(p.id);
    const r = await this.store.removePolicy(p.id);
    this.busy.set(null);
    this.msg.set(r.ok ? { ok: true, text: `Política ${p.ref} eliminada.` } : { ok: false, text: r.reason });
  }

  // ----- Acceso efectivo -----
  protected readonly matrix = computed(() => {
    this.store.policies(); // dependencia explicita
    return this.store.users().map((u) => ({ user: u, cells: AGENTS().map((a) => ({ agent: a.code, d: this.store.agentAccess(u, a.code) })) }));
  });

  protected readonly byCompany = computed(() => {
    this.store.policies();
    return COMPANIES().map((c) => ({
      company: c,
      agents: AGENTS().map((a) => {
        const enabled = a.companies.includes(c.code);
        const pol = this.store.policies().find((p) => this.store.isPolicyLive(p) && p.subjectType === 'COMPANY' && p.subject === c.code && p.agent === a.code);
        const state = !enabled ? 'no-habilitado' : pol?.effect === 'DENY' ? 'bloqueado' : pol ? 'permitido' : 'sin-politica';
        return { agent: a, state, pol };
      }),
      people: this.store.users().filter((u) => u.company === c.code).length,
    }));
  });

  // ----- Probar -----
  protected readonly testUser = signal('');
  protected readonly testAgent = signal('');
  protected readonly test = computed(() => {
    this.store.policies();
    if (!this.testUser() || !this.testAgent()) return null;
    const u = this.store.findUser(this.testUser());
    return u ? { user: u, d: this.store.agentAccess(u, this.testAgent()) } : null;
  });

  protected openTrace(u: PortalUser, agent: string) {
    this.testUser.set(u.email);
    this.testAgent.set(agent);
    this.view.set('probar');
  }
}
