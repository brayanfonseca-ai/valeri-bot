import { Component, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES, DataScope, Skill, SkillType, agentByCode, companyName, slug } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';
import { GovernanceStore } from '../config/governance.store';

const TYPES: SkillType[] = ['Consulta', 'Documento', 'Transacción', 'Conversación', 'Escalamiento'];
const SCOPES: { v: DataScope; label: string }[] = [
  { v: 'SELF', label: 'Propios (SELF)' },
  { v: 'TEAM', label: 'Su equipo (TEAM)' },
  { v: 'COMPANY', label: 'Toda la empresa (COMPANY)' },
];

@Component({
  selector: 'ph-skills',
  imports: [FormsModule, RouterLink, Icon, Hint, ConfirmDialog],
  templateUrl: './skills.html',
  styleUrl: './skills.scss',
})
export class Skills {
  protected readonly store = inject(GovernanceStore);
  private readonly auth = inject(AuthService);
  protected readonly types = TYPES;
  protected readonly scopes = SCOPES;
  protected readonly companyName = companyName;

  /** ?agente=paula preselecciona el agente. */
  readonly agente = input<string>('');
  /** true = incrustada en la ficha del agente: sin título ni selector de agente. */
  readonly fijo = input(false);

  protected get agents() { return AGENTS(); }
  protected get companies() { return COMPANIES(); }
  protected readonly canEdit = computed(() => this.auth.can('skills.manage'));
  protected readonly canDelete = computed(() => this.auth.can('skills.delete'));

  protected readonly selected = signal('valeri');
  /** En la ficha (fijo) manda el agente de la ficha; en la pantalla general, el elegido en el selector. */
  protected readonly agent = computed(() => {
    const code = this.fijo() && this.agente() ? this.agente() : this.selected();
    return agentByCode(code) ?? AGENTS()[0];
  });

  protected readonly q = signal('');
  protected readonly fStatus = signal('');
  protected readonly fType = signal('');
  protected readonly view = signal<'catalogo' | 'empresas' | 'roles'>('catalogo');
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  constructor() {
    effect(() => {
      const a = this.agente();
      if (a && agentByCode(a)) this.selected.set(a);
    });
  }

  protected readonly skills = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.agent().skills.filter(
      (s) =>
        (!this.fStatus() || s.status === this.fStatus()) &&
        (!this.fType() || s.type === this.fType()) &&
        (!q || s.name.toLowerCase().includes(q) || s.code.includes(q) || s.toolRef.toLowerCase().includes(q)),
    );
  });

  protected readonly stats = computed(() => {
    const s = this.agent().skills;
    return { total: s.length, active: s.filter((x) => x.status === 'Activa').length, draft: s.filter((x) => x.status === 'Borrador').length, high: s.filter((x) => x.risk === 'Alto').length };
  });

  /** Motivo por el que una habilidad no la puede usar nadie todavia (o null si es utilizable). */
  protected blocker(s: Skill) {
    if (s.status === 'En mantenimiento') return `En mantenimiento: ${this.agent().name} no la ofrece hasta que la reactives.`;
    if (s.status !== 'Activa') return `En ${s.status.toLowerCase()}: no se ofrece a nadie.`;
    if (!s.companies.length) return 'Activa pero sin empresas habilitadas.';
    if (!s.grants.length) return 'Activa pero ningún rol la tiene concedida.';
    return null;
  }

  protected scopeOf(s: Skill, role: string) {
    return s.grants.find((g) => g.role === role)?.scope ?? '';
  }

  protected roleName(code: string) {
    return this.store.roleByCode(code)?.name ?? code;
  }

  // ----- acciones -----
  private done(r: { ok: true } | { ok: false; reason: string }, okText?: string) {
    this.msg.set(r.ok ? (okText ? { ok: true, text: okText } : null) : { ok: false, text: r.reason });
  }

  protected readonly busy = signal(false);

  private readonly dlg = viewChild.required(ConfirmDialog);
  /** Confirmación con el diálogo propio del portal (reemplaza a window.confirm). */
  private pregunta(message: string) {
    return this.dlg().ask({ title: 'Confirmar', message, confirmLabel: 'Confirmar', danger: true });
  }

  protected async setStatus(s: Skill, status: Skill['status']) {
    if (status === 'En mantenimiento' && !await this.pregunta(`«${s.name}» dejará de aparecer en el menú de ${this.agent().name} en WhatsApp hasta que la reactives. ¿Continuar?`)) return;
    this.busy.set(true);
    const r = await this.store.setSkillStatus(this.agent().code, s.code, status);
    this.busy.set(false);
    this.done(r, r.ok ? `«${s.name}» quedó en ${status.toLowerCase()}.${status === 'Activa' ? ` ${this.agent().name} la vuelve a ofrecer en unos segundos.` : status === 'En mantenimiento' ? ` ${this.agent().name} deja de ofrecerla en unos segundos.` : ''}` : undefined);
  }

  /** Archivar reemplaza a "eliminar": nada se borra; el SUPERADMIN lo puede restaurar desde Archivo. */
  protected async archive(s: Skill) {
    if (!await this.pregunta(`¿Archivar la habilidad «${s.name}»? Queda inactiva y deja de verse aquí. Solo el Superadministrador puede restaurarla desde Archivo.`)) return;
    this.busy.set(true);
    const r = await this.store.archiveSkill(this.agent().code, s.code);
    this.busy.set(false);
    this.msg.set(r.ok ? { ok: true, text: `Habilidad «${s.name}» archivada.` } : { ok: false, text: r.reason });
  }
  protected async toggleCompany(s: Skill, company: string) {
    this.busy.set(true);
    this.done(await this.store.toggleSkillCompany(this.agent().code, s.code, company));
    this.busy.set(false);
  }
  protected async setGrant(s: Skill, role: string, scope: string) {
    this.busy.set(true);
    this.done(await this.store.setSkillGrant(this.agent().code, s.code, role, scope as DataScope | ''));
    this.busy.set(false);
  }
  protected async remove(s: Skill) {
    if (!await this.pregunta(`¿Eliminar definitivamente la habilidad «${s.name}»? Esta acción no se puede deshacer.`)) return;
    const r = this.store.deleteSkill(this.agent().code, s.code);
    this.msg.set(r.ok ? { ok: true, text: `Habilidad «${s.name}» eliminada.` } : { ok: false, text: r.reason });
  }

  // ----- nueva habilidad -----
  protected readonly showForm = signal(false);
  protected readonly f = signal({ name: '', code: '', type: 'Consulta' as SkillType, risk: 'Bajo' as Skill['risk'], toolRef: '', description: '', requirements: '' });
  protected setF(k: 'name' | 'code' | 'type' | 'risk' | 'toolRef' | 'description' | 'requirements', v: string) {
    this.f.update((x) => {
      const next = { ...x, [k]: v } as typeof x;
      if (k === 'name' && (!x.code || x.code === slug(x.name))) next.code = slug(v);
      return next;
    });
  }
  protected async create() {
    const r = await this.store.addSkill(this.agent().code, this.f());
    if (r.ok) {
      this.msg.set({ ok: true, text: `«${this.f().name}» quedó en BORRADOR, sin empresas ni roles. Habilítala abajo cuando esté lista.` });
      this.f.set({ name: '', code: '', type: 'Consulta', risk: 'Bajo', toolRef: '', description: '', requirements: '' });
      this.showForm.set(false);
    } else this.msg.set({ ok: false, text: r.reason });
  }
}
