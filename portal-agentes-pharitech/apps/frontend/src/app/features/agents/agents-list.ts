import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, AgentKind, AgentMode, COMPANIES, agentByCode, companyName, slug } from '../../core/catalog';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from '../config/governance.store';

const CHANNELS = ['WhatsApp', 'Web', 'API', 'Voz', 'Interno'];

@Component({
  selector: 'ph-agents-list',
  imports: [FormsModule, RouterLink, Icon],
  templateUrl: './agents-list.html',
  styleUrl: './agents-list.scss',
})
export class AgentsList {
  private readonly auth = inject(AuthService);
  protected readonly store = inject(GovernanceStore);
  protected get agents() { return AGENTS(); }
  protected get companies() { return COMPANIES(); }
  protected get activeCompanies() { return COMPANIES().filter((c) => c.status === 'Activa'); }
  protected readonly companyName = companyName;
  protected readonly channels = CHANNELS;
  protected readonly kinds: AgentKind[] = ['Agente IA', 'Bot', 'Automatización', 'Multiagente'];
  protected readonly modes: AgentMode[] = ['Asistida', 'Autónoma', 'Híbrida'];

  /** Query param ?denegado=<agente> que pone el guard cuando bloquea una ficha. */
  readonly denegado = input<string>('');

  protected readonly canCreate = computed(() => this.auth.can('agents.create'));
  protected readonly canSuspend = computed(() => this.auth.can('agents.suspend'));
  protected readonly canDelete = computed(() => this.auth.can('agents.delete'));
  protected readonly delMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly myCompany = computed(() => companyName(this.auth.user()?.company ?? ''));
  protected readonly cards = computed(() => {
    this.store.policies();
    return AGENTS().map((agent) => ({ agent, access: this.auth.agentAccess(agent.code) }));
  });
  protected readonly deniedAgent = computed(() => {
    const code = this.denegado();
    const a = code ? agentByCode(code) : undefined;
    return a ? { name: a.name, reason: this.auth.agentAccess(code).reason } : null;
  });

  // ----- nuevo agente (RF-02) -----
  protected readonly showForm = signal(false);
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly f = signal(this.blank());

  private blank() {
    return {
      name: '', code: '', tagline: '', kind: 'Agente IA' as AgentKind, mode: 'Asistida' as AgentMode,
      channels: ['WhatsApp'] as string[], technology: '', environment: 'Desarrollo' as 'Desarrollo' | 'QA' | 'Producción',
      ownerCompany: 'TVIGIA', functionalOwner: '', technicalOwner: '', companies: [] as string[],
    };
  }

  protected set(k: string, v: unknown) {
    this.f.update((x) => {
      const next = { ...x, [k]: v } as ReturnType<typeof this.blank>;
      if (k === 'name' && (!x.code || x.code === slug(x.name))) next.code = slug(String(v));
      return next;
    });
  }

  protected toggleIn(list: 'channels' | 'companies', value: string) {
    this.f.update((x) => ({ ...x, [list]: x[list].includes(value) ? x[list].filter((v) => v !== value) : [...x[list], value] }));
  }

  protected async create() {
    const v = this.f();
    const r = await this.store.addAgent(v);
    if (!r.ok) return this.msg.set({ ok: false, text: r.reason });
    this.msg.set({ ok: true, text: `«${v.name}» registrado. Nadie lo ve hasta que crees una política de acceso y sus habilidades.` });
    this.f.set(this.blank());
    this.showForm.set(false);
  }

  /** Suspender un agente = el bot no ofrece ninguna opción en WhatsApp hasta reactivarlo. */
  protected async toggleStatus(code: string, name: string, status: 'Activo' | 'Suspendido') {
    const next = status === 'Activo' ? 'Suspendido' : 'Activo';
    if (next === 'Suspendido' && !confirm(`¿Suspender «${name}»? Deja de atender todas sus opciones en WhatsApp hasta que lo reactives.`)) return;
    const r = await this.store.setAgentStatus(code, next);
    this.delMsg.set(r.ok ? { ok: true, text: `«${name}» ${next === 'Activo' ? 'reactivado' : 'suspendido'}.` } : { ok: false, text: r.reason });
  }

  /** Archivar reemplaza a "eliminar": nada se borra; el SUPERADMIN lo restaura desde Archivo. */
  protected async remove(code: string, name: string) {
    if (!confirm(`¿Archivar el agente «${name}»? Queda inactivo y deja de verse aquí. Solo el Superadministrador puede restaurarlo desde Archivo.`)) return;
    const r = await this.store.archiveAgent(code);
    this.delMsg.set(r.ok ? { ok: true, text: `Agente «${name}» archivado.` } : { ok: false, text: r.reason });
  }
}
