import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { ArchivedAgent, ArchivedSkill, GovernanceStore } from '../config/governance.store';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';

/**
 * ARCHIVO: agentes y habilidades que alguien "archivó" (el reemplazo de eliminar). Nada se borra.
 * Una sola hoja partida en dos: Agentes archivados · Habilidades de agentes archivadas.
 * Solo el Superadministrador la ve (guard + backend). Restaurar devuelve el elemento como
 * SUSPENDIDO: hay que reactivarlo a propósito para que el bot lo vuelva a ofrecer.
 */
@Component({
  selector: 'ph-archive',
  imports: [FormsModule, DatePipe, Icon, Hint, ConfirmDialog],
  template: `
    <h1 class="page-title">
      Archivo
      <ph-hint title="¿Por qué se archiva y no se elimina?" text="Para que un clic equivocado no borre nada. Lo archivado sale de los listados y los bots dejan de ofrecerlo. Desde aquí el Superadministrador lo restaura: vuelve suspendido y hay que reactivarlo." />
    </h1>
    <p class="page-sub">Agentes y habilidades archivados. Solo el <b>Superadministrador</b> ve esta hoja. Restaurar los devuelve <b>suspendidos</b>.</p>

    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar por nombre, código o ID" aria-label="Buscar en el archivo" />
      </label>
      <span class="count">{{ agents().length }} agentes · {{ skills().length }} habilidades</span>
      <button class="btn-ghost" type="button" (click)="load()" [disabled]="loading()">{{ loading() ? 'Cargando…' : '↻ Actualizar' }}</button>
    </div>
    @if (msg(); as m) { <p class="msg" [class.err]="!m.ok" role="status">{{ m.text }}</p> }

    <!-- ===== Parte 1: agentes ===== -->
    <h2 class="part"><ph-icon name="bot" [size]="16" /> Agentes archivados <small>{{ agents().length }}</small></h2>
    <div class="table">
      <div class="tr th ag"><span>ID</span><span>Agente</span><span>Código</span><span>Habilidades</span><span>Archivado</span><span>Por</span><span></span></div>
      @for (a of agents(); track a.id) {
        <div class="tr ag">
          <span class="mono" [title]="'UUID: ' + a.id">{{ a.ref }}</span>
          <span><b>{{ a.name }}</b>@if (a.description) { <em class="block">{{ a.description }}</em> }</span>
          <span class="mono small">{{ a.code }}</span>
          <span class="small">{{ a._count.skills }}</span>
          <span class="mono small">{{ a.archivedAt | date: 'dd/MM/yyyy HH:mm' : '-0500' }}</span>
          <span class="small" [title]="store.actorOf(a.archivedBy).ref">{{ store.actorOf(a.archivedBy).name }}</span>
          <span class="acts"><button class="btn-ghost" type="button" [disabled]="busy() === a.id" (click)="restore('agents', a.id, a.name)">Restaurar</button></span>
        </div>
      } @empty {
        <div class="tr empty">
          @if (q().trim() && data().agents.length) { <b>Sin resultados.</b> <button class="btn-ghost" type="button" (click)="q.set('')">Limpiar filtros</button> }
          @else { <span>{{ loading() ? 'Cargando…' : 'No hay agentes archivados.' }}</span> }
        </div>
      }
    </div>

    <!-- ===== Parte 2: habilidades de agentes ===== -->
    <h2 class="part"><ph-icon name="bolt" [size]="16" /> Habilidades de agentes archivadas <small>{{ skills().length }}</small></h2>
    <div class="table">
      <div class="tr th sk"><span>ID</span><span>Habilidad</span><span>Agente</span><span>Tipo</span><span>Archivada</span><span>Por</span><span></span></div>
      @for (s of skills(); track s.id) {
        <div class="tr sk">
          <span class="mono" [title]="'UUID: ' + s.id">{{ s.ref }}</span>
          <span><b>{{ s.name }}</b><em class="block mono">{{ s.agent.code }}.{{ s.code }}</em></span>
          <span>{{ s.agent.name }}@if (s.agent.archivedAt) { <em class="block">agente archivado</em> }</span>
          <span><span class="tag tone-blue">{{ s.type }}</span></span>
          <span class="mono small">{{ s.archivedAt | date: 'dd/MM/yyyy HH:mm' : '-0500' }}</span>
          <span class="small" [title]="store.actorOf(s.archivedBy).ref">{{ store.actorOf(s.archivedBy).name }}</span>
          <span class="acts">
            <button class="btn-ghost" type="button" [disabled]="busy() === s.id || !!s.agent.archivedAt" (click)="restore('skills', s.id, s.name)"
              [title]="s.agent.archivedAt ? 'Restaura primero el agente ' + s.agent.name : 'Restaurar (vuelve en mantenimiento)'">Restaurar</button>
          </span>
        </div>
      } @empty {
        <div class="tr empty">
          @if (q().trim() && data().skills.length) { <b>Sin resultados.</b> <button class="btn-ghost" type="button" (click)="q.set('')">Limpiar filtros</button> }
          @else { <span>{{ loading() ? 'Cargando…' : 'No hay habilidades archivadas.' }}</span> }
        </div>
      }
    </div>
    <ph-confirm-dialog />
  `,
  styles: `
    .page-sub b { color: var(--text); }
    .bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 16px 0 6px; }
    .search { display: flex; align-items: center; gap: 8px; width: 320px; max-width: 100%; height: 36px; padding: 0 12px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); color: var(--muted); }
    .search input { flex: 1; background: none; border: 0; outline: 0; color: var(--text); font: inherit; font-size: 13px; }
    .count { margin-left: auto; font-size: 12px; color: var(--muted); }
    .bar .btn-ghost { height: 36px; padding: 0 14px; font-size: 12.5px; }
    .part { display: flex; align-items: center; gap: 8px; margin: 22px 0 10px; font-size: 14px; font-weight: 600; color: var(--text); }
    .part ph-icon { color: var(--accent-text); }
    .part small { font-size: 11px; font-weight: 400; color: var(--muted); padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); }

    /* Tabla estándar del portal (misma que Políticas de acceso) */
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow-x: auto; }
    .tr { display: grid; gap: 12px; padding: 11px 16px; border-bottom: 1px solid var(--line); align-items: center; font-size: 13px; min-width: 860px; }
    .tr.ag { grid-template-columns: 80px 1.6fr 120px 100px 130px 90px 120px; }
    .tr.sk { grid-template-columns: 80px 1.6fr 1fr 120px 130px 90px 120px; }
    .tr:last-child { border-bottom: 0; }
    .tr:not(.th):not(.empty):hover { background: rgba(var(--accent-rgb), .05); }
    .th { font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
    .tr em { font-style: normal; font-size: 11px; color: var(--muted); }
    .block { display: block; }
    .small { font-size: 12px; }
    .acts { display: flex; gap: 6px; justify-content: flex-end; }
    .acts .btn-ghost { padding: 0 10px; height: 28px; font-size: 12px; }
    .tr.empty { display: flex; align-items: center; gap: 12px; min-width: 0; color: var(--muted); font-size: 12.5px; }
    .tr.empty .btn-ghost { height: 28px; padding: 0 10px; font-size: 12px; }
    .msg { margin: 8px 0 0; font-size: 12.5px; color: var(--ok-text); }
    .msg.err { color: var(--bad-text); }
  `,
})
export class Archive {
  protected readonly store = inject(GovernanceStore);
  protected readonly dlg = viewChild.required(ConfirmDialog);

