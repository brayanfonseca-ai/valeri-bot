import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { COMPANIES, agentByCode, companyName } from '../../core/catalog';
import { Icon } from '../../shared/icon';
import { Skills } from '../skills/skills';
import { CONSOLAS } from './agent-switcher';

type Tab = 'resumen' | 'habilidades' | 'empresas';

/**
 * Ficha del agente en el Catálogo: Resumen · Habilidades · Disponibilidad por empresa.
 * "Abrir simulación" (la bandeja de conversaciones) vive aquí. La disponibilidad se edita en Empresas.
 * Rutas: /agentes/:code/ficha (y /agentes/:code para agentes sin bandeja). ?tab=habilidades|empresas
 */
@Component({
  selector: 'ph-agent-detail',
  imports: [RouterLink, Icon, Skills],
  template: `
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
        <button type="button" [class.on]="tab() === 'empresas'" (click)="tab.set('empresas')"><ph-icon name="building" [size]="15" /> Disponibilidad por empresa <small>{{ a.companies.length }}</small></button>
      </nav>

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
              <div><b>{{ a.companies.length }}</b><small>empresas habilitadas</small></div>
            </div>
            <h3 class="mt">Empresas habilitadas <a class="lnk" routerLink="/empresas">Editar en Empresas <ph-icon name="arrow" [size]="12" /></a></h3>
            @for (c of a.companies; track c) { <span class="tag tone-cyan">{{ companyName(c) }}</span> } @empty { <p class="muted">Ninguna. Se habilita en Empresas.</p> }
          </article>
        </section>
      }

      @if (tab() === 'habilidades') {
        <!-- Reutiliza la pantalla de Habilidades, fija en este agente -->
        <ph-skills [agente]="a.code" [fijo]="true" />
      }

      @if (tab() === 'empresas') {
        <p class="hint">Empresas donde {{ a.name }} está disponible. Para habilitarlo o retirarlo usa <a routerLink="/empresas">Empresas</a>.</p>
        <div class="table">
          <div class="tr th"><span>ID</span><span>Empresa</span><span>Estado de la empresa</span><span>{{ a.name }}</span><span>Habilitadas en la empresa</span><span></span></div>
          @for (c of companies(); track c.code) {
            @let on = a.companies.includes(c.code);
            <div class="tr" [class.off]="!on">
              <span class="mono">{{ c.ref }}</span>
              <span><b>{{ c.name }}</b></span>
              <span><span class="st" [class.on]="c.status === 'Activa'">● {{ c.status }}</span></span>
              <span><span class="tag" [class]="on ? 'tag tone-green' : 'tag dim'">{{ on ? 'Habilitado' : 'No habilitado' }}</span></span>
              <span class="small" [title]="'Habilidades activas del agente habilitadas en esta empresa, de ' + a.skills.length + ' que tiene el agente'">{{ on ? skillsIn(c.code) + ' de ' + a.skills.length + ' habilitadas en esta empresa' : '—' }}</span>
              <span class="acts"><a class="btn-ghost" routerLink="/empresas">Editar en Empresas</a></span>
            </div>
          } @empty {
            <div class="tr empty"><span>No hay empresas registradas.</span></div>
          }
        </div>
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
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } .hd { flex-wrap: wrap; } }
  `,
})
export class AgentDetail {
  private readonly auth = inject(AuthService);
  readonly code = input<string>('');
  /** ?tab=habilidades | empresas abre directo esa pestaña. */
  readonly tabParam = input<string>('', { alias: 'tab' });
  protected readonly tab = signal<Tab>('resumen');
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
      if (t === 'habilidades' || t === 'empresas' || t === 'resumen') this.tab.set(t);
    });
  }

  protected skillsIn(company: string) {
    return this.agent()?.skills.filter((s) => s.status === 'Activa' && s.companies.includes(company)).length ?? 0;
  }
}
