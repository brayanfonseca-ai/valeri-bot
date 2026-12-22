import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { COMPANIES } from '../../core/catalog';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';

type Row = Record<string, unknown>;

/** Posibles llaves del nombre de la persona (la primera columna). */
const NAME_KEYS = ['nombre', 'nombres', 'nombre_completo', 'name', 'display_name', 'full_name'];
/** Campos de la tabla tv-qa-ddb-autenticador-otp-v2 (guia tecnica, seccion 5), en orden de lectura. */
const KNOWN = [...NAME_KEYS, 'estado', 'cedula', 'celular', 'empresa', 'role', 'bot_id', 'intentos', 'wa_id', 'id_celular', 'otp_enviado_en', 'otp_expiration', 'actualizado_en'];
const HIDDEN = ['id_estado', 'idEstado'];
/** Columnas técnicas: se ocultan por defecto (wa_id repite el celular, el bot casi siempre es el mismo...). */
const TECHNICAL = ['wa_id', 'id_celular', 'bot_id', 'otp_enviado_en', 'otp_expiration'];
const PAGE_SIZE = 25;
const LABELS: Record<string, string> = {
  nombre: 'Nombre', nombres: 'Nombre', nombre_completo: 'Nombre', name: 'Nombre', display_name: 'Nombre', full_name: 'Nombre',
  estado: 'Estado', cedula: 'Cédula', celular: 'Celular', empresa: 'Empresa', role: 'Cargo', bot_id: 'Bot',
  intentos: 'Intentos OTP', wa_id: 'WhatsApp (wa_id)', id_celular: 'Id usuario Meta',
  otp_enviado_en: 'OTP enviado', otp_expiration: 'Vence OTP', actualizado_en: 'Actualizado',
};
const TONE: Record<string, string> = {
  'Activo': 'green', 'Validando OTP': 'orange', 'Teléfono no coincide': 'red', 'Cédula no válida': 'red', 'Bloqueado': 'red',
};
interface ApiResponse { configured: boolean; fetchedAt: string; data: Row[]; }

/**
 * Usuarios de WhatsApp: personas que hablan con los bots (Valeri, Paula).
 * No son usuarios del portal. Solo lectura: se traen de una API externa con el boton Actualizar.
 * Las columnas se arman con las llaves que devuelva la API, asi no hay que tocar esta pantalla
 * cuando se conozca el formato final.
 */
