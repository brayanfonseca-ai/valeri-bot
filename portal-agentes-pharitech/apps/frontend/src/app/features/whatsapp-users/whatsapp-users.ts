import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { Icon } from '../../shared/icon';
import { Hint } from '../../shared/hint';

type Row = Record<string, unknown>;

/** Campos de la tabla tv-qa-ddb-autenticador-otp-v2 (guia tecnica, seccion 5), en orden de lectura. */
const KNOWN = ['estado', 'cedula', 'celular', 'empresa', 'role', 'bot_id', 'intentos', 'wa_id', 'id_celular', 'otp_enviado_en', 'otp_expiration', 'actualizado_en'];
const HIDDEN = ['id_estado', 'idEstado'];
const LABELS: Record<string, string> = {
  estado: 'Estado', cedula: 'Cédula', celular: 'Celular', empresa: 'Empresa', role: 'Rol', bot_id: 'Bot',
  intentos: 'Intentos OTP', wa_id: 'WhatsApp (wa_id)', id_celular: 'Id usuario Meta',
  otp_enviado_en: 'OTP enviado', otp_expiration: 'Vence OTP', actualizado_en: 'Actualizado',
};
const TONE: Record<string, string> = {
  'Activo': 'green', 'Validando OTP': 'orange', 'Teléfono no coincide': 'red', 'Cédula no válida': 'red', 'Bloqueado': 'red',
};
interface ApiResponse { configured: boolean; fetchedAt: string; data: Row[]; }

/**
 * Usuarios autenticados por WhatsApp: personas que hablan con los bots (Valeri, Paula).
 * No son usuarios del portal. Solo lectura: se traen de una API externa con el boton Actualizar.
 * Las columnas se arman con las llaves que devuelva la API, asi no hay que tocar esta pantalla
 * cuando se conozca el formato final.
 */
@Component({
  selector: 'ph-whatsapp-users',
  imports: [FormsModule, DatePipe, Icon, Hint],
  template: `
    <h1 class="page-title">
      Usuarios autenticados
      <ph-hint title="¿Quiénes son?" text="Son las personas que se identificaron por WhatsApp para usar los bots (Valeri, Paula). No entran a este portal: los usuarios del portal se administran en Usuarios." />
    </h1>
    <p class="page-sub">Personas validadas en WhatsApp. Esta lista es de solo consulta: los datos vienen del sistema externo y se traen con <b>Actualizar</b>.</p>

    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar en cualquier columna" aria-label="Buscar" />
      </label>
      <span class="count">{{ filtered().length }} de {{ rows().length }}</span>
      @if (fetchedAt()) { <span class="when">Actualizado {{ fetchedAt() | date: 'dd MMM, HH:mm:ss' }}</span> }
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
        <b>Falta conectar la API de usuarios autenticados</b>
        <span>Cuando esté disponible se configura en el servidor (<code>WA_USERS_API_URL</code>) y esta tabla se llena con el botón Actualizar.</span>
      </div>
    } @else if (configured() === null && !loading()) {
      <div class="empty"><span>Pulsa <b>Actualizar</b> para consultar la API.</span></div>
    } @else if (rows().length) {
      <div class="table-wrap">
        <table>
          <thead><tr>@for (c of columns(); track c) { <th>{{ label(c) }}</th> }</tr></thead>
          <tbody>
            @for (r of filtered(); track $index) {
              <tr>
                @for (c of columns(); track c) {
                  @if (c === 'estado') {
                    <td><span class="tag" [class]="'tag tone-' + tone(r[c])">{{ show(r[c]) }}</span></td>
                  } @else if (isDate(c)) {
                    <td class="mono">{{ when(r[c]) }}</td>
                  } @else {
                    <td [class.mono]="c !== 'role' && c !== 'empresa'">{{ show(r[c]) }}</td>
                  }
                }
              </tr>
            } @empty {
              <tr><td [attr.colspan]="columns().length" class="none">Ningún usuario coincide con la búsqueda.</td></tr>
            }
          </tbody>
        </table>
      </div>
    } @else if (!loading()) {
      <div class="empty"><span>La API respondió sin usuarios.</span></div>
    }
  `,
  styles: `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0; }
    .search { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 220px; max-width: 420px; height: 36px; padding: 0 12px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); color: var(--muted); }
    .search input { flex: 1; background: none; border: 0; outline: 0; color: var(--text); font: inherit; font-size: 13px; }
    .count, .when { font-size: 12px; color: var(--muted); }
    .msg.err { margin: 0 0 12px; font-size: 12.5px; color: var(--bad-text); }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 20px; text-align: center; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); font-size: 13px; }
    .empty b { color: var(--text); }
    /* Mismo estilo que la tabla de Políticas de acceso (estándar del portal) */
    .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { position: sticky; top: 0; text-align: left; padding: 11px 16px; font-size: 10.5px; font-weight: 400; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; }
    td { padding: 11px 16px; border-bottom: 1px solid var(--line); white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
    tbody tr:hover td { background: rgba(var(--accent-rgb), .05); }
    tr:last-child td { border-bottom: 0; }
    .none { text-align: center; color: var(--muted); }
    .mono { font-family: ui-monospace, monospace; font-size: 12px; }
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

  /**
   * Columnas: primero las del Autenticador OTP en un orden util; despues cualquier otra que
   * mande la API. id_estado no se muestra (ya va como "estado" con nombre).
   */
  protected readonly columns = computed(() => {
    const keys: string[] = [];
    for (const r of this.rows().slice(0, 100)) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
    const known = KNOWN.filter((k) => keys.includes(k));
    const rest = keys.filter((k) => !KNOWN.includes(k) && !HIDDEN.includes(k));
    return [...known, ...rest];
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

  /**
   * Estado que se muestra. Por defecto solo "Activo": esta pantalla es de usuarios AUTENTICADOS
   * (OTP validado). Los demás estados (Validando OTP, Bloqueado...) se consultan con su botón.
   */
  // El backend ya oculta los pendientes con el código vencido; aquí se muestran todos los que llegan.
  protected readonly stateFilter = signal('');

  protected readonly filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    const st = this.stateFilter();
    return this.rows().filter(
      (r) =>
        (!st || this.show(r['estado']) === st) &&
        (!q || Object.values(r).some((v) => this.show(v).toLowerCase().includes(q))),
    );
  });

  protected pickState(name: string) {
    this.stateFilter.set(this.stateFilter() === name ? '' : name);
  }

  constructor() {
    void this.refresh();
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

  protected isDate(k: string) {
    return k === 'actualizado_en' || k === 'otp_expiration' || k === 'otp_enviado_en' || k === 'creado_en';
  }

  protected show(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Sí' : 'No';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  /** Fecha ISO o epoch (segundos o ms) -> "09/12/2026 14:05". */
  protected when(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : NaN;
    const d = Number.isNaN(n) ? new Date(String(v)) : new Date(n < 1e12 ? n * 1000 : n);
    if (Number.isNaN(d.getTime())) return String(v);
    return d.toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  }
}
