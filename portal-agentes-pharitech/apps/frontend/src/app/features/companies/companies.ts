import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from '../config/governance.store';

@Component({
  selector: 'ph-companies',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  template: `
    <div class="head">
      <div>
        <h1 class="page-title">Empresas</h1>
        <p class="page-sub">
          Empresas del grupo. La empresa de un usuario de bot viene del autenticador, nunca del mensaje.
          Habilitar un agente aquí lo pone <b>disponible</b>; quién lo usa lo definen las <a routerLink="/politicas">políticas de acceso</a>.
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
        <p class="hint">La empresa se crea <b>activa y sin agentes habilitados</b>. El par fuente + ID externo debe ser único.</p>
        @if (msg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
        <button class="btn-grad small" type="submit">Crear empresa</button>
      </form>
    }

    <div class="grid-co">
      @for (c of companies; track c.code) {
        <article class="co" [class.off]="c.status !== 'Activa'">
          <header>
            <span class="ico"><ph-icon name="building" [size]="20" /></span>
            <div>
              <h3>{{ c.name }}</h3>
              <small class="mono"><span class="idref" [title]="'UUID: ' + c.id">{{ c.ref }}</span> {{ c.code }}
                @if (pendingSource(c.source)) { <span class="src-pending" title="Aún no se ha cruzado esta empresa con la fuente maestra (ERP / Buk).">Pendiente de validar con la fuente maestra</span> }
                @else { · {{ c.source }}:{{ c.externalId }} }
              </small>
            </div>
            <span class="tag" [class]="c.status === 'Activa' ? 'tag tone-green' : 'tag tone-red'">{{ c.status }}</span>
          </header>

          <div class="nums">
            <span><b>{{ store.peopleInCompany(c.code) }}</b> usuarios</span>
            <span><b>{{ agentsOn(c.code) }}</b> agentes habilitados</span>
          </div>

          <div class="agents">
            @for (a of agents; track a.code) {
              @let on = a.companies.includes(c.code);
              <div class="ag-row">
                <span class="ag-name">
                  <a [routerLink]="['/agentes', a.code, 'ficha']" [queryParams]="{ tab: 'empresas' }">{{ a.name }}</a>
                  @if (a.status !== 'Activo') { <span class="tag tone-orange susp-tag">Suspendido</span> }
                </span>
                <small [title]="'Habilidades activas del agente habilitadas en esta empresa (de ' + a.skills.length + ' que tiene el agente)'">{{ on ? skillsOn(a.code, c.code) + ' de ' + a.skills.length + ' habilitadas en esta empresa' : a.skills.length + ' habilidades del agente' }}</small>
                @if (canEnable()) {
                  <button type="button" class="sw" [class.on]="on" (click)="toggleAgent(a, c)" [disabled]="busy() || (c.status !== 'Activa' && !on)"
                    [attr.aria-label]="(on ? 'Retirar ' : 'Habilitar ') + a.name + ' en ' + c.name">
                    <i></i>{{ on ? 'Habilitado' : 'No habilitado' }}
                  </button>
                } @else {
                  <span class="tag" [class]="on ? 'tag tone-green' : 'tag dim'">{{ on ? 'Habilitado' : 'No habilitado' }}</span>
                }
                @if (a.status !== 'Activo') {
                  <p class="susp-warn" role="status">Agente suspendido: no dará servicio hasta reactivarlo{{ on ? '' : ' (aunque lo habilites aquí)' }}.</p>
                }
              </div>
            }
          </div>

          @if (canCreate() || canDelete()) {
            <footer>
              @if (canCreate()) {
                @if (c.status === 'Activa') {
                  <button class="btn-ghost" type="button" [disabled]="busy()" (click)="suspendCompany(c.code, c.name)">Suspender empresa</button>
                } @else {
                  <button class="btn-ghost" type="button" [disabled]="busy()" (click)="run(store.setCompanyStatus(c.code, 'Activa'), 'Empresa ' + c.name + ' reactivada.')">Reactivar</button>
                }
              }
              @if (canDelete()) {
                <button class="btn-ghost danger" type="button" (click)="remove(c.code, c.name)">Eliminar</button>
              }
            </footer>
          }
        </article>
      }
    </div>
    <ph-confirm-dialog />
    @if (delMsg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
    <p class="note">
      Una empresa <b>suspendida</b> bloquea el acceso de sus usuarios a todos los agentes. Al retirar un agente de una empresa,
      sus habilidades también dejan de estar habilitadas allí. <b>Eliminar</b> es definitivo y solo se permite si no tiene
      usuarios, agentes habilitados ni políticas propias. Es la única acción definitiva: los agentes y las habilidades se archivan, no se borran.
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
    .msg { margin: 0 0 10px; font-size: 12.5px; color: var(--ok-text); }
    .msg.err { color: var(--bad-text); }
    .grid-co { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 16px; }
    .co { padding: 18px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); display: flex; flex-direction: column; gap: 14px; }
    .co.off { opacity: .65; border-style: dashed; }
    header { display: flex; align-items: center; gap: 12px; }
    header > div { flex: 1; min-width: 0; }
    h3 { margin: 0; font-size: 16px; }
    header small { color: var(--muted); font-size: 10.5px; }
    .ico { width: 40px; height: 40px; border-radius: 8px; display: grid; place-items: center; background: var(--navy); color: var(--accent-text); flex: none; }
    .nums { display: flex; gap: 16px; font-size: 12px; color: var(--muted); }
    .nums b { color: var(--text); font-size: 14px; }
    .agents { display: flex; flex-direction: column; gap: 6px; }
    .ag-row { display: grid; grid-template-columns: 1fr auto auto; gap: 10px; align-items: center; font-size: 13px; padding: 6px 0; border-top: 1px solid var(--line); }
    .ag-row a:hover { color: var(--accent-text); }
    .ag-name { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .susp-tag { font-size: 10.5px; }
    .susp-warn { grid-column: 1 / -1; margin: 0; padding: 6px 9px; border-radius: 6px; font-size: 11.5px; color: var(--warn-text, var(--warn)); background: color-mix(in srgb, var(--warn) 12%, transparent); border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent); }
    .src-pending { display: inline-block; margin-left: 4px; padding: 1px 8px; border-radius: 999px; font-size: 10.5px; font-family: inherit; color: var(--warn-text, var(--warn)); background: color-mix(in srgb, var(--warn) 14%, transparent); border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent); }
    .ag-row small { font-size: 11px; color: var(--muted); }
    .sw { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px; border-radius: 999px; font-size: 11.5px; border: 1px solid var(--line-strong); background: var(--bg-1); color: var(--muted); }
    .sw i { width: 22px; height: 12px; border-radius: 999px; background: var(--jan-border); position: relative; }
    .sw i::after { content: ''; position: absolute; left: 2px; top: 2px; width: 8px; height: 8px; border-radius: 50%; background: var(--text-2); transition: left .15s; }
    .sw.on { color: var(--ok-text); border-color: color-mix(in srgb, var(--jan-success-text) 45%, transparent); }
    .sw.on i { background: color-mix(in srgb, var(--jan-success-text) 45%, transparent); }
    .sw.on i::after { left: 12px; background: var(--ok-text); }
    .sw:disabled { opacity: .5; cursor: not-allowed; }
    .tag.dim { color: var(--muted); background: var(--jan-surface-alt); border-color: var(--jan-border); }
    footer { margin-top: auto; display: flex; gap: 8px; }
    .btn-ghost.danger { color: var(--bad-text); border-color: color-mix(in srgb, var(--jan-danger-text) 35%, transparent); }
    .btn-ghost.danger:hover { background: var(--jan-danger-bg); }
    .msg { margin: 10px 0 0; font-size: 12.5px; color: var(--ok-text); }
    .msg.err { color: var(--bad-text); }
    .note { margin-top: 14px; font-size: 12px; color: var(--muted); }
    .note b { color: var(--text); }

    @media (max-width: 640px) {
      .head { flex-direction: column; align-items: stretch; }
      .grid { grid-template-columns: 1fr; }
      .grid-co { grid-template-columns: 1fr; }
      .ag-row { grid-template-columns: 1fr; gap: 4px; text-align: left; }
      .ag-row .sw, .ag-row .tag { justify-self: start; }
      footer { flex-direction: column; }
    }
  `,
})
export class Companies {
  protected readonly store = inject(GovernanceStore);
  private readonly auth = inject(AuthService);
  protected get companies() { return COMPANIES(); }
  protected get agents() { return AGENTS(); }
  protected readonly canCreate = computed(() => this.auth.can('companies.manage'));
  protected readonly canEnable = computed(() => this.auth.can(['companies.manage', 'agents.update']));
  protected readonly canDelete = computed(() => this.auth.can('companies.delete'));
  protected readonly delMsg = signal<{ ok: boolean; text: string } | null>(null);