@Component({
  selector: 'ph-whatsapp-users',
  imports: [FormsModule, DatePipe, Icon, Hint],
  template: `
    <h1 class="page-title">
      Usuarios de WhatsApp
      <ph-hint title="¿Quiénes son?" text="Son las personas que se identificaron por WhatsApp para usar los bots (Valeri, Paula). No entran a este portal: los usuarios del portal se administran en Usuarios del portal." />
    </h1>
    <p class="page-sub">Personas validadas en WhatsApp. Esta lista es de solo consulta: los datos vienen del sistema externo y se traen con <b>Actualizar</b>.</p>

    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar en cualquier columna" aria-label="Buscar" />
      </label>
      <span class="count">{{ filtered().length }} de {{ rows().length }}</span>
      @if (fetchedAt()) { <span class="when">Actualizado {{ fetchedAt() | date: 'dd/MM/yyyy HH:mm:ss' : '-0500' }}</span> }
      <label class="tech"><input type="checkbox" [ngModel]="showTech()" (ngModelChange)="showTech.set($event)" /> Mostrar columnas técnicas</label>
      <button class="btn-grad small" type="button" (click)="refresh()" [disabled]="loading()">
        {{ loading() ? 'Actualizando…' : '↻ Actualizar' }}
      </button>
    </div>

    @if (error()) { <p class="msg err" role="alert">{{ error() }}</p> }

    @if (byState().length) {
      <div class="states">
        @for (s of byState(); track s.name) {
          <button type="button" class="state" [class.on]="stateFilter() === s.name" (click)="pickState(s.name)"
            [title]="stateFilter() === s.name ? 'Quitar filtro y ver todos los estados' : 'Ver solo ' + s.name">
            <span class="tag" [class]="'tag tone-' + s.tone">{{ s.name }}</span> <b>{{ s.n }}</b>
          </button>
        }
        <small class="note">
          @if (stateFilter()) { Mostrando: {{ stateFilter() }}. }
          Quien se está verificando aparece solo durante los 5 minutos de su código. Cédula, celular e identificadores van enmascarados.
        </small>
      </div>
    }

    @if (configured() === false) {
      <div class="empty">
        <ph-icon name="users" [size]="26" />
        <b>Falta conectar la API de usuarios de WhatsApp</b>
        <span>Cuando esté disponible se configura en el servidor (<code>WA_USERS_API_URL</code>) y esta tabla se llena con el botón Actualizar.</span>
      </div>
    } @else if (configured() === null && !loading()) {
      <div class="empty"><span>Pulsa <b>Actualizar</b> para consultar la API.</span></div>
    } @else if (rows().length) {
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              @for (c of columns(); track c) {
                <th [attr.aria-sort]="sortKey() === c ? (sortDir() === 'asc' ? 'ascending' : 'descending') : 'none'" [class.name]="isName(c)">
                  <button type="button" class="sort" (click)="sortBy(c)" [title]="'Ordenar por ' + label(c)">
                    {{ label(c) }}<span class="arrow" aria-hidden="true">{{ sortKey() === c ? (sortDir() === 'asc' ? '▲' : '▼') : '' }}</span>
                  </button>
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @for (r of pageRows(); track $index) {
              <tr>
                @for (c of columns(); track c) {
                  @if (c === 'estado') {
                    <td><span class="tag" [class]="'tag tone-' + tone(r[c])">{{ show(r[c]) }}</span></td>
                  } @else if (isDate(c)) {
                    <td class="mono">{{ when(r[c]) }}</td>
                  } @else if (c === 'empresa') {
                    <td [title]="show(r[c])">{{ companyLabel(r[c]) }}</td>
                  } @else if (isName(c)) {
                    <td class="name"><b>{{ show(r[c]) }}</b></td>
                  } @else {
                    <td [class.mono]="c !== 'role'">{{ show(r[c]) }}</td>
                  }
                }
              </tr>
            } @empty {
              <tr>
                <td [attr.colspan]="columns().length" class="none">
                  Sin resultados.
                  <button class="btn-ghost" type="button" (click)="clearFilters()">Limpiar filtros</button>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (totalPages() > 1) {
        <nav class="pager" aria-label="Paginación">
          <button class="btn-ghost" type="button" (click)="page.set(pageNo() - 1)" [disabled]="pageNo() <= 1">‹ Anterior</button>
          <span>Página {{ pageNo() }} de {{ totalPages() }} · {{ filtered().length }} personas</span>
          <button class="btn-ghost" type="button" (click)="page.set(pageNo() + 1)" [disabled]="pageNo() >= totalPages()">Siguiente ›</button>
        </nav>
      }
    } @else if (!loading()) {
      <div class="empty"><span>La API respondió sin usuarios.</span></div>
    }
  `,
  styles: `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0; }
    .search { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 220px; max-width: 420px; height: 36px; padding: 0 12px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); color: var(--muted); }
    .search input { flex: 1; background: none; border: 0; outline: 0; color: var(--text); font: inherit; font-size: 13px; }
    .count, .when { font-size: 12px; color: var(--muted); }
    .tech { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; }
    .msg.err { margin: 0 0 12px; font-size: 12.5px; color: var(--bad-text); }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 20px; text-align: center; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); font-size: 13px; }
    .empty b { color: var(--text); }
    /* Mismo estilo que la tabla de Políticas de acceso (estándar del portal) */
    .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { position: sticky; top: 0; text-align: left; padding: 0; font-size: 10.5px; font-weight: 400; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; }
    .sort { display: inline-flex; align-items: center; gap: 6px; width: 100%; padding: 11px 16px; border: 0; background: none; color: inherit; font: inherit; letter-spacing: inherit; text-transform: inherit; cursor: pointer; text-align: left; }
    .sort:hover, .sort:focus-visible { color: var(--text); }
    .arrow { font-size: 8px; color: var(--accent-text, var(--accent)); }
    td { padding: 11px 16px; border-bottom: 1px solid var(--line); white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
    /* Nombre: primera columna, nunca se trunca y toma el ancho sobrante */
    th.name, td.name { width: 30%; min-width: 220px; }
    td.name { max-width: none; white-space: normal; overflow: visible; }
    tbody tr:hover td { background: rgba(var(--accent-rgb), .05); }
    tr:last-child td { border-bottom: 0; }
    .none { text-align: center; color: var(--muted); }
    .none .btn-ghost { margin-left: 10px; height: 28px; padding: 0 10px; font-size: 12px; }
    .mono { font-family: ui-monospace, monospace; font-size: 12px; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin-top: 12px; font-size: 12px; color: var(--muted); }
    .pager .btn-ghost { height: 30px; padding: 0 12px; font-size: 12px; }
    .states { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 14px; }
    .state { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); color: var(--text); font: inherit; font-size: 12px; cursor: pointer; }
    .state.on { border-color: var(--accent); }
    .states .note { margin-left: auto; font-size: 11px; color: var(--muted); }
  `,
})
export class WhatsappUsers {
  private readonly api = inject(ApiService);

  protected readonly rows = signal<Row[]>([]);
  protected readonly configured = signal<boolean | null>(null);
  protected readonly fetchedAt = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly q = signal('');
  protected readonly showTech = signal(false);
  protected readonly sortKey = signal<string | null>(null);
  protected readonly sortDir = signal<'asc' | 'desc'>('asc');
  protected readonly page = signal(1);

  /**
   * Columnas: Nombre primero, luego las del Autenticador OTP en un orden util y despues cualquier otra que
   * mande la API. id_estado no se muestra. Las técnicas se ocultan salvo que se pidan.
   */
  protected readonly columns = computed(() => {
    const keys: string[] = [];
    for (const r of this.rows().slice(0, 100)) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
    const known = KNOWN.filter((k) => keys.includes(k));
    const rest = keys.filter((k) => !KNOWN.includes(k) && !HIDDEN.includes(k));
    const all = [...known, ...rest];
    return this.showTech() ? all : all.filter((k) => !TECHNICAL.includes(k));
  });

