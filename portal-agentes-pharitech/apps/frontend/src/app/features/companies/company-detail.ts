import { Component, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES } from '../../core/catalog';
import { CompanyLogosService } from '../../core/company-logos.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from '../config/governance.store';
import { companyStats, pendingSource } from './company-stats';

type Tab = 'resumen' | 'consumo' | 'administracion' | 'usuarios' | 'configuracion';
type Scope = 'FULL' | 'OPERATE' | 'READ';
const TABS: Tab[] = ['resumen', 'consumo', 'administracion', 'usuarios', 'configuracion'];
const SCOPES: { v: Scope; l: string }[] = [{ v: 'FULL', l: 'Completa' }, { v: 'OPERATE', l: 'Operar' }, { v: 'READ', l: 'Solo lectura' }];

/**
 * Ficha de empresa: Resumen · Consumo de agentes · Administración de agentes · Usuarios · Configuración.
 * Consumo (sus usuarios usan el agente) y administración (puede gestionarlo) se muestran y se editan por separado.
 */
@Component({
  selector: 'ph-company-detail',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  template: `
    <nav class="crumbs"><a routerLink="/empresas">Empresas</a> <span>/</span> <b>{{ company()?.name ?? code() }}</b></nav>
    @if (company(); as c) {
      @let s = stats();
      <header class="hd">
        <span class="ico" aria-hidden="true">@if (logos.url(c.id); as src) { <img [src]="src" alt="" /> } @else { {{ initials(c.name) }} }</span>
        <div>
          <h1>{{ c.name }} <span class="idref" [title]="'UUID: ' + c.id">{{ c.ref }}</span></h1>
          <p class="mono">{{ c.code }} ·
            @if (pendingSource(c.source)) { <span class="src-pending">Pendiente de validar con la fuente maestra</span> }
            @else { {{ c.source }} · {{ c.externalId }} }
          </p>
        </div>
        <span class="tag" [class]="c.status === 'Activa' ? 'tag tone-green' : 'tag tone-red'">{{ c.status }}</span>
      </header>

      <nav class="tabs" aria-label="Ficha de la empresa">
        <button type="button" [class.on]="tab() === 'resumen'" (click)="tab.set('resumen')"><ph-icon name="building" [size]="15" /> Resumen</button>
        <button type="button" [class.on]="tab() === 'consumo'" (click)="tab.set('consumo')"><ph-icon name="bot" [size]="15" /> Consumo de agentes <small>{{ s.consumo }}</small></button>
        <button type="button" [class.on]="tab() === 'administracion'" (click)="tab.set('administracion')"><ph-icon name="shield" [size]="15" /> Administración de agentes <small>{{ s.admin }}</small></button>
        <button type="button" [class.on]="tab() === 'usuarios'" (click)="tab.set('usuarios')"><ph-icon name="users" [size]="15" /> Usuarios <small>{{ s.usuarios }}</small></button>
        <button type="button" [class.on]="tab() === 'configuracion'" (click)="tab.set('configuracion')"><ph-icon name="gear" [size]="15" /> Configuración</button>
      </nav>
      @if (msg(); as m) { <p class="msg" [class.err]="!m.ok" role="status">{{ m.text }}</p> }

      @if (tab() === 'resumen') {
        <section class="kpis">
          <div><b>{{ s.consumo }}</b><small>agentes en consumo</small></div>
          <div><b>{{ s.admin }}</b><small>agentes administrados</small></div>
          <div><b>{{ s.usuarios }}</b><small>usuarios del portal</small></div>
          <div><b>{{ owned().length }}</b><small>agentes propios</small></div>
        </section>
        <section class="grid2">
          <article class="card">
            <h3>Consume <button type="button" class="lnk" (click)="tab.set('consumo')">Ver detalle</button></h3>
            @for (a of consumed(); track a.code) { <span class="tag tone-cyan">{{ a.name }}</span> } @empty { <p class="muted">No consume ningún agente.</p> }
          </article>
          <article class="card">
            <h3>Administra <button type="button" class="lnk" (click)="tab.set('administracion')">Ver detalle</button></h3>
            @for (x of administered(); track x.agent.code) { <span class="tag">{{ x.agent.name }} · {{ scopeLabel(x.scope) }}</span> } @empty { <p class="muted">No administra ningún agente.</p> }
          </article>
        </section>
      }

      @if (tab() === 'consumo') {
        <p class="hint">Agentes que pueden usar los usuarios de {{ c.name }}. Consumir no da permiso para administrar.</p>
        <div class="toolbar">
          <input class="input" type="search" placeholder="Buscar agente…" [ngModel]="q()" (ngModelChange)="q.set($event)" aria-label="Buscar agente" />
          <select class="input" [ngModel]="fCons()" (ngModelChange)="fCons.set($event)" aria-label="Filtrar">
            <option value="">Todos</option><option value="on">En consumo</option><option value="off">Sin consumo</option>
          </select>
        </div>
        <div class="table">
          <div class="tr th"><span>ID</span><span>Agente</span><span>Estado del agente</span><span>Consumo</span><span>Habilidades aquí</span><span></span></div>
          @for (a of consumoRows(); track a.code) {
            @let on = a.companies.includes(c.code);
            <div class="tr" [class.off]="!on">
              <span class="mono">{{ a.ref }}</span>
              <span><a [routerLink]="['/agentes', a.code, 'ficha']"><b>{{ a.name }}</b></a></span>
              <span><span class="tag" [class]="a.status === 'Activo' ? 'tag tone-green' : 'tag tone-orange'">{{ a.status }}</span></span>
              <span><span class="tag" [class]="on ? 'tag tone-green' : 'tag dim'">{{ on ? 'Consume' : 'No consume' }}</span></span>
              <span class="small">{{ on ? skillsOn(a.code) + ' de ' + a.skills.length : '—' }}</span>
              <span class="acts">
                @if (canConsumo()) {
                  <button type="button" class="btn-ghost" [disabled]="busy() || (!on && c.status !== 'Activa')" (click)="toggleConsumo(a.code, a.name, a.status, on)">{{ on ? 'Retirar consumo' : 'Habilitar consumo' }}</button>
                }
              </span>
            </div>
          } @empty { <div class="tr empty"><span>Sin resultados.</span></div> }
        </div>
      }

      @if (tab() === 'administracion') {
        <p class="hint">Agentes que {{ c.name }} puede administrar. Administrar no habilita el consumo. Solo el Superadministrador asigna administración.</p>
        <div class="table">
          <div class="tr th adm"><span>ID</span><span>Agente</span><span>Alcance</span><span></span></div>
          @for (x of administered(); track x.agent.code) {
            <div class="tr adm">
              <span class="mono">{{ x.agent.ref }}</span>
              <span><a [routerLink]="['/agentes', x.agent.code, 'ficha']" [queryParams]="{ tab: 'administracion' }"><b>{{ x.agent.name }}</b></a></span>
              <span>
                @if (isSuper()) {
                  <select class="input" [ngModel]="x.scope" (ngModelChange)="setScope(x.agent.code, $event)" [disabled]="busy()" aria-label="Alcance">
                    @for (sc of scopes; track sc.v) { <option [value]="sc.v">{{ sc.l }}</option> }
                  </select>
                } @else { {{ scopeLabel(x.scope) }} }
              </span>
              <span class="acts">@if (isSuper()) { <button type="button" class="btn-ghost" [disabled]="busy()" (click)="removeAdmin(x.agent.code, x.agent.name)">Retirar</button> }</span>
            </div>
          } @empty { <div class="tr empty"><span>No administra ningún agente.</span></div> }
        </div>
        @if (isSuper()) {
          <div class="row-f">
            <select class="input" [ngModel]="addSel()" (ngModelChange)="addSel.set($event)" aria-label="Agente a asignar">
              <option value="">Elegir agente…</option>
              @for (a of adminCandidates(); track a.code) { <option [value]="a.code">{{ a.name }}</option> }
            </select>
            <select class="input" [ngModel]="addScope()" (ngModelChange)="addScope.set($event)" aria-label="Alcance">
              @for (sc of scopes; track sc.v) { <option [value]="sc.v">{{ sc.l }}</option> }
            </select>
            <button type="button" class="btn-grad mini" [disabled]="busy() || !addSel()" (click)="addAdmin()">Asignar administración</button>
          </div>
        }
      }

      @if (tab() === 'usuarios') {
        <p class="hint">Usuarios del portal cuya empresa principal es {{ c.name }}. Los usuarios de WhatsApp de los bots no se cuentan aquí.</p>
        <div class="table">
          <div class="tr th usr"><span>ID</span><span>Nombre</span><span>Correo</span><span>Rol</span><span>Estado</span></div>
          @for (u of users(); track u.email) {
            <div class="tr usr">
              <span class="mono">{{ u.ref }}</span><span><b>{{ u.name }}</b></span><span>{{ u.email }}</span>
              <span>{{ roleName(u.role) }}</span>
              <span><span class="tag" [class]="u.status === 'Activo' ? 'tag tone-green' : 'tag dim'">{{ u.status }}</span></span>
            </div>
          } @empty { <div class="tr empty"><span>Sin usuarios del portal en esta empresa.</span></div> }
        </div>
        <p class="hint"><a routerLink="/configuracion/usuarios">Gestionar usuarios</a></p>
      }

      @if (tab() === 'configuracion') {
        <section class="card cfg">
          <h3>Información</h3>
          <label>Nombre
            <input class="input" [ngModel]="fName()" (ngModelChange)="fName.set($event)" [disabled]="!canManage()" />
          </label>
          <div class="logo-row">
            <span class="ico" aria-hidden="true">@if (logos.url(c.id); as src) { <img [src]="src" alt="" /> } @else { {{ initials(c.name) }} }</span>
            @if (logos.canEdit()) {
              <label class="btn-ghost mini">{{ logos.url(c.id) ? 'Cambiar logo' : 'Subir logo' }}
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden (change)="subirLogo($event)" /></label>
              @if (logos.url(c.id)) { <button type="button" class="btn-ghost mini" (click)="quitarLogo()">Quitar logo</button> }
              <small class="muted">PNG, JPG o WebP, máximo 2 MB.</small>
            }
          </div>
          <dl>
            <dt>Código</dt><dd class="mono">{{ c.code }}</dd>
            <dt>Fuente maestra</dt><dd>{{ pendingSource(c.source) ? 'Pendiente de validar' : c.source }}</dd>
            <dt>ID externo</dt><dd class="mono">{{ c.externalId || '—' }}</dd>
          </dl>
          @if (canManage()) {
            <div class="row-f">
              <button type="button" class="btn-grad mini" [disabled]="busy() || !fName().trim() || fName().trim() === c.name" (click)="saveName()">Guardar</button>
              @if (c.status === 'Activa') { <button type="button" class="btn-ghost" [disabled]="busy()" (click)="suspend()">Suspender empresa</button> }
              @else { <button type="button" class="btn-ghost" [disabled]="busy()" (click)="reactivate()">Reactivar empresa</button> }
              @if (canDelete()) { <button type="button" class="btn-ghost danger" [disabled]="busy()" (click)="remove()">Eliminar</button> }
            </div>
          } @else {
            <p class="muted">Solo lectura: tu rol no gestiona empresas.</p>
          }
        </section>
      }
      <ph-confirm-dialog />
    } @else {
      <p class="muted">Empresa no encontrada.</p>
    }
  `,
  styles: `
    .crumbs { display: flex; gap: 8px; font-size: 12.5px; color: var(--muted); margin-bottom: 14px; }
    .crumbs a:hover { color: var(--accent-text); }
    .crumbs b { color: var(--text); }
    .hd { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
    .hd > div { flex: 1; }
    .ico { width: 52px; height: 52px; border-radius: 8px; display: grid; place-items: center; font-size: 18px; font-weight: 700; background: var(--jan-brand-navy, var(--navy)); color: var(--jan-brand-gold, var(--accent-text)); }
    h1 { margin: 0; font: 700 var(--jan-type-page)/1.14 var(--jan-font); letter-spacing: -.035em; display: flex; align-items: center; gap: 8px; }
    .hd p { margin: 2px 0 0; color: var(--muted); font-size: 12.5px; }
    .src-pending { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 10.5px; font-family: inherit; color: var(--warn-text, var(--warn)); background: color-mix(in srgb, var(--warn) 14%, transparent); border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent); }
    .tabs { display: flex; gap: 22px; margin-bottom: 18px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
    .tabs button { display: flex; align-items: center; gap: 8px; padding: 10px 2px; margin-bottom: -1px; border: 0; background: none; font: inherit; font-size: 13px; color: var(--muted); border-bottom: 2px solid transparent; cursor: pointer; }
    .tabs button small { font-size: 11px; opacity: .7; }
    .tabs button.on { color: var(--text); font-weight: 600; border-bottom-color: var(--accent-text); }
    .msg { margin: 0 0 12px; padding: 8px 12px; border-radius: 8px; font-size: 12.5px; color: var(--ok-text); background: rgba(var(--accent-rgb), .08); }
    .msg.err { color: var(--bad-text); }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpis div { padding: 12px 14px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); }
    .kpis b { display: block; font-size: 22px; }
    .kpis small { font-size: 11.5px; color: var(--muted); }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .card { padding: 16px 18px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); }
    .card .tag { margin: 0 6px 6px 0; }
    h3 { margin: 0 0 12px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; }
    .lnk { border: 0; background: none; cursor: pointer; font: inherit; font-size: 12px; color: var(--accent-text); }
    .muted { color: var(--muted); font-size: 12.5px; }
    .hint { margin: 0 0 12px; font-size: 12.5px; color: var(--muted); }
    .hint a { color: var(--accent-text); text-decoration: underline; }
    .toolbar, .row-f { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
    .row-f { margin-top: 12px; }
    .toolbar input { flex: 1; max-width: 320px; }
    .input { height: 34px; }
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow-x: auto; }
    .tr { display: grid; grid-template-columns: 80px 1.4fr 140px 130px 120px 170px; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); align-items: center; font-size: 13px; min-width: 820px; }
    .tr.adm { grid-template-columns: 80px 1.6fr 200px 140px; min-width: 560px; }
    .tr.usr { grid-template-columns: 90px 1.2fr 1.4fr 1fr 110px; min-width: 720px; }
    .tr:last-child { border-bottom: 0; }
    .tr.off { opacity: .65; }
    .tr a:hover { color: var(--accent-text); }
    .th { font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
    .tr.empty { display: block; min-width: 0; color: var(--muted); }
    .tag.dim { color: var(--muted); background: var(--jan-surface-alt); border-color: var(--jan-border); }
    .small { font-size: 12px; }
    .acts { display: flex; justify-content: flex-end; }
    .acts .btn-ghost { height: 28px; padding: 0 10px; font-size: 12px; display: inline-flex; align-items: center; }
    .btn-ghost[disabled] { opacity: .5; cursor: default; }
    .btn-ghost.danger { color: var(--bad-text); }
    .mini { height: 34px; padding: 0 14px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; border-radius: 8px; }
    .ico { overflow: hidden; flex: none; }
    .ico img { width: 100%; height: 100%; object-fit: cover; }
    .logo-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .logo-row label { cursor: pointer; display: inline-flex; align-items: center; }
    .cfg { max-width: 560px; display: flex; flex-direction: column; gap: 12px; }
    .cfg label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: var(--muted); }
    .cfg dl { margin: 0; display: grid; grid-template-columns: 140px 1fr; gap: 6px; font-size: 13px; }
    .cfg dt { color: var(--muted); } .cfg dd { margin: 0; }
    @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } .kpis { grid-template-columns: repeat(2, 1fr); } .hd { flex-wrap: wrap; } }
  `,
})
export class CompanyDetail {
  protected readonly store = inject(GovernanceStore);
  private readonly auth = inject(AuthService);
  readonly code = input<string>('');
  readonly tabParam = input<string>('', { alias: 'tab' });
  protected readonly tab = signal<Tab>('resumen');
  protected readonly busy = signal(false);
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly q = signal('');
  protected readonly fCons = signal<'' | 'on' | 'off'>('');
  protected readonly addSel = signal('');
  protected readonly addScope = signal<Scope>('READ');
  protected readonly fName = signal('');
  protected readonly scopes = SCOPES;
  protected readonly pendingSource = pendingSource;
  protected readonly dlg = viewChild(ConfirmDialog);