  protected readonly busy = signal(false);

  /** Toda acción va a la base; se muestra el error del servidor si lo hay. */
  protected async run(op: Promise<{ ok: true } | { ok: false; reason: string }>, okText?: string) {
    this.busy.set(true);
    const r = await op;
    this.busy.set(false);
    this.delMsg.set(r.ok ? (okText ? { ok: true, text: okText } : null) : { ok: false, text: r.reason });
  }

  protected readonly dlg = viewChild.required(ConfirmDialog);

  /** La fuente aún no se validó: se muestra una etiqueta legible, nunca el marcador técnico. */
  protected pendingSource(source: string) { return !source || source.toUpperCase().includes('PENDIENTE'); }

  protected async remove(code: string, name: string) {
    const users = this.store.peopleInCompany(code);
    const ok = await this.dlg().ask({
      title: 'Eliminar empresa',
      message: `Vas a eliminar la empresa «${name}» (${code}).`,
      detail: `Acción irreversible: es la única acción definitiva del portal (agentes y habilidades se archivan, no se borran). ${users ? `Hoy tiene ${users} usuario(s): el servidor la rechazará mientras existan.` : 'Solo se permite si no tiene usuarios, agentes habilitados ni políticas.'}`,
      confirmLabel: 'Eliminar definitivamente',
      danger: true,
      requireText: name,
    });
    if (!ok) return;
    await this.run(this.store.deleteCompany(code), `Empresa «${name}» eliminada.`);
  }

