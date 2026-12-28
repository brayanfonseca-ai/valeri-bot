import { Component, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { COMPANIES, agentByCode, companyName } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { CHANNEL_ES, GovernanceStore } from '../config/governance.store';
import { Skills } from '../skills/skills';
import { CONSOLAS } from './agent-switcher';

type Tab = 'resumen' | 'habilidades' | 'consumo' | 'administracion' | 'configuracion';
type Scope = 'FULL' | 'OPERATE' | 'READ';
const TABS: Tab[] = ['resumen', 'habilidades', 'consumo', 'administracion', 'configuracion'];

/**
 * Ficha del agente: Resumen · Habilidades · Empresas consumidoras · Administración y accesos · Configuración.
 * Consumo (agent_companies) y administración (agent_admin_companies) son relaciones distintas:
 * administrar un agente no habilita su consumo, y habilitar consumo no da administración.
 * Rutas: /agentes/:code/ficha?tab=resumen|habilidades|consumo|administracion|configuracion
 */
@Component({
  selector: 'ph-agent-detail',
  imports: [RouterLink, FormsModule, Icon, Skills, ConfirmDialog],
  template: `
    <ph-confirm-dialog />
    <nav class="crumbs"><a routerLink="/agentes">Catálogo</a> <span>/</span> <b>{{ agent()?.name ?? code() }}</b></nav>
    @if (agent(); as a) {
      <header class="hd">
        <span class="ini">{{ a.name.charAt(0) }}</span>
        <div>
          <h1>{{ a.name }} <span class="idref" [title]="'UUID: ' + a.id">{{ a.ref }}</span></h1>
          <p>{{ a.tagline || 'Sin descripción.' }}</p>
        </div>
        <span class="tag" [class]="a.status === 'Activo' ? 'tag tone-green' : 'tag tone-orange'">{{ a.status }}</span>
        @if (hasConsole()) {
          @if (canOpen()) {
            <a class="btn-grad mini" [routerLink]="['/agentes', a.code]">Abrir simulación <ph-icon name="arrow" [size]="13" /></a>
          } @else {
            <span class="muted" [title]="access().reason">Sin acceso a la bandeja</span>
          }
        }
      </header>

      <nav class="tabs" aria-label="Ficha del agente">
        <button type="button" [class.on]="tab() === 'resumen'" (click)="tab.set('resumen')"><ph-icon name="bot" [size]="15" /> Resumen</button>
        <button type="button" [class.on]="tab() === 'habilidades'" (click)="tab.set('habilidades')"><ph-icon name="bolt" [size]="15" /> Habilidades <small>{{ a.skills.length }}</small></button>
        <button type="button" [class.on]="tab() === 'consumo'" (click)="tab.set('consumo')"><ph-icon name="building" [size]="15" /> Empresas consumidoras <small>{{ a.companies.length }}</small></button>
        <button type="button" [class.on]="tab() === 'administracion'" (click)="tab.set('administracion')"><ph-icon name="shield" [size]="15" /> Administración y accesos <small>{{ (a.adminCompanies ?? []).length }}</small></button>
        <button type="button" [class.on]="tab() === 'configuracion'" (click)="tab.set('configuracion')"><ph-icon name="gear" [size]="15" /> Configuración</button>
      </nav>
      @if (msg()) { <p class="msg" [class.err]="msgErr()" role="status">{{ msg() }}</p> }

      @if (tab() === 'resumen') {
        <section class="grid">
          <article class="card wide">
            <h3>Qué hace</h3>
            <p class="desc">{{ a.tagline || 'Sin descripción.' }}</p>
            <dl class="row">
              <div><dt>Tecnología</dt><dd>{{ a.technology || '—' }}</dd></div>
              <div><dt>Entorno</dt><dd>{{ a.environment || 'Sin registrar' }}</dd></div>
              <div><dt>Responsable funcional</dt><dd>{{ a.functionalOwner || '—' }}</dd></div>
              <div><dt>Responsable técnico</dt><dd>{{ a.technicalOwner || '—' }}</dd></div>
            </dl>
          </article>
          <article class="card">
            <h3>Ficha</h3>
            <dl>
              <dt>ID</dt><dd><span class="idref">{{ a.ref }}</span></dd>
              <dt>UUID</dt><dd class="mono">{{ a.id }}</dd>
              <dt>Código</dt><dd class="mono">{{ a.code }}</dd>
              <dt>Tipo</dt><dd>{{ a.type }}</dd>
              <dt>Canales</dt><dd>{{ a.channels.length ? a.channels.join(', ') : 'Sin registrar' }}</dd>
              <dt>Estado</dt><dd>{{ a.status }}</dd>
              <dt>Bandeja de conversaciones</dt><dd>{{ hasConsole() ? 'Sí' : 'No (integración en fases posteriores)' }}</dd>
            </dl>
          </article>
          <article class="card">
            <h3>En números</h3>
            <div class="kpis">
              <div><b>{{ a.skills.length }}</b><small>habilidades del agente</small></div>
              <div><b class="ok">{{ activeSkills() }}</b><small>activas</small></div>
              <div><b>{{ a.companies.length }}</b><small>empresas consumidoras</small></div>
            </div>
            <h3 class="mt">Propiedad y administración <button type="button" class="lnk" (click)="tab.set('administracion')">Ver detalle <ph-icon name="arrow" [size]="12" /></button></h3>
            <dl>
              <dt>Empresa propietaria</dt><dd>{{ a.ownerCompany ? companyName(a.ownerCompany) : 'Sin registrar' }}</dd>
              <dt>Administradoras</dt><dd>{{ adminSummary() }}</dd>
            </dl>
            <h3 class="mt">Empresas consumidoras <button type="button" class="lnk" (click)="tab.set('consumo')">Ver detalle <ph-icon name="arrow" [size]="12" /></button></h3>
            @for (c of a.companies; track c) { <span class="tag tone-cyan">{{ companyName(c) }}</span> } @empty { <p class="muted">Ninguna empresa consume este agente.</p> }
          </article>
        </section>
      }

      @if (tab() === 'habilidades') {
        <!-- Reutiliza la pantalla de Habilidades, fija en este agente -->
        <ph-skills [agente]="a.code" [fijo]="true" />
      }

      @if (tab() === 'consumo') {
        <p class="hint">Empresas cuyos usuarios pueden usar {{ a.name }}. Consumir no da permiso para administrar el agente.</p>
        <div class="toolbar">
          <input type="search" placeholder="Buscar empresa…" [ngModel]="q()" (ngModelChange)="q.set($event)" aria-label="Buscar empresa" />
          <select [ngModel]="consFilter()" (ngModelChange)="consFilter.set($event)" aria-label="Filtrar">
            <option value="">Todas</option><option value="on">Consumen</option><option value="off">No consumen</option>
          </select>
        </div>
        <div class="table">
          <div class="tr th"><span>ID</span><span>Empresa</span><span>Estado de la empresa</span><span>Consumo</span><span>Habilidades en la empresa</span><span></span></div>
          @for (c of consumoRows(); track c.code) {
            @let on = a.companies.includes(c.code);
            <div class="tr" [class.off]="!on">
              <span class="mono">{{ c.ref }}</span>
              <span><b>{{ c.name }}</b></span>
              <span><span class="st" [class.on]="c.status === 'Activa'">● {{ c.status }}</span></span>
              <span><span class="tag" [class]="on ? 'tag tone-green' : 'tag dim'">{{ on ? 'Consume' : 'No consume' }}</span></span>
              <span class="small">{{ on ? skillsIn(c.code) + ' de ' + a.skills.length + ' activas aquí' : '—' }}</span>
              <span class="acts">
                @if (canConsumo()) {
                  <button type="button" class="btn-ghost" [disabled]="busy()" (click)="toggleConsumo(c.code, c.name, on)">{{ on ? 'Retirar consumo' : 'Habilitar consumo' }}</button>
                }
              </span>
            </div>
          } @empty {
            <div class="tr empty"><span>Sin resultados.</span></div>
          }
        </div>
      }

      @if (tab() === 'administracion') {
        <p class="hint">Empresas que pueden administrar {{ a.name }}. Administrar no habilita el consumo. Solo el Superadministrador asigna propietaria y administradoras.</p>
        <section class="grid">
          <article class="card">
            <h3>Empresa propietaria</h3>
            @if (isSuper()) {
              <div class="row-f">
                <select [ngModel]="ownerSel()" (ngModelChange)="ownerSel.set($event)" aria-label="Empresa propietaria">
                  <option value="">Sin propietaria</option>
                  @for (c of companies(); track c.code) { <option [value]="c.code">{{ c.name }}</option> }
                </select>
                <button type="button" class="btn-grad mini" [disabled]="busy() || ownerSel() === (a.ownerCompany || '')" (click)="saveOwner()">Guardar</button>
              </div>
            } @else {
              <p>{{ a.ownerCompany ? companyName(a.ownerCompany) : 'Sin registrar' }}</p>
            }
          </article>
          <article class="card">
            <h3>Cómo se decide quién administra</h3>
            @if ((a.adminCompanies ?? []).length) {
              <p class="small">Un usuario (no superadmin) administra este agente solo si su empresa está en la lista con alcance suficiente y su rol tiene el permiso.</p>
            } @else {
              <p class="small">Sin empresas administradoras registradas: lo administran los roles del portal con permiso, como hasta ahora.</p>
            }
            <p class="small muted">Completa: editar todo · Operar: suspender y reactivar · Solo lectura: ver.</p>
          </article>
        </section>
        <div class="table mt">
          <div class="tr th adm"><span>ID</span><span>Empresa administradora</span><span>Alcance</span><span></span></div>
          @for (x of a.adminCompanies ?? []; track x.code) {
            <div class="tr adm">
              <span class="mono">{{ refOf(x.code) }}</span>
              <span><b>{{ companyName(x.code) }}</b></span>
              <span>
                @if (isSuper()) {
                  <select [ngModel]="x.scope" (ngModelChange)="setScope(x.code, $event)" [disabled]="busy()" aria-label="Alcance">
                    @for (s of scopes; track s.v) { <option [value]="s.v">{{ s.l }}</option> }
                  </select>
                } @else { {{ scopeLabel(x.scope) }} }
              </span>
              <span class="acts">
                @if (isSuper()) { <button type="button" class="btn-ghost" [disabled]="busy()" (click)="removeAdmin(x.code)">Retirar</button> }
              </span>
            </div>
          } @empty {
            <div class="tr empty"><span>Ninguna empresa administradora registrada.</span></div>
          }
        </div>
        @if (isSuper()) {
          <div class="row-f mt">
            <select [ngModel]="addSel()" (ngModelChange)="addSel.set($event)" aria-label="Empresa a asignar">
              <option value="">Elegir empresa…</option>
              @for (c of adminCandidates(); track c.code) { <option [value]="c.code">{{ c.name }}</option> }
            </select>
            <select [ngModel]="addScope()" (ngModelChange)="addScope.set($event)" aria-label="Alcance">
              @for (s of scopes; track s.v) { <option [value]="s.v">{{ s.l }}</option> }
            </select>
            <button type="button" class="btn-grad mini" [disabled]="busy() || !addSel()" (click)="addAdmin()">Asignar administración</button>
          </div>
        }
      }

      @if (tab() === 'configuracion') {
        <section class="card cfg">
          <h3>Entorno y canales</h3>
          <label>Entorno
            <select [ngModel]="cfgEnv()" (ngModelChange)="cfgEnv.set($event)" [disabled]="!canUpdate()" aria-label="Entorno">
              @for (e of envs; track e) { <option [value]="e">{{ e || 'Sin registrar' }}</option> }
            </select>
          </label>
          <fieldset [disabled]="!canUpdate()">
            <legend>Canales</legend>
            @for (ch of channelOpts; track ch) {
              <label class="chk"><input type="checkbox" [checked]="cfgCh().includes(ch)" (change)="toggleCh(ch)" /> {{ ch }}</label>
            }
          </fieldset>
          @if (canUpdate()) {
            <button type="button" class="btn-grad mini" [disabled]="busy()" (click)="saveCfg()">Guardar configuración</button>
          } @else {
            <p class="muted">Solo lectura: tu rol no tiene el permiso para editar agentes.</p>
          }
        </section>
      }
    } @else {
      <p class="muted">Agente no encontrado.</p>
    }
  `,
  styles: `
    .crumbs { display: flex; gap: 8px; font-size: 12.5px; color: var(--muted); margin-bottom: 14px; }
    .crumbs a:hover { color: var(--accent-text); }
    .crumbs b { color: var(--text); }
    .hd { display: flex; align-items: center; gap: 14px; margin-bottom: 14px; }
    .hd > div { flex: 1; }
    .ini { width: 52px; height: 52px; border-radius: 8px; display: grid; place-items: center; font-size: 24px; font-weight: 700; background: var(--jan-brand-navy); color: var(--jan-brand-gold); }
    h1 { margin: 0; font: 700 var(--jan-type-page)/1.14 var(--jan-font); letter-spacing: -.035em; display: flex; align-items: center; gap: 8px; }
    .hd p { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
    .mini { height: 34px; padding: 0 14px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; border-radius: 8px; white-space: nowrap; }
    .tabs { display: flex; gap: 22px; margin-bottom: 18px; border-bottom: 1px solid var(--line); }
    .tabs button { display: flex; align-items: center; gap: 8px; padding: 10px 2px; margin-bottom: -1px; border: 0; background: none; font: inherit; font-size: 13px; color: var(--muted); border-bottom: 2px solid transparent; cursor: pointer; }
    .tabs button small { font-size: 11px; opacity: .7; }
    .tabs button:hover { color: var(--text); }
    .tabs button.on { color: var(--text); font-weight: 600; border-bottom-color: var(--accent-text); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .card.wide { grid-column: 1 / -1; }
    .desc { margin: 0 0 14px; font-size: 16px; line-height: 1.5; color: var(--jan-text); }
    dl.row { display: flex; flex-wrap: wrap; gap: 10px 32px; }
    dl.row > div { display: flex; flex-direction: column; gap: 2px; }
    dl.row dt { font-size: var(--jan-type-caption); }
    .card { padding: 16px 18px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); }
    .card .tag { margin: 0 6px 6px 0; }
    h3 { margin: 0 0 12px; font-size: 14px; display: flex; justify-content: space-between; align-items: center; }
    h3.mt { margin-top: 18px; }
    dl { margin: 0; display: grid; grid-template-columns: 190px 1fr; gap: 8px; font-size: 13px; }
    dt { color: var(--muted); }
    dd { margin: 0; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .kpis div { padding: 10px; border-radius: 8px; background: var(--bg-1); }
    .kpis b { display: block; font-size: 20px; }
    .kpis b.ok { color: var(--ok-text); }
    .kpis small { font-size: 11px; color: var(--muted); }
    .lnk { font-size: 12px; font-weight: 400; color: var(--accent-text); display: inline-flex; gap: 4px; align-items: center; }
    .muted { color: var(--muted); font-size: 12.5px; }
    .hint { margin: 0 0 12px; font-size: 12.5px; color: var(--muted); }
    .hint a { color: var(--accent-text); text-decoration: underline; }
    /* Tabla estándar del portal (misma que Políticas de acceso) */
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow-x: auto; }
    .tr { display: grid; grid-template-columns: 80px 1.4fr 150px 140px 200px 170px; gap: 12px; padding: 11px 16px; border-bottom: 1px solid var(--line); align-items: center; font-size: 13px; min-width: 860px; }
    .tr:last-child { border-bottom: 0; }
    .tr:not(.th):not(.empty):hover { background: rgba(var(--accent-rgb), .05); }
    .tr.off { opacity: .6; }
    .th { font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
    .st { font-size: 12px; color: var(--muted); }
    .st.on { color: var(--ok); }
    .tag.dim { color: var(--muted); background: var(--jan-surface-alt); border-color: var(--jan-border); }
    .small { font-size: 12px; }
    .acts { display: flex; justify-content: flex-end; }
    .acts .btn-ghost { height: 28px; padding: 0 10px; font-size: 12px; display: inline-flex; align-items: center; }
    .tr.empty { display: block; min-width: 0; color: var(--muted); }
    button.lnk { border: 0; background: none; cursor: pointer; font: inherit; font-size: 12px; }
    .msg { margin: 0 0 12px; padding: 8px 12px; border-radius: 8px; font-size: 12.5px; background: rgba(var(--accent-rgb), .08); }
    .msg.err { color: var(--danger, #b42318); background: rgba(180, 35, 24, .08); }
    .toolbar { display: flex; gap: 8px; margin-bottom: 10px; }
    .toolbar input, .toolbar select, .row-f select, .cfg select { height: 34px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--panel); color: var(--text); font: inherit; font-size: 13px; }
    .toolbar input { flex: 1; max-width: 320px; }
    .row-f { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .mt { margin-top: 14px; }
    .tr.adm { grid-template-columns: 80px 1.6fr 200px 140px; min-width: 560px; }
    .acts .btn-ghost[disabled] { opacity: .5; cursor: default; }
    .cfg { max-width: 560px; display: flex; flex-direction: column; gap: 12px; }
    .cfg label { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: var(--muted); }
    .cfg fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; display: flex; flex-wrap: wrap; gap: 8px 16px; }
    .cfg legend { font-size: 12.5px; color: var(--muted); padding: 0 4px; }
    .cfg label.chk { flex-direction: row; align-items: center; gap: 6px; color: var(--text); }
    .cfg .btn-grad { align-self: flex-start; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } .hd { flex-wrap: wrap; } }
  `,
})
export class AgentDetail {
  private readonly auth = inject(AuthService);
  private readonly store = inject(GovernanceStore);
  protected readonly dlg = viewChild.required(ConfirmDialog);
  readonly code = input<string>('');
  /** ?tab=resumen|habilidades|consumo|administracion|configuracion (empresas = consumo, enlaces antiguos). */
  readonly tabParam = input<string>('', { alias: 'tab' });
  protected readonly tab = signal<Tab>('resumen');
  protected readonly busy = signal(false);
  protected readonly msg = signal('');
  protected readonly msgErr = signal(false);
  protected readonly q = signal('');
  protected readonly consFilter = signal<'' | 'on' | 'off'>('');
  protected readonly ownerSel = signal('');
  protected readonly addSel = signal('');
  protected readonly addScope = signal<Scope>('READ');
  protected readonly cfgEnv = signal('');
  protected readonly cfgCh = signal<string[]>([]);
  protected readonly envs = ['', 'Desarrollo', 'QA', 'Producción'];
  protected readonly channelOpts = Object.values(CHANNEL_ES);
  protected readonly scopes: { v: Scope; l: string }[] = [
    { v: 'FULL', l: 'Completa' }, { v: 'OPERATE', l: 'Operar' }, { v: 'READ', l: 'Solo lectura' },
  ];
  protected readonly isSuper = computed(() => this.auth.user()?.role === 'SUPERADMIN');
  protected readonly canUpdate = computed(() => this.auth.can('agents.update'));
  protected readonly canConsumo = computed(() => this.auth.can('agents.update') || this.auth.can('companies.manage'));
  protected readonly consumoRows = computed(() => {
    const a = this.agent();
    const q = this.q().trim().toLowerCase();
    const f = this.consFilter();
    return this.companies().filter((c) => {
      const on = !!a?.companies.includes(c.code);
      if (f === 'on' && !on) return false;
      if (f === 'off' && on) return false;
      return !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || (c.ref ?? '').toLowerCase().includes(q);
    });
  });
  protected readonly adminCandidates = computed(() => {
    const taken = new Set((this.agent()?.adminCompanies ?? []).map((x) => x.code));
    return this.companies().filter((c) => !taken.has(c.code));
  });
  protected readonly adminSummary = computed(() => {
    const list = this.agent()?.adminCompanies ?? [];
    return list.length ? list.map((x) => `${companyName(x.code)} (${this.scopeLabel(x.scope)})`).join(', ') : 'Sin registrar (roles del portal)';
  });
  protected readonly agent = computed(() => agentByCode(this.code()));
  protected readonly companyName = companyName;
  protected readonly companies = computed(() => COMPANIES());
  protected readonly hasConsole = computed(() => CONSOLAS.has(this.code()));
  protected readonly access = computed(() => this.auth.agentAccess(this.code()));
  protected readonly canOpen = computed(() => this.access().allowed);
  protected readonly activeSkills = computed(() => this.agent()?.skills.filter((s) => s.status === 'Activa').length ?? 0);

  constructor() {
    effect(() => {
      const t = this.tabParam();
      if (t === 'empresas') this.tab.set('consumo');
      else if ((TABS as string[]).includes(t)) this.tab.set(t as Tab);
    });
    // Formularios de propietaria y configuración se rellenan con el valor real del agente.
    effect(() => {
      const a = this.agent();
      this.ownerSel.set(a?.ownerCompany ?? '');
      this.cfgEnv.set(a?.environment ?? '');
      this.cfgCh.set([...(a?.channels ?? [])]);
    });
  }

  protected scopeLabel(s: string) {
    return this.scopes.find((x) => x.v === s)?.l ?? s;
  }

  protected refOf(code: string) {
    return this.companies().find((c) => c.code === code)?.ref ?? '—';
  }

  protected toggleCh(ch: string) {
    this.cfgCh.update((l) => (l.includes(ch) ? l.filter((x) => x !== ch) : [...l, ch]));
  }

  private async run(op: () => Promise<{ ok: boolean; reason?: string }>, okMsg: string) {
    this.busy.set(true);
    this.msg.set('');
    try {
      const r = await op();
      this.msgErr.set(!r.ok);
      this.msg.set(r.ok ? okMsg : r.reason ?? 'No se pudo guardar.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggleConsumo(companyCode: string, name: string, on: boolean) {
    const a = this.agent();
    if (!a) return;
    if (on) {
      const ok = await this.dlg().ask({
        title: 'Retirar consumo', message: `¿Retirar el consumo de ${a.name} en ${name}?`,
        detail: 'Sus usuarios dejarán de poder usarlo y se deshabilitan sus habilidades en esa empresa. La administración no cambia.',
        confirmLabel: 'Retirar consumo', danger: true,
      });
      if (!ok) return;
    }
    void this.run(() => this.store.toggleAgentCompany(a.code, companyCode), on ? `Consumo retirado en ${name}.` : `Consumo habilitado en ${name}.`);
  }

  protected saveOwner() {
    const a = this.agent();
    if (a) void this.run(() => this.store.setOwnerCompany(a.code, this.ownerSel()), 'Empresa propietaria guardada.');
  }

  protected addAdmin() {
    const a = this.agent();
    const c = this.addSel();
    if (!a || !c) return;
    void this.run(() => this.store.setAdminCompany(a.code, c, this.addScope()), `Administración asignada a ${companyName(c)}.`)
      .then(() => this.addSel.set(''));
  }

  protected setScope(companyCode: string, scope: Scope) {
    const a = this.agent();
    if (a) void this.run(() => this.store.setAdminCompany(a.code, companyCode, scope), `Alcance actualizado: ${this.scopeLabel(scope)}.`);
  }

  protected async removeAdmin(companyCode: string) {
    const a = this.agent();
    if (!a) return;
    const ok = await this.dlg().ask({
      title: 'Retirar administración', message: `¿Retirar a ${companyName(companyCode)} como administradora de ${a.name}?`,
      detail: 'El consumo no cambia.', confirmLabel: 'Retirar', danger: true,
    });
    if (!ok) return;
    void this.run(() => this.store.removeAdminCompany(a.code, companyCode), 'Administradora retirada.');
  }

  protected saveCfg() {
    const a = this.agent();
    if (!a) return;
    void this.run(() => this.store.updateAgent(a.code, {
      name: a.name, tagline: a.tagline, kind: a.kind, mode: a.mode, environment: this.cfgEnv(), channels: this.cfgCh(),
    }), 'Configuración guardada.');
  }

  protected skillsIn(company: string) {
    return this.agent()?.skills.filter((s) => s.status === 'Activa' && s.companies.includes(company)).length ?? 0;
  }
}
