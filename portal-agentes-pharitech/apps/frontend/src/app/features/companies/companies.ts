import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from '../config/governance.store';
import { companyStats, pendingSource } from './company-stats';

const PAGE = 12;

/**
 * Empresas: KPIs, búsqueda, filtros, vista tarjetas/tabla y paginación.
 * La tarjeta NO lista agentes ni tiene interruptores: solo indicadores (consumo, administración, usuarios)
 * y «Gestionar empresa», que abre la ficha /empresas/:code. Así la altura no depende de cuántos agentes tenga.
 */
@Component({
  selector: 'ph-companies',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  template: `
    <div class="head">
      <div>
        <h1 class="page-title">Empresas</h1>
        <p class="page-sub">
          Empresas del grupo. <b>Consumo</b>: sus usuarios pueden usar el agente. <b>Administración</b>: puede gestionarlo.
          Son permisos distintos; quién lo usa en concreto lo definen las <a routerLink="/politicas">políticas de acceso</a>.
        </p>
      </div>
      @if (canCreate()) {
        <button class="btn-grad small" type="button" (click)="toggleForm()">{{ showForm() ? 'Cancelar' : '+ Nueva empresa' }}</button>
      }
    </div>

    @if (showForm()) {
      <form class="form" (ngSubmit)="create()">
        <div class="grid">
          <label>Nombre<input class="input" name="n" [ngModel]="fName()" (ngModelChange)="setName($event)" placeholder="Ej.: Vigía Carga" /></label>
          <label>Código interno<input class="input mono" name="c" [ngModel]="fCode()" (ngModelChange)="fCode.set($event)" placeholder="VCARGA" /></label>
          <label>ID externo (fuente maestra)<input class="input mono" name="e" [ngModel]="fExt()" (ngModelChange)="fExt.set($event)" placeholder="NIT o código del ERP" /></label>
          <label>Fuente<input class="input" name="s" [ngModel]="fSource()" (ngModelChange)="fSource.set($event)" placeholder="Ej.: BUK, ERP, RUES" /></label>
        </div>
        <p class="hint">La empresa se crea <b>activa, sin consumo y sin administración de agentes</b>. El par fuente + ID externo debe ser único.</p>
        @if (msg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
        <button class="btn-grad small" type="submit" [disabled]="busy()">Crear empresa</button>
      </form>
    }

    <section class="kpis" aria-label="Resumen de empresas">
      <div><b>{{ kpis().total }}</b><small>empresas</small></div>
      <div><b class="ok">{{ kpis().activas }}</b><small>activas</small></div>
      <div><b class="bad">{{ kpis().suspendidas }}</b><small>suspendidas</small></div>
      <div><b>{{ kpis().consumen }}</b><small>consumen algún agente</small></div>
      <div><b>{{ kpis().administran }}</b><small>administran algún agente</small></div>
      <div><b class="warn">{{ kpis().pendientes }}</b><small>sin validar con fuente maestra</small></div>
    </section>

    <div class="toolbar">
      <input class="input" type="search" placeholder="Buscar por nombre, código, EMP o ID externo…" [ngModel]="q()" (ngModelChange)="q.set($event); page.set(0)" aria-label="Buscar empresa" />
      <select class="input" [ngModel]="fStatus()" (ngModelChange)="fStatus.set($event); page.set(0)" aria-label="Estado">
        <option value="">Todos los estados</option><option value="Activa">Activas</option><option value="Suspendida">Suspendidas</option>
      </select>
      <select class="input" [ngModel]="fRel()" (ngModelChange)="fRel.set($event); page.set(0)" aria-label="Relación con agentes">
        <option value="">Toda relación</option><option value="consumo">Con consumo</option><option value="admin">Con administración</option><option value="ninguna">Sin agentes</option>
      </select>
      <div class="views" role="group" aria-label="Vista">
        <button type="button" [class.on]="view() === 'cards'" (click)="view.set('cards')">Tarjetas</button>
        <button type="button" [class.on]="view() === 'table'" (click)="view.set('table')">Tabla</button>
      </div>
    </div>

    @if (!loaded()) {
      <p class="state">Cargando empresas…</p>
    } @else if (!rows().length) {
      <p class="state">{{ companies().length ? 'Ninguna empresa coincide con la búsqueda o los filtros.' : 'Aún no hay empresas registradas.' }}</p>
    } @else if (view() === 'cards') {
      <div class="grid-co">
        @for (c of pageRows(); track c.code) {
          @let s = stats(c.code);
          <article class="co" [class.off]="c.status !== 'Activa'" [attr.data-company]="c.code">
            <header>
              <span class="ico" aria-hidden="true">{{ initials(c.name) }}</span>
              <div class="tt">
                <h3 [title]="c.name">{{ c.name }}</h3>
                <small class="mono"><span class="idref" [title]="'UUID: ' + c.id">{{ c.ref }}</span> {{ c.code }}</small>
              </div>
              <span class="tag" [class]="c.status === 'Activa' ? 'tag tone-green' : 'tag tone-red'">{{ c.status }}</span>
              @if (hasMenu()) {
                <div class="menu-w">
                  <button type="button" class="kebab" [attr.aria-label]="'Acciones de ' + c.name" aria-haspopup="menu" [attr.aria-expanded]="menu() === c.code" (click)="toggleMenu(c.code)">⋮</button>
                  @if (menu() === c.code) {
                    <div class="menu" role="menu">
                      <button type="button" role="menuitem" (click)="open(c.code, 'configuracion')">Editar información</button>
                      @if (canCreate()) {
                        @if (c.status === 'Activa') { <button type="button" role="menuitem" (click)="suspendCompany(c.code, c.name)">Suspender</button> }
                        @else { <button type="button" role="menuitem" (click)="reactivate(c.code, c.name)">Reactivar</button> }
                      }
                      @if (canDelete()) { <button type="button" role="menuitem" class="danger" (click)="remove(c.code, c.name)">Eliminar</button> }
                    </div>
                  }
                </div>
              }
            </header>
            <p class="src">
              @if (pendingSource(c.source)) { <span class="src-pending" title="Aún no se ha cruzado con la fuente maestra (ERP / Buk).">Pendiente de validar con la fuente maestra</span> }
              @else { <span class="src-ok" title="Fuente maestra">{{ c.source }} · {{ c.externalId }}</span> }
            </p>
            <div class="nums">
              <div><b>{{ s.consumo }}</b><small>agentes en consumo</small></div>
              <div><b>{{ s.admin }}</b><small>agentes administrados</small></div>
              <div><b>{{ s.usuarios }}</b><small>usuarios del portal</small></div>
            </div>
            <a class="btn-grad go" [routerLink]="['/empresas', c.code]">Gestionar empresa <ph-icon name="arrow" [size]="14" /></a>
          </article>
        }
      </div>
    } @else {
      <div class="table">
        <div class="tr th"><span>ID</span><span>Empresa</span><span>Código</span><span>Fuente maestra</span><span>Estado</span><span>Consumo</span><span>Administra</span><span>Usuarios</span><span></span></div>
        @for (c of pageRows(); track c.code) {
          @let s = stats(c.code);
          <div class="tr" [class.off]="c.status !== 'Activa'">
            <span class="mono">{{ c.ref }}</span>
            <span><b>{{ c.name }}</b></span>
            <span class="mono">{{ c.code }}</span>
            <span>@if (pendingSource(c.source)) { <span class="src-pending">Pendiente</span> } @else { {{ c.source }} · {{ c.externalId }} }</span>
            <span><span class="tag" [class]="c.status === 'Activa' ? 'tag tone-green' : 'tag tone-red'">{{ c.status }}</span></span>
            <span>{{ s.consumo }}</span><span>{{ s.admin }}</span><span>{{ s.usuarios }}</span>
            <span class="acts"><a class="btn-ghost" [routerLink]="['/empresas', c.code]">Gestionar</a></span>
          </div>
        }
      </div>
    }

    @if (pages() > 1) {
      <nav class="pager" aria-label="Paginación">
        <button type="button" class="btn-ghost" [disabled]="page() === 0" (click)="page.set(page() - 1)">Anterior</button>
        <span>Página {{ page() + 1 }} de {{ pages() }} · {{ rows().length }} empresas</span>
        <button type="button" class="btn-ghost" [disabled]="page() >= pages() - 1" (click)="page.set(page() + 1)">Siguiente</button>
      </nav>
    }

    <ph-confirm-dialog />
    @if (delMsg(); as m) { <p class="msg" [class.err]="!m.ok" role="status">{{ m.text }}</p> }
    <p class="note">
      Una empresa <b>suspendida</b> bloquea el acceso de sus usuarios a todos los agentes. <b>Eliminar</b> es definitivo y solo se
      permite si no tiene usuarios, agentes en consumo ni políticas propias.
    </p>
  `,
  styles: `
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
    .page-sub b { color: var(--text); }
    .page-sub a, .note a { color: var(--accent-text); text-decoration: underline; }
    .btn-grad.small { padding: 8px 16px; font-size: 13px; white-space: nowrap; }
    .form { padding: 16px; margin-bottom: 16px; border-radius: 8px; background: var(--panel); border: 1px solid rgba(var(--accent-rgb), .4); }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 10px; }
    .grid label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); }
    .hint { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }
    .hint b { color: var(--amber); }
    .msg { margin: 10px 0; font-size: 12.5px; color: var(--ok-text); }
    .msg.err { color: var(--bad-text); }
    .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px; margin: 4px 0 14px; }
    .kpis div { padding: 12px 14px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); }
    .kpis b { display: block; font-size: 22px; }
    .kpis b.ok { color: var(--ok-text); } .kpis b.bad { color: var(--bad-text); } .kpis b.warn { color: var(--warn-text, var(--warn)); }
    .kpis small { font-size: 11.5px; color: var(--muted); }
    .toolbar { display: flex; gap: 8px; align-items: center; margin-bottom: 14px; flex-wrap: wrap; }
    .toolbar input { flex: 1; min-width: 240px; max-width: 420px; }
    .toolbar .input { height: 36px; }
    .views { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; margin-left: auto; }
    .views button { border: 0; background: var(--panel); color: var(--muted); padding: 0 12px; height: 34px; font: inherit; font-size: 12.5px; cursor: pointer; }
    .views button.on { background: rgba(var(--accent-rgb), .12); color: var(--text); font-weight: 600; }
    .state { padding: 28px; text-align: center; color: var(--muted); border: 1px dashed var(--line); border-radius: 8px; }
    .grid-co { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; align-items: stretch; }
    /* Altura fija: no depende del número de agentes (no hay listas dentro de la tarjeta). */
    .co { height: 250px; padding: 16px 18px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; }
    .co.off { opacity: .7; border-style: dashed; }
    header { display: flex; align-items: center; gap: 10px; }
    .tt { flex: 1; min-width: 0; }
    h3 { margin: 0; font-size: 15.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    header small { color: var(--muted); font-size: 10.5px; }
    .ico { width: 40px; height: 40px; border-radius: 8px; display: grid; place-items: center; flex: none; font-weight: 700; font-size: 14px; background: var(--jan-brand-navy, var(--navy)); color: var(--jan-brand-gold, var(--accent-text)); }
    .src { margin: 0; font-size: 11.5px; min-height: 20px; }
    .src-ok { color: var(--muted); }
    .src-pending { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 10.5px; color: var(--warn-text, var(--warn)); background: color-mix(in srgb, var(--warn) 14%, transparent); border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent); }
    .nums { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .nums div { padding: 8px 10px; border-radius: 8px; background: var(--bg-1); }
    .nums b { display: block; font-size: 18px; }
    .nums small { font-size: 10.5px; color: var(--muted); }
    .go { margin-top: auto; height: 36px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 13px; border-radius: 8px; }
    .menu-w { position: relative; }
    .kebab { width: 30px; height: 30px; border-radius: 8px; border: 1px solid var(--line); background: var(--panel); color: var(--text); cursor: pointer; font-size: 16px; line-height: 1; }
    .menu { position: absolute; right: 0; top: 34px; z-index: 5; min-width: 180px; padding: 6px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); box-shadow: 0 8px 24px rgba(0,0,0,.18); display: flex; flex-direction: column; }
    .menu button { text-align: left; border: 0; background: none; padding: 8px 10px; border-radius: 6px; font: inherit; font-size: 13px; color: var(--text); cursor: pointer; }
    .menu button:hover { background: rgba(var(--accent-rgb), .08); }
    .menu button.danger { color: var(--bad-text); }
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow-x: auto; }
    .tr { display: grid; grid-template-columns: 80px 1.5fr 110px 1.2fr 110px 80px 90px 80px 110px; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--line); align-items: center; font-size: 13px; min-width: 960px; }
    .tr:last-child { border-bottom: 0; }
    .tr.off { opacity: .7; }
    .th { font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
    .acts { display: flex; justify-content: flex-end; }
    .acts .btn-ghost { height: 28px; padding: 0 10px; font-size: 12px; display: inline-flex; align-items: center; }
    .pager { display: flex; justify-content: center; align-items: center; gap: 12px; margin-top: 14px; font-size: 12.5px; color: var(--muted); }
    .note { margin-top: 14px; font-size: 12px; color: var(--muted); }
    .note b { color: var(--text); }
    @media (max-width: 1100px) { .kpis { grid-template-columns: repeat(3, 1fr); } }
    @media (max-width: 640px) {
      .head { flex-direction: column; align-items: stretch; }
      .grid, .grid-co { grid-template-columns: 1fr; }
      .kpis { grid-template-columns: repeat(2, 1fr); }
      .views { margin-left: 0; }
    }
  `,
  host: { '(document:click)': 'closeMenu($event)' },
})
export class Companies {
  protected readonly store = inject(GovernanceStore);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly companies = computed(() => COMPANIES());
  protected readonly loaded = computed(() => this.store.fromApi() || COMPANIES().length > 0);
  protected readonly canCreate = computed(() => this.auth.can('companies.manage'));
  protected readonly canDelete = computed(() => this.auth.can('companies.delete'));
  protected readonly hasMenu = computed(() => this.canCreate() || this.canDelete());
  protected readonly delMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly busy = signal(false);
  protected readonly pendingSource = pendingSource;

