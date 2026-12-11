import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { agentByCode, companyName } from '../../core/catalog';
import { Icon } from '../../shared/icon';

/** Ficha de un agente sin pantalla de simulacion propia (agentes registrados desde el portal). */
@Component({
  selector: 'ph-agent-detail',
  imports: [RouterLink, Icon],
  template: `
    <nav class="crumbs"><a routerLink="/agentes">Agentes y bots</a> <span>/</span> <b>{{ agent()?.name ?? code() }}</b></nav>
    @if (agent(); as a) {
      <header class="hd">
        <span class="ini">{{ a.name.charAt(0) }}</span>
        <div><h1>{{ a.name }}</h1><p>{{ a.tagline || 'Sin descripción.' }}</p></div>
        <span class="tag" [class]="a.status === 'Activo' ? 'tag tone-green' : 'tag tone-orange'">{{ a.status }}</span>
      </header>
      <section class="grid">
        <article class="card">
          <h3>Ficha</h3>
          <dl>
            <dt>ID</dt><dd><span class="idref">{{ a.ref }}</span></dd>
            <dt>UUID</dt><dd class="mono">{{ a.id }}</dd>
            <dt>Código</dt><dd class="mono">{{ a.code }}</dd>
            <dt>Tipo</dt><dd>{{ a.type }}</dd>
            <dt>Canales</dt><dd>{{ a.channels.join(', ') }}</dd>
            <dt>Tecnología</dt><dd>{{ a.technology || '—' }}</dd>
            <dt>Ambiente</dt><dd>{{ a.environment }}</dd>
            <dt>Empresa responsable</dt><dd>{{ companyName(a.ownerCompany) }}</dd>
            <dt>Responsable funcional</dt><dd>{{ a.functionalOwner || '—' }}</dd>
            <dt>Responsable técnico</dt><dd>{{ a.technicalOwner || '—' }}</dd>
          </dl>
        </article>
        <article class="card">
          <h3>Empresas habilitadas</h3>
          @for (c of a.companies; track c) { <span class="tag tone-cyan">{{ companyName(c) }}</span> } @empty { <p class="muted">Ninguna.</p> }
          <h3 class="mt">Habilidades <a class="lnk" routerLink="/habilidades" [queryParams]="{ agente: a.code }">Gestionar <ph-icon name="arrow" [size]="12" /></a></h3>
          @for (s of a.skills; track s.code) {
            <div class="sk"><span>{{ s.name }} <span class="idref">{{ s.ref }}</span></span><span class="tag" [class]="s.status === 'Activa' ? 'tag tone-green' : 'tag tone-orange'">{{ s.status }}</span></div>
          } @empty { <p class="muted">Aún no tiene habilidades. Créalas en Habilidades.</p> }
        </article>
      </section>
      <p class="note">Este agente no tiene simulación de operación: su integración llega en fases posteriores.</p>
    } @else {
      <p class="muted">Agente no encontrado.</p>
    }
  `,
  styles: `
    .crumbs { display: flex; gap: 8px; font-size: 12.5px; color: var(--muted); margin-bottom: 14px; }
    .crumbs a:hover { color: var(--accent-text); }
    .crumbs b { color: var(--text); }
    .hd { display: flex; align-items: center; gap: 14px; margin-bottom: 18px; }
    .hd > div { flex: 1; }
    .ini { width: 52px; height: 52px; border-radius: 8px; display: grid; place-items: center; font-size: 24px; font-weight: 700; background: linear-gradient(135deg, #062a54, #2f6d5a); }
    h1 { margin: 0; font-size: 22px; }
    .hd p { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .card { padding: 16px 18px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); }
    .card .tag { margin: 0 6px 6px 0; }
    h3 { margin: 0 0 12px; font-size: 14px; display: flex; justify-content: space-between; }
    h3.mt { margin-top: 18px; }
    dl { margin: 0; display: grid; grid-template-columns: 170px 1fr; gap: 8px; font-size: 13px; }
    dt { color: var(--muted); }
    dd { margin: 0; }
    .sk { display: flex; justify-content: space-between; padding: 7px 0; border-top: 1px solid var(--line); font-size: 13px; }
    .lnk { font-size: 12px; font-weight: 400; color: var(--accent-text); display: inline-flex; gap: 4px; align-items: center; }
    .muted { color: var(--muted); font-size: 12.5px; }
    .note { margin-top: 14px; font-size: 12px; color: var(--muted); }
  `,
})
export class AgentDetail {
  readonly code = input<string>('');
  protected readonly agent = computed(() => agentByCode(this.code()));
  protected readonly companyName = companyName;
}
