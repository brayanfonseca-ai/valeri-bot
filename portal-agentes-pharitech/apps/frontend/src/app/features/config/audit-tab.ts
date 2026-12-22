import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { Icon } from '../../shared/icon';
import { FechaPipe } from '../../shared/fecha';

/** Evento tal como lo devuelve GET /admin/audit (bitacora real en Postgres). */
interface AuditRow {
  id: string;
  ref: string;
  createdAt: string;
  eventType: string;
  action: string;
  result: 'OK' | 'DENEGADO' | string;
  actorRef: string;
  actorName: string;
  actorKnown: boolean;
  resourceRef: string | null;
  resourceName: string | null;
  resourceKind: string | null;
  agentRef: string | null;
  agentName: string | null;
  companyRef: string | null;
  companyName: string | null;
  requestId: string;
  before: unknown;
  after: unknown;
}
interface AuditPage { data: AuditRow[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }
interface AuditType { eventType: string; action: string; total: number }

const AUTO_REFRESH_MS = 30_000;

/**
 * Auditoría (Configuración › Auditoría). Lee la bitácora REAL del backend (GET /admin/audit), paginada y
 * filtrada en el servidor. Fechas en es-CO con año y hora (dd/MM/yyyy HH:mm:ss, America/Bogota).
 * Sin datos semilla: si la API no responde se muestra el error, nunca eventos de ejemplo.
 */
@Component({
  selector: 'ph-audit-tab',
  imports: [FormsModule, Icon, FechaPipe],
  template: `
    <form class="filters" (submit)="$event.preventDefault(); buscar()" aria-label="Filtros de auditoría">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="onQ($event)" name="q" placeholder="Buscar por ID (AUD-, USR-, AGT-…), objeto, actor o acción" aria-label="Buscar en auditoría" />
      </label>
      <label class="f">Desde<input type="date" [ngModel]="desde()" (ngModelChange)="desde.set($event); buscar()" name="desde" /></label>
      <label class="f">Hasta<input type="date" [ngModel]="hasta()" (ngModelChange)="hasta.set($event); buscar()" name="hasta" /></label>
      <label class="f">Actor<input [ngModel]="actor()" (ngModelChange)="onActor($event)" name="actor" placeholder="Nombre, correo o USR-" /></label>
      <label class="f">Tipo
        <select [ngModel]="tipo()" (ngModelChange)="tipo.set($event); buscar()" name="tipo">
          <option value="">Todos</option>
          @for (t of tipos(); track t.eventType) { <option [value]="t.eventType">{{ t.action }} ({{ t.total }})</option> }
        </select>
      </label>
      <label class="f">Resultado
        <select [ngModel]="resultado()" (ngModelChange)="resultado.set($event); buscar()" name="resultado">
          <option value="">Todos</option><option value="OK">OK</option><option value="DENEGADO">Denegado</option>
        </select>
      </label>
      <button type="button" class="btn-ghost" (click)="limpiar()" [disabled]="!hayFiltros()">Limpiar</button>
      <button type="button" class="btn-ghost" (click)="cargar()" [disabled]="cargando()" title="Actualizar">Actualizar</button>
    </form>

    <div class="bar">
      <span class="count" aria-live="polite">
        @if (cargando()) { Cargando… } @else { {{ total() }} evento(s){{ hayFiltros() ? ' con estos filtros' : '' }} }
      </span>
    </div>

    @if (error()) { <p class="err" role="alert">{{ error() }}</p> }

    <div class="table" role="table" aria-label="Eventos de auditoría">
      <div class="th" role="row"><span>ID EVENTO</span><span>FECHA</span><span>ACTOR</span><span>ACCIÓN</span><span>OBJETO</span><span>RESULTADO</span></div>
      @for (e of rows(); track e.id) {
        <div class="tr" role="row" [class.open]="abierto() === e.id" (click)="toggle(e.id)" (keydown.enter)="toggle(e.id)" tabindex="0">
          <span><span class="idref" [title]="'UUID: ' + e.id">{{ e.ref }}</span></span>
          <span class="mono">{{ e.createdAt | fecha: 'seg' }}</span>
          <span [title]="e.actorRef"><b>{{ e.actorName }}</b><small><span class="idref">{{ e.actorRef }}</span></small></span>
          <span>{{ e.action }}@if (e.agentName && !isAgentObject(e)) { <small>{{ e.agentName }}</small> }</span>
          <span class="muted" [title]="e.resourceRef ?? ''">
            {{ objeto(e) }}
            @if (e.resourceKind || e.companyName) { <small>{{ e.resourceKind }}{{ e.resourceKind && e.companyName ? ' · ' : '' }}{{ e.companyName }}</small> }
          </span>
          <span><span class="tag" [class]="e.result === 'OK' ? 'tag tone-green' : 'tag tone-red'">{{ e.result === 'DENEGADO' ? 'Denegado' : e.result }}</span></span>
        </div>
        @if (abierto() === e.id) {
          <div class="detail">
            <p><b>Tipo:</b> <code>{{ e.eventType }}</code> · <b>Solicitud:</b> <code>{{ e.requestId }}</code>@if (e.resourceRef) { · <b>Objeto:</b> <code>{{ e.resourceRef }}</code> }</p>
            @if (e.before) { <p><b>Antes</b></p><pre>{{ json(e.before) }}</pre> }
            @if (e.after) { <p><b>Después</b></p><pre>{{ json(e.after) }}</pre> }
          </div>
        }
      } @empty {
        @if (!cargando() && !error()) { <p class="empty">Ningún evento coincide.</p> }
      }
    </div>

    <nav class="pager" aria-label="Paginación">
      <label class="f">Por página
        <select [ngModel]="pageSize()" (ngModelChange)="pageSize.set(+$event); irA(1)" name="pageSize">
          <option [value]="25">25</option><option [value]="50">50</option><option [value]="100">100</option>
        </select>
      </label>
      <button type="button" class="btn-ghost" (click)="irA(1)" [disabled]="page() <= 1 || cargando()">« Primera</button>
      <button type="button" class="btn-ghost" (click)="irA(page() - 1)" [disabled]="page() <= 1 || cargando()">‹ Anterior</button>
      <span>Página {{ page() }} de {{ totalPages() }}</span>
      <button type="button" class="btn-ghost" (click)="irA(page() + 1)" [disabled]="page() >= totalPages() || cargando()">Siguiente ›</button>
    </nav>

    <p class="note">
      Cada evento tiene un ID propio (<b>AUD-</b>) y guarda el código del actor y del objeto afectado (pasa el cursor para verlo).
      Fechas en hora de Colombia. Haz clic en un evento para ver el detalle. La lista se actualiza sola cada 30 s en la primera página.
    </p>
  `,
  styles: `
    .filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin-bottom: 10px; }
    .search { display: flex; align-items: center; gap: 8px; flex: 1 1 320px; max-width: 520px; height: 38px; padding: 0 12px; border-radius: 6px; background: var(--bg-1); border: 1px solid var(--line-strong); color: var(--muted); }
    .search input { flex: 1; background: transparent; border: 0; outline: 0; color: var(--text); }
    .f { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--muted); }
    .f input, .f select { height: 32px; padding: 0 8px; border-radius: 6px; background: var(--bg-1); border: 1px solid var(--line-strong); color: var(--text); }
    .bar { display: flex; gap: 12px; align-items: center; margin-bottom: 10px; }
    .count { margin-left: auto; font-size: 12px; color: var(--muted); }
    .err { padding: 10px 14px; border-radius: 6px; background: rgba(220, 60, 60, 0.12); color: var(--text); font-size: 12.5px; }
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow: hidden; }
    .th, .tr { display: grid; grid-template-columns: 110px 150px 1.2fr 1.5fr 1.8fr 100px; gap: 12px; padding: 11px 18px; align-items: center; }
    .th { font-size: 10px; letter-spacing: 0.12em; color: var(--muted); border-bottom: 1px solid var(--line); }
    .tr { border-bottom: 1px solid var(--line); font-size: 13px; cursor: pointer; }
    .tr:hover, .tr.open { background: var(--bg-1); }
    .tr:last-child { border-bottom: 0; }
    .tr small { display: block; margin-top: 2px; color: var(--muted); font-size: 11px; }
    .mono { font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); font-size: 12px; }
    .detail { padding: 10px 18px 14px; border-bottom: 1px solid var(--line); font-size: 12px; background: var(--bg-1); }
    .detail pre { max-height: 240px; overflow: auto; padding: 8px; border-radius: 6px; background: var(--panel); font-size: 11.5px; white-space: pre-wrap; word-break: break-word; }
    .empty { padding: 18px; color: var(--muted); font-size: 12.5px; }
    .pager { display: flex; gap: 10px; align-items: flex-end; justify-content: flex-end; margin-top: 12px; font-size: 12px; color: var(--muted); }
    .pager > span { align-self: center; }
    .note { margin-top: 14px; font-size: 12px; color: var(--muted); }
    .note b { color: var(--text); }
  `,
})
export class AuditTab {
  private readonly api = inject(ApiService);

