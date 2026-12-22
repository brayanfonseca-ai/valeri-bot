import { Component, DestroyRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';

/**
 * Plantillas de WhatsApp de un agente (habilidad "Crear plantilla", permiso templates.manage).
 * Flujo simple: crear (Meta la revisa) → Probar con 1 persona → Envío masivo con un Excel.
 * Reglas (las aplica el servidor): máx. 3 plantillas por persona, 1 edición por día, masivo solo
 * después de una prueba exitosa de la versión actual.
 */
interface Tpl {
  id: string; ref: string; title: string; metaName: string; category: string; bodyText: string; footerText: string | null;
  hasImage: boolean; metaStatus: string; metaReason: string | null; createdByRef: string; createdAt: string;
  lastEditedAt: string | null; testedAt: string | null; nextEditAt: string | null; canMassSend: boolean; canManage: boolean; mine: boolean; sendsCount: number;
}
interface ListRes { agent: { code: string; name: string }; skillEnabled: boolean; channel: boolean; quota: { used: number; max: number }; rules: { maxDestinosPorEnvio: number }; data: Tpl[] }
interface Row { row: number; name: string; phone: string; phoneMasked: string; ok: boolean; error: string | null }
interface Validation { total: number; valid: number; invalid: number; hasNameColumn: boolean; rows: Row[] }
interface Batch { id: string; total: number; sent: number; failed: number; done: boolean }
interface Send { id: string; kind: string; name: string | null; phoneMasked: string; status: string; error: string | null; createdAt: string; actorRef: string }

const STATUS: Record<string, { label: string; tone: string }> = {
  DRAFT: { label: 'Borrador', tone: 'orange' }, PENDING: { label: 'En revisión de Meta', tone: 'orange' },
  APPROVED: { label: 'Aprobada', tone: 'green' }, REJECTED: { label: 'Rechazada', tone: 'red' },
  PAUSED: { label: 'Pausada', tone: 'red' }, DISABLED: { label: 'Deshabilitada', tone: 'red' },
};
const VAR = '{{nombre}}';

@Component({
  selector: 'ph-templates-panel',
  imports: [FormsModule, DatePipe, ConfirmDialog],
  template: `
    <ph-confirm-dialog />
    <div class="scrim" (click)="close.emit()"></div>
    <aside class="panel" role="dialog" [attr.aria-label]="'Plantillas de ' + agentName()">
      <header class="top">
        <div>
          <b>Plantillas de WhatsApp</b> <span class="muted">· {{ agentName() }}</span>
          @if (res(); as r) { <span class="quota" [class.full]="r.quota.used >= r.quota.max">Tus plantillas: {{ r.quota.used }} de {{ r.quota.max }}</span> }
        </div>
        <button class="x" type="button" (click)="close.emit()" aria-label="Cerrar">✕</button>
      </header>

      @if (error()) { <p class="alert err">{{ error() }}</p> }
      @if (res(); as r) {
        @if (!r.skillEnabled) { <p class="alert warn">🛠️ "Crear plantilla" de {{ agentName() }} está en mantenimiento o desactivada en Habilidades. Puedes ver las plantillas, pero no crear ni enviar.</p> }
        @else if (!r.channel) { <p class="alert warn">{{ agentName() }} no tiene un número de WhatsApp conectado. Pide a TI configurar su canal.</p> }
      }

      <div class="body">
        <!-- Lista -->
        <section class="list">
          <button class="btn-grad new" type="button" [disabled]="!canCreate()" (click)="startNew()"
            [title]="canCreate() ? 'Crear una plantilla' : createHint()">+ Nueva plantilla</button>
          @for (t of res()?.data ?? []; track t.id) {
            <button type="button" class="item" [class.sel]="sel()?.id === t.id && mode() !== 'new'" (click)="pick(t)">
              <span class="it-top"><b>{{ t.title }}</b><small class="mono">{{ t.ref }}</small></span>
              <span class="tags">
                <span class="tag" [class]="'tag tone-' + st(t).tone">{{ st(t).label }}</span>
                @if (t.canMassSend) { <span class="tag tone-cyan">Probada</span> }
                @if (t.hasImage) { <span class="tag tone-blue">Imagen</span> }
              </span>
              <small class="muted">{{ t.mine ? 'Tuya' : 'De ' + t.createdByRef }} · {{ t.sendsCount }} envíos</small>
            </button>
          } @empty {
            <p class="muted pad">{{ loading() ? 'Cargando…' : 'Aún no hay plantillas para ' + agentName() + '.' }}</p>
          }
        </section>

        <!-- Detalle / formulario -->
        <section class="main">
          @if (mode() === 'new' || mode() === 'edit') {
            <form class="form" (ngSubmit)="save()">
              <h3>{{ mode() === 'new' ? 'Nueva plantilla' : 'Editar ' + sel()?.ref }}</h3>
              @if (mode() === 'edit') { <p class="hint">Solo se permite <b>1 modificación por día</b>. Al guardar, Meta la vuelve a revisar y hay que <b>probarla otra vez</b> antes del envío masivo.</p> }
              <div class="grid">
                <label>Nombre de la plantilla<input class="input" name="t" [ngModel]="fTitle()" (ngModelChange)="fTitle.set($event)" maxlength="60" placeholder="Ej.: Recordatorio pago diciembre" [disabled]="mode() === 'edit'" /></label>
                <label>Tipo
                  <select class="input" name="c" [ngModel]="fCategory()" (ngModelChange)="fCategory.set($event)">
                    <option value="UTILITY">Informativa (avisos, recordatorios)</option>
                    <option value="MARKETING">Promocional (ofertas, campañas)</option>
                  </select>
                </label>
              </div>
              <label class="lbl">Mensaje
                <textarea class="input area" name="b" rows="6" maxlength="1024" [ngModel]="fBody()" (ngModelChange)="fBody.set($event)"
                  placeholder="Hola {{ '{{' }}nombre{{ '}}' }}, te recordamos que…"></textarea>
              </label>
              <div class="row">
                <button class="btn-ghost sm" type="button" (click)="insertVar()" [disabled]="fBody().includes(varName)">+ Insertar {{ varName }}</button>
                <small class="muted">{{ fBody().length }}/1024 · {{ varName }} se reemplaza por el nombre de cada persona del Excel.</small>
              </div>
              <label class="lbl">Pie del mensaje (opcional)<input class="input" name="f" maxlength="60" [ngModel]="fFooter()" (ngModelChange)="fFooter.set($event)" placeholder="Ej.: PhariTech · No respondas a este mensaje" /></label>
              <label class="lbl">Imagen (opcional, JPG o PNG hasta 5 MB)
                <input type="file" accept="image/jpeg,image/png" (change)="pickImage($event)" />
              </label>
              @if (mode() === 'edit' && sel()?.hasImage && !fImage()) {
                <label class="check"><input type="checkbox" [ngModel]="fRemoveImage()" (ngModelChange)="fRemoveImage.set($event)" name="ri" /> Quitar la imagen actual</label>
              }
              @if (formMsg()) { <p class="alert err">{{ formMsg() }}</p> }
              <div class="row">
                <button class="btn-grad sm" type="submit" [disabled]="busy()">{{ busy() ? 'Enviando a Meta…' : mode() === 'new' ? 'Crear y enviar a revisión' : 'Guardar cambios' }}</button>
                <button class="btn-ghost sm" type="button" (click)="cancelForm()">Cancelar</button>
              </div>
              <h4>Vista previa</h4>
              <div class="wa"><div class="bubble">
                @if (previewImg()) { <img [src]="previewImg()" alt="" /> }
                <p>{{ previewText(fBody()) || 'Escribe el mensaje…' }}</p>
                @if (fFooter()) { <small>{{ fFooter() }}</small> }
              </div></div>
            </form>
          } @else if (sel(); as t) {
            <div class="det">
              <div class="dh">
                <div><h3>{{ t.title }}</h3><small class="mono muted">{{ t.ref }} · {{ t.metaName }} · {{ t.category === 'MARKETING' ? 'Promocional' : 'Informativa' }}</small></div>
                <span class="tag" [class]="'tag tone-' + st(t).tone">{{ st(t).label }}</span>
              </div>
              @if (t.metaStatus === 'REJECTED') { <p class="alert err">Meta la rechazó{{ t.metaReason ? ': ' + t.metaReason : '' }}. Edítala y vuelve a enviarla a revisión.</p> }
              @if (t.metaStatus === 'PENDING') { <p class="alert warn">Meta la está revisando (suele tardar de minutos a unas horas). Pulsa <b>Actualizar estado</b> para ver si ya la aprobó.</p> }

              <div class="wa"><div class="bubble">
                @if (t.hasImage && imageUrl(t); as src) { <img [src]="src" alt="" /> }
                <p>{{ previewText(t.bodyText) }}</p>
                @if (t.footerText) { <small>{{ t.footerText }}</small> }
              </div></div>

              <!-- Pasos: 1 prueba, 2 masivo -->
              <div class="steps">
                <div class="step" [class.done]="!!t.testedAt && t.canMassSend">
                  <b>1 · Prueba a una persona</b>
                  <small>{{ t.canMassSend ? 'Prueba exitosa el ' + (t.testedAt | date: 'dd/MM HH:mm' : '-0500') + '.' : 'Obligatoria antes del envío masivo.' }}</small>
                </div>
                <div class="step" [class.done]="t.canMassSend">
                  <b>2 · Envío masivo</b>
                  <small>{{ t.canMassSend ? 'Habilitado: sube el Excel con nombre y teléfono.' : 'Se habilita después de la prueba.' }}</small>
                </div>
              </div>

              <div class="acts">
                <button class="btn-ghost sm" type="button" [disabled]="busy()" (click)="sync(t)">↻ Actualizar estado</button>
                @if (t.canManage && canAct()) {
                  <button class="btn-ghost sm" type="button" [disabled]="busy() || t.metaStatus !== 'APPROVED'" (click)="mode.set('test')"
                    [title]="t.metaStatus !== 'APPROVED' ? 'Se puede probar cuando Meta la apruebe' : 'Enviar a una sola persona'">Probar</button>
                  <button class="btn-grad sm" type="button" [disabled]="busy() || !t.canMassSend" (click)="startMass()"
                    [title]="t.canMassSend ? 'Enviar a muchas personas' : 'Primero haz una prueba exitosa'">Envío masivo</button>
                  <button class="btn-ghost sm" type="button" [disabled]="busy() || !!t.nextEditAt || t.metaStatus === 'PENDING'" (click)="startEdit(t)"
                    [title]="t.nextEditAt ? 'Podrás editarla desde ' + (t.nextEditAt | date: 'dd/MM HH:mm' : '-0500') : t.metaStatus === 'PENDING' ? 'Espera la revisión de Meta' : '1 edición por día'">
                    Editar{{ t.nextEditAt ? ' (desde ' + (t.nextEditAt | date: 'dd/MM HH:mm' : '-0500') + ')' : '' }}</button>
                  <button class="btn-ghost sm danger" type="button" [disabled]="busy()" (click)="archive(t)">Archivar</button>
                }
              </div>
              @if (msg(); as m) { <p class="alert" [class.err]="!m.ok" [class.ok]="m.ok">{{ m.text }}</p> }

              @if (mode() === 'test') {
                <form class="box" (ngSubmit)="test(t)">
                  <h4>Prueba a una sola persona</h4>
                  <div class="grid">
                    <label>Nombre<input class="input" name="tn" [ngModel]="tName()" (ngModelChange)="tName.set($event)" maxlength="60" placeholder="Ej.: Brayan" /></label>
                    <label>Celular (WhatsApp)<input class="input mono" name="tp" [ngModel]="tPhone()" (ngModelChange)="tPhone.set($event)" maxlength="20" placeholder="3001234567" /></label>
                  </div>
                  <div class="row">
                    <button class="btn-grad sm" type="submit" [disabled]="busy() || !tName().trim() || !tPhone().trim()">{{ busy() ? 'Enviando…' : 'Enviar prueba' }}</button>
                    <button class="btn-ghost sm" type="button" (click)="mode.set('view')">Cancelar</button>
                  </div>
                </form>
              }

              @if (mode() === 'mass') {
                <div class="box">
                  <h4>Envío masivo</h4>
                  <p class="hint">Sube un Excel (.xlsx) o CSV con las columnas <b>nombre</b> y <b>telefono</b> (fila 1 = encabezados). Máximo {{ res()?.rules?.maxDestinosPorEnvio }} personas. Primero se valida; nada se envía hasta que confirmes.</p>
                  <div class="row">
                    <input type="file" accept=".xlsx,.csv" (change)="pickExcel($event)" [disabled]="busy() || !!batch()" />
                    <button class="btn-ghost sm" type="button" (click)="downloadExample()">Descargar ejemplo</button>
                  </div>
                  @if (validation(); as v) {
                    <p class="sum"><b class="ok">{{ v.valid }} válidos</b> · <b [class.bad]="v.invalid > 0">{{ v.invalid }} con error</b> · {{ v.total }} filas
                      @if (!v.hasNameColumn && sel()?.bodyText?.includes(varName)) { · <span class="bad">sin columna nombre: se usará "cliente"</span> }</p>
                    <div class="table">
                      <div class="tr th"><span>Fila</span><span>Nombre</span><span>Teléfono</span><span>Estado</span></div>
                      @for (r of v.rows.slice(0, 200); track r.row) {
                        <div class="tr" [class.bad-row]="!r.ok"><span class="mono">{{ r.row }}</span><span>{{ r.name || '—' }}</span><span class="mono">{{ r.phoneMasked }}</span><span>{{ r.ok ? '✓ Válido' : r.error }}</span></div>
                      }
                    </div>
                    @if (v.rows.length > 200) { <small class="muted">Mostrando 200 de {{ v.rows.length }} filas.</small> }
                    @if (!batch()) {
                      <div class="row">
                        <button class="btn-grad sm" type="button" [disabled]="busy() || !v.valid" (click)="massSend(t, v)">Enviar a {{ v.valid }} personas</button>
                        <button class="btn-ghost sm" type="button" (click)="mode.set('view')">Cancelar</button>
                      </div>
                    }
                  }
                  @if (batch(); as b) {
                    <div class="progress"><i [style.width.%]="b.total ? ((b.sent + b.failed) / b.total) * 100 : 0"></i></div>
                    <p class="sum">{{ b.done ? 'Terminado' : 'Enviando…' }} · <b class="ok">{{ b.sent }} enviados</b> · <b [class.bad]="b.failed > 0">{{ b.failed }} fallidos</b> · de {{ b.total }}</p>
                  }
                </div>
              }

              <h4>Últimos envíos</h4>
              <div class="table">
                <div class="tr th sends"><span>Fecha</span><span>Tipo</span><span>Nombre</span><span>Teléfono</span><span>Resultado</span></div>
                @for (s of sends(); track s.id) {
                  <div class="tr sends"><span class="mono">{{ s.createdAt | date: 'dd/MM HH:mm' : '-0500' }}</span><span>{{ s.kind === 'TEST' ? 'Prueba' : 'Masivo' }}</span><span>{{ s.name || '—' }}</span><span class="mono">{{ s.phoneMasked }}</span>
                    <span [class.bad]="s.status !== 'SENT'" [title]="s.error || ''">{{ s.status === 'SENT' ? '✓ Enviado' : '✕ ' + (s.error || 'Falló') }}</span></div>
                } @empty { <div class="tr empty"><span>Sin envíos todavía.</span></div> }
              </div>
            </div>
          } @else {
            <div class="placeholder">
              <b>¿Cómo funciona?</b>
              <ol>
                <li><b>Crea</b> la plantilla (máximo {{ res()?.quota?.max ?? 3 }} por persona). Meta la revisa.</li>
                <li><b>Prueba</b> con una sola persona: nombre y celular.</li>
                <li>Si llegó bien, haz el <b>envío masivo</b> subiendo un Excel con nombre y teléfono.</li>
              </ol>
              <small class="muted">Solo se permite 1 modificación por día. Para enviar necesitas el permiso <b>Crear y enviar plantillas</b>.</small>
            </div>
          }
        </section>
      </div>
    </aside>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 60; }
    .scrim { position: absolute; inset: 0; background: rgba(6, 19, 35, .5); }
    .panel { position: absolute; top: 0; right: 0; bottom: 0; width: min(1040px, 100vw); display: flex; flex-direction: column; background: var(--panel); border-left: 1px solid var(--line); box-shadow: -24px 0 60px -30px rgba(6, 19, 35, .6); animation: slide .16s ease-out; }
    @keyframes slide { from { transform: translateX(24px); opacity: 0; } to { transform: none; opacity: 1; } }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 18px; border-bottom: 1px solid var(--line); background: linear-gradient(100deg, var(--jan-brand-navy), var(--jan-nav-selected)); color: #fff; }
    .top .muted { color: var(--jan-nav-muted); }
    .quota { margin-left: 10px; font-size: 11.5px; padding: 2px 10px; border-radius: 999px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); }
    .quota.full { background: rgba(var(--accent-rgb), .25); border-color: var(--accent); }
    .x { border: 0; background: none; color: #fff; font-size: 15px; cursor: pointer; }
    .body { flex: 1; min-height: 0; display: grid; grid-template-columns: 290px 1fr; }
    .list { border-right: 1px solid var(--line); overflow-y: auto; background: var(--bg-1); display: flex; flex-direction: column; }
    .new { margin: 12px; height: 36px; font-size: 13px; }
    .item { text-align: left; border: 0; border-bottom: 1px solid var(--line); border-left: 3px solid transparent; background: transparent; padding: 10px 12px; display: flex; flex-direction: column; gap: 5px; cursor: pointer; color: var(--text); font: inherit; }
    .item:hover { background: var(--bg-2); }
    .item.sel { background: rgba(var(--accent-rgb), .08); border-left-color: var(--accent-text); }
    .it-top { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
    .tags { display: flex; gap: 4px; flex-wrap: wrap; }
    .tags .tag { font-size: 10.5px; padding: 1px 7px; }
    .main { overflow-y: auto; padding: 16px 20px 28px; }
    .muted { color: var(--muted); font-size: 12px; }
    .pad { padding: 14px; }
    .mono { font-family: ui-monospace, monospace; }
    h3 { margin: 0; font-size: 16px; }
    h4 { margin: 18px 0 8px; font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); font-weight: 400; }
    .hint { margin: 6px 0 12px; font-size: 12.5px; color: var(--muted); }
    .hint b, .placeholder b { color: var(--text); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
    label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--muted); }
    .lbl { margin-top: 10px; }
    .area { min-height: 120px; padding: 10px 12px; resize: vertical; font: inherit; font-size: 13px; line-height: 1.45; }
    .check { flex-direction: row; align-items: center; margin-top: 8px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
    .sm { height: 32px; padding: 0 14px; font-size: 12.5px; }
    .btn-ghost.danger { color: var(--bad-text); border-color: color-mix(in srgb, var(--jan-danger-text) 35%, transparent); }
    .alert { margin: 10px 18px 0; padding: 8px 12px; border-radius: 6px; font-size: 12.5px; border: 1px solid var(--line); }
    .main .alert { margin: 10px 0 0; }
    .alert.err { color: var(--bad-text); background: var(--jan-danger-bg); border-color: color-mix(in srgb, var(--jan-danger-text) 30%, transparent); }
    .alert.warn { color: var(--warn-text); background: var(--jan-warning-bg); border-color: color-mix(in srgb, var(--jan-warning-text) 35%, transparent); }
    .alert.ok { color: var(--ok-text); background: var(--jan-success-bg); border-color: color-mix(in srgb, var(--jan-success-text) 30%, transparent); }
    .dh { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .wa { margin-top: 14px; padding: 18px; border-radius: 10px; background: #e5ddd5 url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="1" cy="1" r="1" fill="%23d8cfc6"/></svg>'); }
    .bubble { max-width: 340px; padding: 6px 8px 8px; border-radius: 8px; background: #fff; color: #111b21; box-shadow: 0 1px 1px rgba(0,0,0,.15); }
    .bubble img { display: block; width: 100%; max-height: 200px; object-fit: cover; border-radius: 6px; margin-bottom: 6px; }
    .bubble p { margin: 0; font-size: 13.5px; line-height: 1.4; white-space: pre-wrap; }
    .bubble small { display: block; margin-top: 6px; font-size: 11.5px; color: #667781; }
    .steps { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 14px; }
    .step { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--line); display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; }
    .step small { color: var(--muted); }
    .step.done { border-color: color-mix(in srgb, var(--jan-success-text) 45%, transparent); background: var(--jan-success-bg); }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .box { margin-top: 14px; padding: 14px; border-radius: 8px; border: 1px solid rgba(var(--accent-rgb), .4); background: var(--bg-1); }
    .box h4 { margin-top: 0; }
    .sum { margin: 10px 0 8px; font-size: 12.5px; }
    .ok { color: var(--ok-text); } .bad { color: var(--bad-text); }
    .table { border-radius: 8px; border: 1px solid var(--line); background: var(--panel); overflow: auto; max-height: 300px; }
    .tr { display: grid; grid-template-columns: 60px 1.2fr 140px 1.4fr; gap: 12px; padding: 9px 14px; border-bottom: 1px solid var(--line); font-size: 12.5px; align-items: center; }
    .tr.sends { grid-template-columns: 100px 80px 1fr 120px 1.3fr; }
    .tr:last-child { border-bottom: 0; }
    .th { position: sticky; top: 0; background: var(--panel); font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
    .tr.bad-row { color: var(--bad-text); }
    .tr.empty { display: block; color: var(--muted); }
    .progress { height: 8px; border-radius: 999px; background: var(--bg-2); overflow: hidden; margin-top: 12px; }
    .progress i { display: block; height: 100%; background: linear-gradient(90deg, var(--accent), var(--jan-gold-hover)); transition: width .3s; }
    .placeholder { max-width: 520px; margin: 40px auto; padding: 20px; border: 1px dashed var(--line); border-radius: 10px; font-size: 13px; color: var(--muted); }
    .placeholder ol { padding-left: 18px; line-height: 1.8; }
    @media (max-width: 820px) {
      .body { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
      .list { max-height: 34vh; border-right: 0; border-bottom: 1px solid var(--line); }
      .grid, .steps { grid-template-columns: 1fr; }
    }
  `,
})
export class TemplatesPanel {
  private readonly dlg = viewChild.required(ConfirmDialog);
  private readonly api = inject(ApiService);
  readonly agentCode = input.required<string>();
  readonly agentName = input.required<string>();
  readonly close = output<void>();
  protected readonly varName = VAR;

  protected readonly res = signal<ListRes | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly mode = signal<'view' | 'new' | 'edit' | 'test' | 'mass'>('view');
  private readonly selId = signal<string | null>(null);
  protected readonly sel = computed(() => this.res()?.data.find((t) => t.id === this.selId()) ?? null);
  protected readonly sends = signal<Send[]>([]);

  // formulario
  protected readonly fTitle = signal('');
  protected readonly fCategory = signal<'UTILITY' | 'MARKETING'>('UTILITY');
  protected readonly fBody = signal('');
  protected readonly fFooter = signal('');
  protected readonly fImage = signal<File | null>(null);
  protected readonly fRemoveImage = signal(false);
  protected readonly previewImg = signal<string | null>(null);
  protected readonly formMsg = signal('');
  // prueba / masivo
  protected readonly tName = signal('');
  protected readonly tPhone = signal('');
  protected readonly validation = signal<Validation | null>(null);
  protected readonly batch = signal<Batch | null>(null);
  private timer: ReturnType<typeof setInterval> | null = null;

  protected readonly canAct = computed(() => !!this.res()?.skillEnabled && !!this.res()?.channel);
  protected readonly canCreate = computed(() => { const r = this.res(); return !!r && this.canAct() && r.quota.used < r.quota.max; });
  protected createHint() {
    const r = this.res();
    if (!r) return '';
    if (!this.canAct()) return 'La habilidad está en mantenimiento o el agente no tiene número conectado';
    return `Ya tienes ${r.quota.used} de ${r.quota.max} plantillas. Archiva una para crear otra.`;
  }

  constructor() {
    queueMicrotask(() => void this.load());
    inject(DestroyRef).onDestroy(() => { if (this.timer) clearInterval(this.timer); });
  }

  protected st(t: Tpl) { return STATUS[t.metaStatus] ?? { label: t.metaStatus, tone: 'orange' }; }
  protected previewText(body: string) { return body.replace(VAR, 'Juan'); }
  /** Imagenes de encabezado ya descargadas con el token (<img> no puede mandar Authorization). */
  private readonly imgs = signal<Record<string, string>>({});
  private imgKey(t: Tpl) { return `/admin/templates/${t.id}/image?v=${encodeURIComponent(t.lastEditedAt ?? t.createdAt)}`; }
  /** URL blob de la imagen; null mientras carga. */
  protected imageUrl(t: Tpl): string | null { return this.imgs()[this.imgKey(t)] ?? null; }
  private async loadImages(list: Tpl[]) {
    for (const t of list) {
      if (!t.hasImage) continue;
      const key = this.imgKey(t);
      if (this.imgs()[key]) continue;
      const u = await this.api.blobUrl(key);
      if (u) this.imgs.update((m) => ({ ...m, [key]: u }));
    }
  }

  private err(e: unknown) {
    const m = (e as { error?: { message?: string | string[] } })?.error?.message;
    return Array.isArray(m) ? m.join(' · ') : (m ?? 'No se pudo completar la operación.');
  }

  protected async load(keep = true) {
    this.loading.set(true);
    try {
      this.res.set(await this.api.get<ListRes>(`/admin/templates?agent=${encodeURIComponent(this.agentCode())}`));
      void this.loadImages(this.res()?.data ?? []);
      this.error.set('');
      if (!keep || !this.sel()) this.selId.set(this.res()?.data[0]?.id ?? null);
      if (this.sel()) void this.loadSends();
    } catch (e) {
      this.error.set(this.err(e));
    } finally {
      this.loading.set(false);
    }
  }

  private async loadSends() {
    const id = this.selId();
    if (!id) return;
    try { this.sends.set((await this.api.get<{ data: Send[] }>(`/admin/templates/${id}/sends`)).data); } catch { this.sends.set([]); }
  }

  protected pick(t: Tpl) {
    this.selId.set(t.id);
    this.mode.set('view');
    this.msg.set(null);
    this.validation.set(null);
    this.batch.set(null);
    void this.loadSends();
  }

  private resetForm() {
    this.fTitle.set(''); this.fCategory.set('UTILITY'); this.fBody.set(''); this.fFooter.set('');
    this.fImage.set(null); this.fRemoveImage.set(false); this.previewImg.set(null); this.formMsg.set('');
  }
  protected startNew() { this.resetForm(); this.mode.set('new'); }
  protected startEdit(t: Tpl) {
    this.resetForm();
    this.fTitle.set(t.title); this.fCategory.set(t.category as 'UTILITY' | 'MARKETING'); this.fBody.set(t.bodyText); this.fFooter.set(t.footerText ?? '');
    if (t.hasImage) this.previewImg.set(this.imageUrl(t));
    this.mode.set('edit');
  }
  protected cancelForm() { this.mode.set('view'); }
  protected insertVar() { this.fBody.update((b) => (b.includes(VAR) ? b : `${b}${b && !b.endsWith(' ') ? ' ' : ''}${VAR} `)); }

  protected pickImage(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    if (f && f.size > 5 * 1024 * 1024) { this.formMsg.set('La imagen no puede superar 5 MB.'); return; }
    this.fImage.set(f);
    this.previewImg.set(f ? URL.createObjectURL(f) : this.mode() === 'edit' && this.sel()?.hasImage ? this.imageUrl(this.sel()!) : null);
  }

  protected async save() {
    const fd = new FormData();
    if (this.mode() === 'new') fd.append('title', this.fTitle().trim());
    fd.append('category', this.fCategory());
    fd.append('bodyText', this.fBody().trim());
    if (this.fFooter().trim()) fd.append('footerText', this.fFooter().trim());
    if (this.fImage()) fd.append('image', this.fImage()!);
    if (this.mode() === 'edit' && this.fRemoveImage()) fd.append('removeImage', 'true');
    this.busy.set(true); this.formMsg.set('');
    try {
      const r = this.mode() === 'new'
        ? await this.api.post<{ data: Tpl }>(`/admin/templates?agent=${encodeURIComponent(this.agentCode())}`, fd)
        : await this.api.patch<{ data: Tpl }>(`/admin/templates/${this.selId()}`, fd);
      this.selId.set(r.data.id);
      this.mode.set('view');
      this.msg.set({ ok: true, text: 'Enviada a Meta para revisión. Cuando la aprueben podrás probarla.' });
      await this.load();
    } catch (e) {
      this.formMsg.set(this.err(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async sync(t: Tpl) {
    this.busy.set(true);
    try { await this.api.post(`/admin/templates/${t.id}/sync`, {}); await this.load(); this.msg.set({ ok: true, text: `Estado actualizado: ${this.st(this.sel() ?? t).label}.` }); }
    catch (e) { this.msg.set({ ok: false, text: this.err(e) }); }
    finally { this.busy.set(false); }
  }

  protected async test(t: Tpl) {
    this.busy.set(true);
    try {
      const r = await this.api.post<{ data: { to: string } }>(`/admin/templates/${t.id}/test`, { name: this.tName().trim(), phone: this.tPhone().trim() });
      this.msg.set({ ok: true, text: `Prueba enviada a ${r.data.to}. Revisa que haya llegado bien: el envío masivo ya está habilitado.` });
      this.mode.set('view');
      await this.load();
    } catch (e) {
      this.msg.set({ ok: false, text: this.err(e) });
    } finally {
      this.busy.set(false);
    }
  }

  protected startMass() { this.validation.set(null); this.batch.set(null); this.msg.set(null); this.mode.set('mass'); }

  protected async pickExcel(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    this.busy.set(true); this.msg.set(null);
    try { this.validation.set((await this.api.post<{ data: Validation }>('/admin/templates/recipients/validate', fd)).data); }
    catch (e) { this.validation.set(null); this.msg.set({ ok: false, text: this.err(e) }); }
    finally { this.busy.set(false); (ev.target as HTMLInputElement).value = ''; }
  }

  protected downloadExample() {
    const csv = '\uFEFFnombre;telefono\nJuan Pérez;3001234567\nMaría Gómez;3109876543\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'destinatarios-ejemplo.csv';
    a.click();
  }

  protected async massSend(t: Tpl, v: Validation) {
    const recipients = v.rows.filter((r) => r.ok).map((r) => ({ name: r.name, phone: r.phone }));
    const okSend = await this.dlg().ask({
      title: 'Enviar plantilla',
      message: `Se enviará «${t.title}» a ${recipients.length} personas por WhatsApp.`,
      detail: 'Cada mensaje tiene costo en Meta y no se puede deshacer.',
      confirmLabel: 'Enviar',
      danger: true,
    });
    if (!okSend) return;
    this.busy.set(true);
    try {
      const r = await this.api.post<{ data: Batch }>(`/admin/templates/${t.id}/send`, { recipients });
      this.batch.set(r.data);
      this.timer = setInterval(() => void this.poll(r.data.id), 2000);
    } catch (e) {
      this.msg.set({ ok: false, text: this.err(e) });
    } finally {
      this.busy.set(false);
    }
  }

  private async poll(id: string) {
    try {
      const b = (await this.api.get<{ data: Batch }>(`/admin/templates/batches/${id}`)).data;
      this.batch.set(b);
      if (b.done && this.timer) { clearInterval(this.timer); this.timer = null; await this.load(); }
    } catch { /* reintenta en el siguiente ciclo */ }
  }

  protected async archive(t: Tpl) {
    const okArch = await this.dlg().ask({
      title: 'Archivar plantilla',
      message: `¿Archivar «${t.title}»? Deja de verse aquí y libera uno de tus 3 cupos.`,
      detail: 'No se borra: queda archivada.',
      confirmLabel: 'Archivar',
    });
    if (!okArch) return;
    this.busy.set(true);
    try { await this.api.post(`/admin/templates/${t.id}/archive`, {}); this.selId.set(null); this.mode.set('view'); await this.load(false); }
    catch (e) { this.msg.set({ ok: false, text: this.err(e) }); }
    finally { this.busy.set(false); }
  }
}
