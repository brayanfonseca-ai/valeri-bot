import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { TopSearchService } from '../../core/top-search.service';
import { AgentSwitcher, ULTIMA_CONSOLA } from './agent-switcher';
import { TemplatesPanel } from './templates-panel';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';

/**
 * Consola de Valeri EN VIVO: muestra lo que pasa en WhatsApp (numero Pharitech/Pruebas).
 * Valeri guarda cada mensaje en su base `valeri_bot`; el backend del portal la lee (solo lectura)
 * y esta pantalla la consulta cada pocos segundos. Mismo diseno que la consola de Paula.
 */
interface Conv {
  id: string; name: string; phone: string; status: 'Activa' | 'Cerrada'; mode: string;
  verified: boolean; verifiedAt: string | null; phoneDeclared: string | null;
  startedAt: string; lastActivityAt: string; closedAt: string | null; closeReason: string | null;
  messageCount: number; last: string; lastFrom: 'user' | 'bot';
}
interface Msg { id: string; from: 'user' | 'bot'; type: string; text: string; at: string; }

const TABS = ['Todas', 'Activas', 'Cerradas'] as const;
type Tab = (typeof TABS)[number];
const POLL_MS = 4000;

@Component({
  selector: 'ph-valeri-live',
  imports: [FormsModule, DatePipe, Icon, AgentSwitcher, TemplatesPanel],
  template: `
    <div class="console">
      <header class="bar">
        <!-- Lanzador de agentes (estilo Google): agente actual + cuadrícula con todos -->
        <div class="bar-left">
          <ph-agent-switcher code="valeri" />
          @if (canTemplates()) {
            <button type="button" class="bar-item" (click)="showTemplates.set(true)" title="Crear y enviar plantillas de WhatsApp">📨 Plantillas</button>
          }
        </div>

        <nav class="tabs">
          @for (t of tabs; track t) {
            <button type="button" [class.on]="tab() === t" (click)="tab.set(t)">{{ t }} <small>{{ count(t) }}</small></button>
          }
          <select class="mode" [ngModel]="mode()" (ngModelChange)="mode.set($event)" aria-label="Modo">
            <option value="">Todos los modos</option><option>Menú</option><option>Agente IA</option>
          </select>
          @if (error()) { <span class="dot-off" [title]="error()">● sin conexión</span> }
        </nav>
      </header>

      @if (showTemplates()) { <ph-templates-panel agentCode="valeri" agentName="Valeri" (close)="showTemplates.set(false)" /> }

      <div class="panes" [class.has-sel]="!!selected()">
        <aside class="list">
          <div class="lh"><b>Conversaciones</b><span class="mono">{{ list().length }}</span></div>

          <div class="items">
            @for (c of list(); track c.id) {
              <button type="button" class="item" [class.sel]="selectedId() === c.id" (click)="select(c.id)">
                <div class="it-top"><b>{{ c.name }}</b><small class="mono">{{ c.lastActivityAt | date: 'HH:mm' }}</small></div>
                <p>{{ c.lastFrom === 'bot' ? 'Valeri: ' : '' }}{{ c.last || '—' }}</p>
                <div class="pills">
                  <span class="p" [class.p-on]="c.status === 'Activa'">{{ c.status }}</span>
                  <span class="p p-mode">{{ c.mode }}</span>
                  <span class="p p-flow mono">{{ c.messageCount }} msj</span>
                  @if (c.verified) { <span class="p p-who">Verificado</span> } @else { <span class="p p-none">Sin verificar</span> }
                </div>
              </button>
            } @empty {
              <p class="empty">
                @if (loaded()) { Aún no hay conversaciones. Escribe al +57 333 812 4152 por WhatsApp y aparecerá aquí. }
                @else { Cargando… }
              </p>
            }
          </div>
        </aside>

        <section class="chat">
          @if (selected(); as c) {
            <header class="ch">
              <div class="ch-l">
                <button type="button" class="back" (click)="selectedId.set(null)" aria-label="Volver a la lista">←</button>
                <div>
                  <b>{{ c.name }}</b>
                  <small class="mono">{{ c.phone }} · inicio {{ c.startedAt | date: 'dd MMM, HH:mm' }}</small>
                </div>
              </div>
            </header>

            <div class="msgs">
              @for (m of messages(); track m.id) {
                <div class="msg" [class]="'msg ' + m.from">
                  <span class="who">{{ m.from === 'user' ? c.name : 'Valeri' }}</span>
                  <p>{{ m.text }}</p>
                  <small class="mono">{{ m.at | date: 'HH:mm:ss' }}</small>
                </div>
              } @empty {
                <p class="muted">Sin mensajes en esta conversación.</p>
              }
            </div>

            <div class="hint">
              Vista en vivo de solo lectura: se actualiza cada {{ pollSeconds }} s. Valeri responde de forma automática en WhatsApp.
            </div>
          } @else {
            <div class="placeholder">
              <ph-icon name="bot" [size]="34" />
              <p>Selecciona una conversación.</p>
            </div>
          }
        </section>

        <aside class="detail">
          <div class="lh"><b>Detalle</b></div>
          @if (selected(); as c) {
            <dl>
              <dt>WhatsApp</dt><dd class="mono">{{ c.phone }}</dd>
              <dt>Identidad</dt><dd>{{ c.verified ? 'Verificado' : 'Sin verificar' }}</dd>
              @if (c.verifiedAt) { <dt>Verificado el</dt><dd class="mono">{{ c.verifiedAt | date: 'dd/MM/yyyy HH:mm' }}</dd> }
              @if (c.phoneDeclared) { <dt>Celular declarado</dt><dd class="mono">{{ c.phoneDeclared }}</dd> }
              <dt>Estado</dt><dd>{{ c.status }}</dd>
              @if (c.closeReason) { <dt>Cierre</dt><dd>{{ c.closeReason }}</dd> }
              <dt>Modo</dt><dd>{{ c.mode }}</dd>
              <dt>Mensajes</dt><dd class="mono">{{ c.messageCount }}</dd>
              <dt>Última actividad</dt><dd class="mono">{{ c.lastActivityAt | date: 'dd/MM HH:mm:ss' }}</dd>
            </dl>
          } @else {
            <p class="muted">Sin selección.</p>
          }
        </aside>
      </div>
    </div>
  `,
  styleUrl: './paula-mock.scss',

})
export class ValeriLive {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  /** Plantillas de WhatsApp: solo con el permiso templates.manage (Roles → Matriz). */
  protected readonly canTemplates = computed(() => this.auth.can('templates.manage'));
  protected readonly showTemplates = signal(false);
  protected readonly tabs = TABS;
  protected readonly pollSeconds = POLL_MS / 1000;