  protected readonly data = signal<{ agents: ArchivedAgent[]; skills: ArchivedSkill[] }>({ agents: [], skills: [] });
  protected readonly loading = signal(false);
  protected readonly busy = signal<string | null>(null);
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly q = signal('');

  private match(...values: (string | null | undefined)[]) {
    const q = this.q().trim().toLowerCase();
    return !q || values.some((v) => (v ?? '').toLowerCase().includes(q));
  }
  protected readonly agents = computed(() => this.data().agents.filter((a) => this.match(a.name, a.code, a.ref)));
  protected readonly skills = computed(() => this.data().skills.filter((s) => this.match(s.name, s.code, s.ref, s.agent.name)));

  constructor() {
    void this.load();
  }

  protected async load() {
    this.loading.set(true);
    try {
      this.data.set(await this.store.loadArchive());
    } catch (err) {
      const m = (err as { error?: { message?: string } })?.error?.message;
      this.msg.set({ ok: false, text: m ?? 'No se pudo consultar el archivo.' });
    } finally {
      this.loading.set(false);
    }
  }

  protected async restore(kind: 'agents' | 'skills', id: string, name: string) {
    const ok = await this.dlg().ask({
      title: 'Restaurar del archivo',
      message: `¿Restaurar «${name}»?`,
      detail: 'Vuelve SUSPENDIDO: tendrás que reactivarlo para que el agente lo ofrezca.',
      confirmLabel: 'Restaurar',
    });
    if (!ok) return;
    this.busy.set(id);
    const r = await this.store.restoreFromArchive(kind, id, name);
    this.busy.set(null);
    this.msg.set(r.ok ? { ok: true, text: `«${name}» restaurado (suspendido). Reactívalo en ${kind === 'agents' ? 'Agentes' : 'Habilidades'} cuando esté listo.` } : { ok: false, text: r.reason });
    if (r.ok) await this.load();
  }
}