  protected readonly q = signal('');
  protected readonly desde = signal('');
  protected readonly hasta = signal('');
  protected readonly actor = signal('');
  protected readonly tipo = signal('');
  protected readonly resultado = signal('');
  protected readonly page = signal(1);
  protected readonly pageSize = signal(25);

  protected readonly rows = signal<AuditRow[]>([]);
  protected readonly total = signal(0);
  protected readonly totalPages = signal(1);
  protected readonly tipos = signal<AuditType[]>([]);
  protected readonly cargando = signal(false);
  protected readonly error = signal('');
  protected readonly abierto = signal<string | null>(null);

  private debounce: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  constructor() {
    void this.cargar();
    void this.cargarTipos();
    const timer = setInterval(() => {
      if (this.page() === 1 && !this.cargando() && !this.abierto() && !document.hidden) void this.cargar(true);
    }, AUTO_REFRESH_MS);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); clearTimeout(this.debounce); });
  }

  protected hayFiltros() {
    return !!(this.q() || this.desde() || this.hasta() || this.actor() || this.tipo() || this.resultado());
  }

  protected onQ(v: string) { this.q.set(v); this.conPausa(); }
  protected onActor(v: string) { this.actor.set(v); this.conPausa(); }

  private conPausa() {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.buscar(), 350);
  }

  protected buscar() { this.irA(1); }

  protected irA(p: number) {
    this.page.set(Math.max(1, Math.min(p, this.totalPages() || 1)));
    void this.cargar();
  }

  protected limpiar() {
    this.q.set(''); this.desde.set(''); this.hasta.set(''); this.actor.set(''); this.tipo.set(''); this.resultado.set('');
    this.irA(1);
  }

  protected toggle(id: string) { this.abierto.set(this.abierto() === id ? null : id); }

  protected objeto(e: AuditRow): string {
    return e.resourceName ?? (e.resourceKind === 'Conversación' && e.agentName ? `Conversación de ${e.agentName}` : e.resourceRef ?? '—');
  }

  protected isAgentObject(e: AuditRow) { return !!e.resourceRef && e.resourceRef === e.agentRef; }

  protected json(v: unknown) {
    try { return JSON.stringify(v, null, 2); } catch { return String(v); }
  }

  async cargar(silencioso = false) {
    const mine = ++this.seq;
    if (!silencioso) this.cargando.set(true);
    const p = new URLSearchParams({ page: String(this.page()), pageSize: String(this.pageSize()) });
    const add = (k: string, v: string) => { if (v.trim()) p.set(k, v.trim()); };
    add('q', this.q()); add('desde', this.desde()); add('hasta', this.hasta()); add('actor', this.actor()); add('tipo', this.tipo()); add('resultado', this.resultado());
    try {
      const r = await this.api.get<AuditPage>(`/admin/audit?${p.toString()}`);
      if (mine !== this.seq) return; // llego una respuesta mas nueva
      this.rows.set(r.data);
      this.total.set(r.meta.total);
      this.totalPages.set(r.meta.totalPages);
      this.error.set('');
    } catch (err) {
      if (mine !== this.seq) return;
      const m = (err as { error?: { message?: string | string[] }; status?: number })?.error?.message;
      const status = (err as { status?: number })?.status;
      this.error.set(Array.isArray(m) ? m.join(' · ') : m ?? (status === 403 ? 'No tienes permiso para ver la auditoría.' : 'No se pudo cargar la auditoría. Revisa la conexión con el servidor.'));
      if (!silencioso) { this.rows.set([]); this.total.set(0); this.totalPages.set(1); }
    } finally {
      if (mine === this.seq) this.cargando.set(false);
    }
  }

  private async cargarTipos() {
    try {
      const r = await this.api.get<{ data: AuditType[] }>('/admin/audit/tipos');
      this.tipos.set(r.data);
    } catch { /* el filtro de tipo queda solo con «Todos» */ }
  }
}