  protected readonly q = signal('');
  protected readonly fStatus = signal('');
  protected readonly fRel = signal('');
  protected readonly view = signal<'cards' | 'table'>('cards');
  protected readonly page = signal(0);
  protected readonly menu = signal('');

  private readonly statsMap = computed(() => {
    const agents = AGENTS();
    return new Map(this.companies().map((c) => [c.code, companyStats(c.code, agents, this.store.peopleInCompany(c.code))]));
  });
  protected stats(code: string) {
    return this.statsMap().get(code) ?? { consumo: 0, admin: 0, usuarios: 0 };
  }

  protected readonly kpis = computed(() => {
    const list = this.companies();
    const m = this.statsMap();
    return {
      total: list.length,
      activas: list.filter((c) => c.status === 'Activa').length,
      suspendidas: list.filter((c) => c.status !== 'Activa').length,
      consumen: list.filter((c) => (m.get(c.code)?.consumo ?? 0) > 0).length,
      administran: list.filter((c) => (m.get(c.code)?.admin ?? 0) > 0).length,
      pendientes: list.filter((c) => pendingSource(c.source)).length,
    };
  });

  protected readonly rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    const st = this.fStatus();
    const rel = this.fRel();
    const m = this.statsMap();
    return this.companies().filter((c) => {
      if (st && c.status !== st) return false;
      const s = m.get(c.code);
      if (rel === 'consumo' && !s?.consumo) return false;
      if (rel === 'admin' && !s?.admin) return false;
      if (rel === 'ninguna' && (s?.consumo || s?.admin)) return false;
      return !q || [c.name, c.code, c.ref, c.externalId].some((v) => (v ?? '').toLowerCase().includes(q));
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / PAGE)));
  protected readonly pageRows = computed(() => {
    const p = Math.min(this.page(), this.pages() - 1);
    return this.rows().slice(p * PAGE, p * PAGE + PAGE);
  });

  protected initials(name: string) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  }

  protected toggleMenu(code: string) {
    this.menu.set(this.menu() === code ? '' : code);
  }
  protected closeMenu(ev: Event) {
    if (!(ev.target as HTMLElement | null)?.closest?.('.menu-w')) this.menu.set('');
  }
  protected open(code: string, tab: string) {
    this.menu.set('');
    void this.router.navigate(['/empresas', code], { queryParams: { tab } });
  }

  /** Toda acción va a la base; se muestra el error del servidor si lo hay. */
  protected async run(op: Promise<{ ok: true } | { ok: false; reason: string }>, okText?: string) {
    this.busy.set(true);
    const r = await op;
    this.busy.set(false);
    this.delMsg.set(r.ok ? (okText ? { ok: true, text: okText } : null) : { ok: false, text: r.reason });
  }

  protected readonly dlg = viewChild.required(ConfirmDialog);

  protected async remove(code: string, name: string) {
    this.menu.set('');
    const users = this.store.peopleInCompany(code);
    const ok = await this.dlg().ask({
      title: 'Eliminar empresa',
      message: `Vas a eliminar la empresa «${name}» (${code}).`,
      detail: `Acción irreversible. ${users ? `Hoy tiene ${users} usuario(s): el servidor la rechazará mientras existan.` : 'Solo se permite si no tiene usuarios, agentes en consumo ni políticas.'}`,
      confirmLabel: 'Eliminar definitivamente',
      danger: true,
      requireText: name,
    });
    if (!ok) return;
    await this.run(this.store.deleteCompany(code), `Empresa «${name}» eliminada.`);
  }

  protected async suspendCompany(code: string, name: string) {
    this.menu.set('');
    const users = this.store.peopleInCompany(code);
    const ok = await this.dlg().ask({
      title: 'Suspender empresa',
      message: `¿Suspender «${name}»? Sus usuarios dejan de poder usar todos los agentes.`,
      detail: `Usuarios del portal afectados: ${users}. Es reversible.`,
      confirmLabel: 'Suspender empresa',
      danger: true,
    });
    if (ok) await this.run(this.store.setCompanyStatus(code, 'Suspendida'), `Empresa ${name} suspendida.`);
  }

  protected async reactivate(code: string, name: string) {
    this.menu.set('');
    const ok = await this.dlg().ask({ title: 'Reactivar empresa', message: `¿Reactivar «${name}»?`, confirmLabel: 'Reactivar' });
    if (ok) await this.run(this.store.setCompanyStatus(code, 'Activa'), `Empresa ${name} reactivada.`);
  }

  protected readonly showForm = signal(false);
  protected readonly fName = signal('');
  protected readonly fCode = signal('');
  protected readonly fExt = signal('');
  protected readonly fSource = signal('');
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  protected toggleForm() {
    this.showForm.update((v) => !v);
    this.msg.set(null);
  }
  protected setName(v: string) {
    const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!this.fCode() || this.fCode() === norm(this.fName())) this.fCode.set(norm(v));
    this.fName.set(v);
  }
  protected async create() {
    this.busy.set(true);
    const r = await this.store.addCompany({ name: this.fName(), code: this.fCode(), externalId: this.fExt(), source: this.fSource() });
    this.busy.set(false);
    if (!r.ok) return this.msg.set({ ok: false, text: r.reason });
    this.msg.set({ ok: true, text: `Empresa «${this.fName()}» creada. Gestiónala desde su tarjeta.` });
    this.fName.set(''); this.fCode.set(''); this.fExt.set(''); this.fSource.set('');
  }
}