  protected readonly convs = signal<Conv[]>([]);
  protected readonly messages = signal<Msg[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  protected readonly tab = signal<Tab>('Todas');
  /** La búsqueda de conversaciones usa el buscador de la barra superior del portal. */
  private readonly search = inject(TopSearchService);
  protected readonly q = this.search.q;
  protected readonly mode = signal('');
  protected readonly selectedId = signal<string | null>(null);

  protected readonly list = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.convs().filter((c) => {
      if (this.tab() === 'Activas' && c.status !== 'Activa') return false;
      if (this.tab() === 'Cerradas' && c.status !== 'Cerrada') return false;
      if (this.mode() && c.mode !== this.mode()) return false;
      return !q || c.name.toLowerCase().includes(q) || c.phone.includes(q);
    });
  });
  protected readonly selected = computed(() => this.convs().find((c) => c.id === this.selectedId()) ?? null);
  protected readonly counts = computed(() => ({
    active: this.convs().filter((c) => c.status === 'Activa').length,
    verified: new Set(this.convs().filter((c) => c.verified).map((c) => c.phone)).size,
  }));

  constructor() {
    localStorage.setItem(ULTIMA_CONSOLA, 'valeri');
    this.search.claim('Buscar conversación por nombre o últimos 4 dígitos…');
    void this.tick();
    const timer = setInterval(() => void this.tick(), POLL_MS);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); this.search.release(); });
  }

  protected count(t: Tab) {
    if (t === 'Activas') return this.convs().filter((c) => c.status === 'Activa').length;
    if (t === 'Cerradas') return this.convs().filter((c) => c.status === 'Cerrada').length;
    return this.convs().length;
  }

  protected clear() {
    this.q.set(''); this.mode.set('');
  }

  protected select(id: string) {
    this.selectedId.set(id);
    this.messages.set([]);
    void this.loadMessages();
  }

  private async tick() {
    try {
      const res = await this.api.get<{ data: Conv[] }>('/admin/valeri/conversations');
      this.convs.set(res.data);
      this.error.set('');
      await this.loadMessages();
    } catch (err) {
      const m = (err as { error?: { message?: string } })?.error?.message;
      this.error.set(m ?? 'No se pudo consultar el servidor.');
    } finally {
      this.loaded.set(true);
    }
  }

  private async loadMessages() {
    const id = this.selectedId();
    if (!id) return;
    const res = await this.api.get<{ data: Msg[] }>(`/admin/valeri/conversations/${id}/messages`);
    if (this.selectedId() === id) this.messages.set(res.data);
  }
}
