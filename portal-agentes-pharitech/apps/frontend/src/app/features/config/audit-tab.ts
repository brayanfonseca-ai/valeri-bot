import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from './governance.store';

@Component({
  selector: 'ph-audit-tab',
  imports: [FormsModule, Icon],
  template: `
    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar por ID (AUD-, USR-, EMP-, AGT-, HAB-, POL-…), UUID, actor o acción" aria-label="Buscar en auditoría" />
      </label>
      <span class="count">{{ rows().length }} de {{ store.audit().length }} eventos</span>
    </div>
    <div class="table">
      <div class="th"><span>ID EVENTO</span><span>FECHA</span><span>ACTOR</span><span>ACCIÓN</span><span>OBJETO</span><span>RESULTADO</span></div>
      @for (e of rows(); track e.id) {
        <div class="tr">
          <span><span class="idref" [title]="'UUID: ' + e.id">{{ e.ref }}</span></span>
          <span class="mono">{{ e.when }}</span>
          <span><b>{{ e.actor }}</b><small><span class="idref">{{ e.actorRef }}</span></small></span>
          <span>{{ e.action }}</span>
          <span class="muted">{{ e.target }}@if (e.entityRef !== '—') { <small><span class="idref">{{ e.entityRef }}</span></small> }</span>
          <span><span class="tag" [class]="e.result === 'OK' ? 'tag tone-green' : 'tag tone-red'">{{ e.result }}</span></span>
        </div>
      } @empty {
        <p class="empty">Ningún evento coincide.</p>
      }
    </div>
    <p class="note">
      Cada evento tiene un ID propio (<b>AUD-</b>) y guarda el ID del actor y del objeto afectado. Los IDs nunca se reutilizan.
    </p>
  `,
  styles: `
    .bar { display: flex; gap: 12px; align-items: center; margin-bottom: 14px; }
    .search { display: flex; align-items: center; gap: 8px; flex: 1; max-width: 620px; height: 38px; padding: 0 12px; border-radius: 6px; background: var(--bg-1); border: 1px solid var(--line-strong); color: var(--muted); }
    .search input { flex: 1; background: transparent; border: 0; outline: 0; color: var(--text); }
    .count { margin-left: auto; font-size: 12px; color: var(--muted); }
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow: hidden; }
    .th, .tr { display: grid; grid-template-columns: 110px 110px 1.2fr 1.6fr 2fr 100px; gap: 12px; padding: 11px 18px; align-items: center; }
    .th { font-size: 10px; letter-spacing: 0.12em; color: var(--muted); border-bottom: 1px solid var(--line); }
    .tr { border-bottom: 1px solid var(--line); font-size: 13px; }
    .tr:last-child { border-bottom: 0; }
    .tr small { display: block; margin-top: 2px; }
    .muted { color: var(--muted); font-size: 12px; }
    .empty { padding: 18px; color: var(--muted); font-size: 12.5px; }
    .note { margin-top: 14px; font-size: 12px; color: var(--muted); }
    .note b { color: var(--text); }
  `,
})
export class AuditTab {
  protected readonly store = inject(GovernanceStore);
  protected readonly q = signal('');
  protected readonly rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    if (!q) return this.store.audit();
    return this.store.audit().filter((e) =>
      [e.ref, e.id, e.actor, e.actorRef, e.action, e.target, e.entityRef].some((v) => v.toLowerCase().includes(q)),
    );
  });
}