  protected readonly company = computed(() => COMPANIES().find((c) => c.code === this.code()));
  protected readonly isSuper = computed(() => this.auth.user()?.role === 'SUPERADMIN');
  protected readonly canManage = computed(() => this.auth.can('companies.manage'));
  protected readonly canDelete = computed(() => this.auth.can('companies.delete'));
  protected readonly canConsumo = computed(() => this.auth.can(['companies.manage', 'agents.update']));
  protected readonly stats = computed(() => companyStats(this.code(), AGENTS(), this.store.peopleInCompany(this.code())));
  protected readonly consumed = computed(() => AGENTS().filter((a) => a.companies.includes(this.code())));
  protected readonly owned = computed(() => AGENTS().filter((a) => a.ownerCompany === this.code()));
  protected readonly administered = computed(() => AGENTS().flatMap((a) => {
    const x = (a.adminCompanies ?? []).find((y) => y.code === this.code());
    return x ? [{ agent: a, scope: x.scope }] : [];
  }));
  protected readonly adminCandidates = computed(() => {
    const taken = new Set(this.administered().map((x) => x.agent.code));
    return AGENTS().filter((a) => !taken.has(a.code));
  });
  protected readonly consumoRows = computed(() => {
    const q = this.q().trim().toLowerCase();
    const f = this.fCons();
    return AGENTS().filter((a) => {
      const on = a.companies.includes(this.code());
      if (f === 'on' && !on) return false;
      if (f === 'off' && on) return false;
      return !q || a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q) || a.ref.toLowerCase().includes(q);
    });
  });
  protected readonly users = computed(() => this.store.users().filter((u) => u.company === this.code()));

  constructor() {
    effect(() => {
      const t = this.tabParam();
      if ((TABS as string[]).includes(t)) this.tab.set(t as Tab);
    });
    effect(() => this.fName.set(this.company()?.name ?? ''));
    void this.logos.load();
  }

  protected initials(name: string) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }
  protected readonly logos = inject(CompanyLogosService);
  protected async subirLogo(ev: Event) {
    const c = this.company();
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!c || !file) return;
    const r = await this.logos.upload(c.id, file);
    this.msg.set(r.ok ? { ok: true, text: 'Logo actualizado.' } : { ok: false, text: r.reason ?? 'No se pudo subir el logo.' });
  }
  protected async quitarLogo() {
    const c = this.company();
    if (!c) return;
    const r = await this.logos.remove(c.id);
    this.msg.set(r.ok ? { ok: true, text: 'Logo quitado.' } : { ok: false, text: r.reason ?? 'No se pudo quitar el logo.' });
  }
  protected scopeLabel(s: string) { return SCOPES.find((x) => x.v === s)?.l ?? s; }
  protected roleName(code: string) { return this.store.roleByCode(code)?.name ?? code; }
  protected skillsOn(agent: string) {
    return AGENTS().find((a) => a.code === agent)?.skills.filter((s) => s.status === 'Activa' && s.companies.includes(this.code())).length ?? 0;
  }

  private async run(op: Promise<{ ok: boolean; reason?: string }>, okText: string) {
    this.busy.set(true);
    try {
      const r = await op;
      this.msg.set(r.ok ? { ok: true, text: okText } : { ok: false, text: r.reason ?? 'No se pudo guardar.' });
      return r.ok;
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggleConsumo(agentCode: string, name: string, status: string, on: boolean) {
    const c = this.company();
    if (!c) return;
    if (on) {
      const ok = await this.dlg()?.ask({
        title: 'Retirar consumo', message: `¿Retirar a ${name} de «${c.name}»?`,
        detail: `Los usuarios de la empresa dejan de poder usarlo y sus ${this.skillsOn(agentCode)} habilidad(es) habilitadas aquí se deshabilitan. La administración no cambia.`,
        confirmLabel: 'Retirar consumo', danger: true,
      });
      if (!ok) return;
    }
    await this.run(this.store.toggleAgentCompany(agentCode, c.code),
      on ? `Consumo de ${name} retirado.` : `Consumo de ${name} habilitado${status !== 'Activo' ? ' (agente suspendido: no dará servicio hasta reactivarlo)' : ''}.`);
  }

  protected async addAdmin() {
    const c = this.company();
    const a = this.addSel();
    if (!c || !a) return;
    if (await this.run(this.store.setAdminCompany(a, c.code, this.addScope()), 'Administración asignada.')) this.addSel.set('');
  }
  protected setScope(agentCode: string, scope: Scope) {
    const c = this.company();
    if (c) void this.run(this.store.setAdminCompany(agentCode, c.code, scope), `Alcance actualizado: ${this.scopeLabel(scope)}.`);
  }
  protected async removeAdmin(agentCode: string, name: string) {
    const c = this.company();
    if (!c) return;
    const ok = await this.dlg()?.ask({ title: 'Retirar administración', message: `¿${c.name} deja de administrar a ${name}?`, detail: 'El consumo no cambia.', confirmLabel: 'Retirar', danger: true });
    if (ok) await this.run(this.store.removeAdminCompany(agentCode, c.code), 'Administración retirada.');
  }

  protected saveName() {
    const c = this.company();
    if (c) void this.run(this.store.renameCompany(c.code, this.fName()), 'Nombre guardado.');
  }
  protected async suspend() {
    const c = this.company();
    if (!c) return;
    const ok = await this.dlg()?.ask({
      title: 'Suspender empresa', message: `¿Suspender «${c.name}»? Sus usuarios dejan de poder usar todos los agentes.`,
      detail: `Usuarios del portal afectados: ${this.stats().usuarios}. Es reversible.`, confirmLabel: 'Suspender empresa', danger: true,
    });
    if (ok) await this.run(this.store.setCompanyStatus(c.code, 'Suspendida'), 'Empresa suspendida.');
  }
  protected async reactivate() {
    const c = this.company();
    if (c) await this.run(this.store.setCompanyStatus(c.code, 'Activa'), 'Empresa reactivada.');
  }
  protected async remove() {
    const c = this.company();
    if (!c) return;
    const ok = await this.dlg()?.ask({
      title: 'Eliminar empresa', message: `Vas a eliminar «${c.name}» (${c.code}).`,
      detail: 'Acción irreversible. Solo se permite si no tiene usuarios, agentes en consumo ni políticas.',
      confirmLabel: 'Eliminar definitivamente', danger: true, requireText: c.name,
    });
    if (ok) await this.run(this.store.deleteCompany(c.code), 'Empresa eliminada.');
  }
}