  protected async suspendCompany(code: string, name: string) {
    const users = this.store.peopleInCompany(code);
    const ok = await this.dlg().ask({
      title: 'Suspender empresa',
      message: `¿Suspender «${name}»? Sus usuarios dejan de poder usar todos los agentes.`,
      detail: `Usuarios afectados: ${users}. Es reversible: se reactiva desde esta misma tarjeta.`,
      confirmLabel: 'Suspender empresa',
      danger: true,
    });
    if (ok) await this.run(this.store.setCompanyStatus(code, 'Suspendida'), `Empresa ${name} suspendida (${users} usuario(s) afectados).`);
  }

  /** Habilitar es inmediato (con aviso si el agente está suspendido); retirar pide confirmación. */
  protected async toggleAgent(a: { code: string; name: string; status: string; skills: unknown[] }, c: { code: string; name: string }) {
    const on = AGENTS().find((x) => x.code === a.code)?.companies.includes(c.code) ?? false;
    if (on) {
      const n = this.skillsOn(a.code, c.code);
      const ok = await this.dlg().ask({
        title: 'Retirar agente de la empresa',
        message: `¿Retirar a ${a.name} de «${c.name}»?`,
        detail: `Los ${this.store.peopleInCompany(c.code)} usuario(s) de la empresa dejan de poder usarlo y sus ${n} habilidad(es) habilitadas allí se deshabilitan.`,
        confirmLabel: 'Retirar agente',
        danger: true,
      });
      if (!ok) return;
    }
    await this.run(
      this.store.toggleAgentCompany(a.code, c.code),
      !on && a.status !== 'Activo' ? `${a.name} habilitado en ${c.name}. Agente suspendido: no dará servicio hasta reactivarlo.` : undefined,
    );
  }

  protected agentsOn(code: string) {
    return AGENTS().filter((a) => a.companies.includes(code)).length;
  }
  protected skillsOn(agent: string, company: string) {
    return AGENTS().find((a) => a.code === agent)?.skills.filter((s) => s.status === 'Activa' && s.companies.includes(company)).length ?? 0;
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
    const auto = this.fName().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (!this.fCode() || this.fCode() === auto) this.fCode.set(v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10));
    this.fName.set(v);
  }
  protected async create() {
    this.busy.set(true);
    const r = await this.store.addCompany({ name: this.fName(), code: this.fCode(), externalId: this.fExt(), source: this.fSource() });
    this.busy.set(false);
    if (!r.ok) return this.msg.set({ ok: false, text: r.reason });
    this.msg.set({ ok: true, text: `Empresa «${this.fName()}» creada. Habilita sus agentes en la tarjeta.` });
    this.fName.set(''); this.fCode.set(''); this.fExt.set(''); this.fSource.set('');
  }
}