  /** Conteo por estado para el resumen superior. */
  protected readonly byState = computed(() => {
    const m = new Map<string, number>();
    for (const r of this.rows()) {
      const s = this.show(r['estado']);
      if (s !== '—') m.set(s, (m.get(s) ?? 0) + 1);
    }
    return [...m.entries()].map(([name, n]) => ({ name, n, tone: TONE[name] ?? 'dim' }));
  });

  protected tone(v: unknown) {
    return TONE[this.show(v)] ?? 'dim';
  }

  // El backend ya oculta los pendientes con el código vencido; aquí se muestran todos los que llegan.
  protected readonly stateFilter = signal('');

  protected readonly filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    const st = this.stateFilter();
    const list = this.rows().filter(
      (r) =>
        (!st || this.show(r['estado']) === st) &&
        (!q || Object.values(r).some((v) => this.show(v).toLowerCase().includes(q)) || this.show(r['empresa']) !== '—' && this.companyLabel(r['empresa']).toLowerCase().includes(q)),
    );
    const k = this.sortKey();
    if (!k) return list;
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => dir * this.compare(k, a[k], b[k]));
  });

  protected readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE)));
  protected readonly pageNo = computed(() => Math.min(Math.max(1, this.page()), this.totalPages()));
  protected readonly pageRows = computed(() => this.filtered().slice((this.pageNo() - 1) * PAGE_SIZE, this.pageNo() * PAGE_SIZE));

  constructor() {
    void this.refresh();
    // Cualquier cambio de búsqueda, estado u orden vuelve a la página 1.
    effect(() => {
      this.q(); this.stateFilter(); this.sortKey(); this.sortDir();
      untracked(() => this.page.set(1));
    });
  }

  protected pickState(name: string) {
    this.stateFilter.set(this.stateFilter() === name ? '' : name);
  }

  protected clearFilters() {
    this.q.set('');
    this.stateFilter.set('');
  }

  protected sortBy(k: string) {
    if (this.sortKey() === k) this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    else { this.sortKey.set(k); this.sortDir.set('asc'); }
  }

  private compare(k: string, a: unknown, b: unknown): number {
    const empty = (v: unknown) => v === null || v === undefined || v === '';
    if (empty(a) || empty(b)) return empty(a) && empty(b) ? 0 : empty(a) ? 1 : -1;
    if (this.isDate(k)) return (this.toMs(a) ?? 0) - (this.toMs(b) ?? 0);
    const sa = k === 'empresa' ? this.companyLabel(a) : this.show(a);
    const sb = k === 'empresa' ? this.companyLabel(b) : this.show(b);
    const na = Number(sa), nb = Number(sb);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return sa.localeCompare(sb, 'es', { sensitivity: 'base', numeric: true });
  }

  protected async refresh() {
    this.loading.set(true);
    this.error.set('');
    try {
      const res = await this.api.get<ApiResponse>('/admin/whatsapp-users');
      this.configured.set(res.configured);
      this.rows.set(res.data.filter((r): r is Row => !!r && typeof r === 'object'));
      this.fetchedAt.set(res.fetchedAt);
    } catch (err) {
      const m = (err as { error?: { message?: string } })?.error?.message;
      this.error.set(m ?? 'No se pudo consultar el servidor. Revisa la conexión e intenta de nuevo.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Nombre en espanol de la columna; si no es conocida: "phone_number" -> "Phone number". */
  protected label(k: string) {
    if (LABELS[k]) return LABELS[k];
    const s = k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  protected isName(k: string) {
    return NAME_KEYS.includes(k);
  }

  protected isDate(k: string) {
    return k === 'actualizado_en' || k === 'otp_expiration' || k === 'otp_enviado_en' || k === 'creado_en';
  }

  /** Empresa con NOMBRE: el valor puede ser id externo, código, ref (EMP-0003), UUID o nombre; si no coincide, se deja tal cual. */
  protected companyLabel(v: unknown): string {
    const raw = this.show(v);
    if (raw === '—') return raw;
    const key = raw.trim().toLowerCase();
    const num = /^\d+$/.test(key) ? Number(key) : null;
    const c = COMPANIES().find((x) =>
      [x.externalId, x.code, x.ref, x.id, x.name].some((f) => String(f ?? '').toLowerCase() === key) ||
      (num !== null && Number(x.ref.replace(/\D/g, '')) === num),
    );
    return c ? c.name : raw;
  }

  protected show(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Sí' : 'No';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  private toMs(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : NaN;
    const ms = Number.isNaN(n) ? Date.parse(String(v)) : n < 1e12 ? n * 1000 : n;
    return Number.isNaN(ms) ? null : ms;
  }

  /** Fecha ISO o epoch (segundos o ms) -> "09/12/2026 14:05" en hora de Bogotá. */
  protected when(v: unknown): string {
    const ms = this.toMs(v);
    if (ms === null) return this.show(v);
    return new Date(ms).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  }
}
