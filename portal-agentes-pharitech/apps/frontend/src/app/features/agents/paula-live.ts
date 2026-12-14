import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { uuid } from '../../core/ids';
import { TopSearchService } from '../../core/top-search.service';
import { GovernanceStore } from '../config/governance.store';
import { Icon } from '../../shared/icon';
import { AgentSwitcher, ULTIMA_CONSOLA } from './agent-switcher';
import { TemplatesPanel } from './templates-panel';
import { PaulaQuickReplies } from './paula-quick-replies';
import { autocorregirAlEscribir, corregirTexto } from './paula-text-correction';
import {
  SugerenciaPalabra, aplicarSugerencia, corregirTextoSpell, corregirUltimaPalabraSiCargado, precargarDiccionario, sugerenciasUltimaPalabra,
} from './paula-spell-correction';
import { PaulaAlerts } from './paula-alerts';
import { PaulaConversation, PaulaMode } from './paula-types';
import { auditActionLabel, flowLabel, modeLabel, statusLabel } from './paula-labels';
import { ActivatedRoute } from '@angular/router';

/**
 * Consola de Paula EN VIVO (atención por WhatsApp con asesores). Lee y opera contra
 * /admin/paula/*. Permisos: conversations.operate (tomar, escribir, notas, devolver, cerrar,
 * crear/editar directorio) y conversations.assign (asignar a otros, autorizar, eliminar directorio).
 */
type Mode = PaulaMode;
type View = 'mine' | 'unassigned' | 'all' | 'closed';
type TabKey = View | 'directory';

export type { PaulaConversation };
interface PaulaMessage {
  id: string; from: 'user' | 'bot' | 'advisor' | 'note' | 'system'; type: string; text: string; at: string;
  authorName: string | null; authorId: string | null; deleted: boolean; deletedAt: string | null; deliveryStatus: string | null;
}
interface AuditItem { id: string; action: string; actorType: string; actorName: string | null; at: string; }
interface QueueStatus { pending: number; sending: number; sent: number; failed: number; oldestPendingAgeMs: number | null; }
interface PaulaStatus { configured: boolean; queue: QueueStatus; }
interface DirEntry {
  id: string; username: string; phone: string | null; phoneE164: string | null; nit: string | null; bsuid: string | null;
  displayName: string | null; authStatus: string; state: string; createdAt: string; updatedAt: string;
}
interface PendingMsg { key: string; clientMessageId: string; text: string; note: boolean; state: 'sending' | 'failed'; at: string; error?: string; }
interface ConfirmSpec { title: string; body: string; confirm: string; danger?: boolean; withReason?: boolean; run: (reason?: string) => Promise<void>; }
interface Toast { id: number; text: string; tone: 'ok' | 'err' | 'info'; }

const POLL_MS = 4000;
const TABS: { key: TabKey; label: string }[] = [
  { key: 'mine', label: 'Mis conversaciones' },
  { key: 'unassigned', label: 'Sin asignar' },
  { key: 'all', label: 'Todas' },
  { key: 'closed', label: 'Cerradas' },
  { key: 'directory', label: 'Directorio' },
];
const MODES: { key: Mode; label: string }[] = [
  { key: 'AUTOMATIC', label: 'Paula' },
  { key: 'AGENT', label: 'Agente IA' },
  { key: 'MANUAL', label: 'Asesor' },
];
const PAGE_SIZE = 30;
const STATUS_FILTERS: { key: string; label: string }[] = [
  { key: '', label: 'Todos los estados' },
  { key: 'ACTIVE', label: 'Activa' },
  { key: 'PENDING_TIMEOUT', label: 'Por vencer' },
  { key: 'CLOSED', label: 'Cerrada' },
  { key: 'ERROR', label: 'Error' },
];
const DIR_FILTERS = [
  { key: 'all', label: 'Todos' },
  { key: 'pending', label: 'Pendientes' },
  { key: 'authorized', label: 'Autorizados' },
  { key: 'not_authorized', label: 'No autorizados' },
];

function errText(e: unknown, fallback: string): string {
  const m = (e as { error?: { message?: string | string[] }; message?: string })?.error?.message;
  if (Array.isArray(m)) return m.join(' ');
  return m || fallback;
}

@Component({
  selector: 'ph-paula-live',
  imports: [FormsModule, DatePipe, Icon, AgentSwitcher, TemplatesPanel],
  templateUrl: './paula-live.html',
  styleUrl: './paula-live.scss',
})
export class PaulaLive {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly store = inject(GovernanceStore);
  private readonly search = inject(TopSearchService);
  protected readonly quick = inject(PaulaQuickReplies);
  private readonly alerts = inject(PaulaAlerts);
  private readonly route = inject(ActivatedRoute);

  protected readonly flowLabel = flowLabel;
  protected readonly statusLabel = statusLabel;
  protected readonly modeLabel = modeLabel;
  protected readonly auditActionLabel = auditActionLabel;
  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly tabs = TABS;
  protected readonly modes = MODES;
  protected readonly dirFilters = DIR_FILTERS;
  protected readonly pollSeconds = POLL_MS / 1000;
  protected readonly Math = Math;

  // Permisos (SUPERADMIN puede todo)
  private readonly isSuper = computed(() => this.auth.user()?.role === 'SUPERADMIN');
  protected readonly canOperate = computed(() => this.isSuper() || this.auth.can('conversations.operate'));
  protected readonly canAssign = computed(() => this.isSuper() || this.auth.can('conversations.assign'));
  protected readonly canTemplates = computed(() => this.auth.can('templates.manage'));
  protected readonly meId = computed(() => this.auth.user()?.id ?? '');
  /** En la base de Paula el asesor JAN se guarda como usuario espejo "jan-<uuid>". */
  private isMine(c: PaulaConversation) {
    const me = this.meId();
    return !!me && (c.assignedTo === me || c.assignedTo === `jan-${me}`);
  }

  // Estado general
  protected readonly tab = signal<TabKey>('mine');
  protected readonly q = this.search.q;
  protected readonly modeFilter = signal<Mode | ''>('');
  protected readonly statusFilter = signal('');
  /** Tamaño de página vigente ("Cargar más" suma 30). El sondeo recarga hasta ese tamaño. */
  private readonly pageLimit = signal(PAGE_SIZE);
  protected readonly hasMore = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly showTemplates = signal(false);
  protected readonly showDetail = signal(false);
  protected readonly now = signal(Date.now());
  protected readonly status = signal<PaulaStatus | null>(null);
  protected readonly configured = computed(() => this.status()?.configured !== false);

  // Conversaciones
  protected readonly convs = signal<PaulaConversation[]>([]);
  /** Conversaciones que requieren atención (asesor pedido o agente IA), compartidas con la campana. */
  protected readonly unassigned = this.alerts.attention;
  protected readonly loaded = signal(false);
  protected readonly listError = signal('');
  protected readonly selectedId = signal<string | null>(null);
  private readonly selectedSnapshot = signal<PaulaConversation | null>(null);
  protected readonly selected = computed(() => {
    const id = this.selectedId();
    if (!id) return null;
    // Se usa la copia más reciente (mayor versión): al tomarla, la conversación sale de "Sin asignar"
    // y no debe quedarse la copia vieja (modo Paula, sin asesor) bloqueando el composer.
    const snap = this.selectedSnapshot();
    const found = [this.convs().find((c) => c.id === id), this.unassigned().find((c) => c.id === id), snap?.id === id ? snap : undefined]
      .filter((c): c is PaulaConversation => !!c);
    if (!found.length) return null;
    return found.reduce((a, b) => (Number(b.version ?? 0) > Number(a.version ?? 0) ? b : a));
  });
  protected readonly needsCount = this.alerts.needsCount;
  /** La búsqueda y los filtros de estado/modo los aplica el servidor (así también cubren las páginas no cargadas). */
  protected readonly list = computed(() => this.convs());
  protected readonly filtering = computed(() => !!this.q().trim() || !!this.modeFilter() || !!this.statusFilter());

  // Mensajes
  /** Últimos mensajes (los trae el sondeo) y bloque de mensajes anteriores cargado a demanda. */
  private readonly latest = signal<PaulaMessage[]>([]);
  private readonly older = signal<PaulaMessage[]>([]);
  protected readonly messages = computed(() => {
    const ids = new Set(this.latest().map((m) => m.id));
    return [...this.older().filter((m) => !ids.has(m.id)), ...this.latest()];
  });
  protected readonly hasOlder = signal(false);
  protected readonly loadingOlder = signal(false);
  protected readonly msgsLoading = signal(false);
  protected readonly msgsError = signal('');
  protected readonly pending = signal<PendingMsg[]>([]);
  protected readonly stickBottom = signal(true);
  private readonly msgsBox = viewChild<ElementRef<HTMLElement>>('msgsBox');
  private readonly composerBox = viewChild<ElementRef<HTMLTextAreaElement>>('composerBox');
  protected readonly pendingForSelected = computed(() => this.pending().filter((p) => p.key.startsWith(this.selectedId() + ':')));
  protected readonly lastMsgKey = computed(() => `${this.messages().length}/${this.pendingForSelected().length}`);

  // Composer
  protected readonly draft = signal('');
  protected readonly noteMode = signal(false);
  protected readonly showQuick = signal(false);
  protected readonly qrTitle = signal('');
  protected readonly qrText = signal('');
  protected readonly qrEditId = signal<string | null>(null);
  /** Sugerencias del diccionario español (nspell) para la palabra que se está escribiendo. */
  protected readonly sugerencias = signal<SugerenciaPalabra | null>(null);
  protected readonly suggestion = computed(() => {
    const d = this.draft();
    if (!d.trim()) return '';
    const fixed = corregirTexto(d);
    return fixed !== d ? fixed : '';
  });
  protected readonly composerVisible = computed(() => {
    const c = this.selected();
    return !!c && c.status !== 'Cerrada' && this.configured() && this.canOperate()
      && c.mode === 'MANUAL' && (this.isMine(c) || this.canAssign());
  });

  // Acciones
  protected readonly busy = signal(false);
  protected readonly actionError = signal('');
  protected readonly assignUserId = signal('');
  protected readonly confirmSpec = signal<ConfirmSpec | null>(null);
  protected readonly confirmReason = signal('');
  /** Línea de tiempo de auditoría de la conversación (solo quien puede asignar: supervisor/admin). */
  protected readonly audit = signal<AuditItem[]>([]);
  protected readonly auditError = signal('');
  protected readonly copied = signal(false);
  private auditFor = '';
  private readonly confirmDlg = viewChild<ElementRef<HTMLDialogElement>>('confirmDlg');
  private readonly drawerDlg = viewChild<ElementRef<HTMLDialogElement>>('drawerDlg');
  protected readonly modalOpen = signal(false);
  protected readonly assignees = computed(() =>
    this.store.users().filter((u) => u.status === 'Activo').sort((a, b) => a.name.localeCompare(b.name, 'es')));

  /** Tomar: sin asesor (o, con permiso de asignar, de otro asesor). Una cerrada por inactividad dentro de 24 h se reactiva al tomarla. */
  protected readonly canTake = computed(() => {
    const c = this.selected();
    if (!c || !this.canOperate() || !this.configured()) return false;
    if (c.status === 'Cerrada' && !c.reactivable) return false;
    return !c.assignedTo || (this.canAssign() && !this.isMine(c));
  });
  protected readonly takeIsPrimary = computed(() => {
    const c = this.selected();
    return this.canTake() && !!c && (c.needsAdvisor || !c.assignedTo) && !this.composerVisible();
  });
  protected readonly canReturn = computed(() => {
    const c = this.selected();
    return !!c && this.canOperate() && this.configured() && c.status !== 'Cerrada' && c.mode === 'MANUAL'
      && (this.isMine(c) || this.canAssign());
  });
  protected readonly canClose = computed(() => {
    const c = this.selected();
    return !!c && this.canOperate() && this.configured() && c.status !== 'Cerrada'
      && (this.isMine(c) || this.canAssign());
  });
  protected readonly canAssignSel = computed(() => {
    const c = this.selected();
    return !!c && this.canAssign() && this.configured() && c.status !== 'Cerrada';
  });

  // Toasts y región viva
  protected readonly toasts = signal<Toast[]>([]);
  protected readonly liveMsg = signal('');
  private toastSeq = 0;

  // Directorio
  protected readonly dir = signal<DirEntry[]>([]);
  protected readonly dirLoaded = signal(false);
  protected readonly dirError = signal('');
  protected readonly dirFilter = signal('all');
  protected readonly dirEditing = signal<DirEntry | null>(null);
  protected readonly dirForm = signal({ username: '', displayName: '', phoneE164: '', nit: '', bsuid: '' });
  protected readonly dirFormError = signal('');
  protected readonly canDirWrite = computed(() => this.canOperate() && this.configured());
  protected readonly canDirAuth = computed(() => this.canAssign() && this.configured());

  // Internos
  private ticking = false;
  private audio: AudioContext | null = null;
  private lastMsgId: string | null = null;

  constructor() {
    localStorage.setItem(ULTIMA_CONSOLA, 'paula');
    this.search.claim('Buscar conversación por nombre, teléfono o NIT…');
    this.quick.load();
    precargarDiccionario();
    this.alerts.start();

    void this.tick();
    const timer = setInterval(() => { if (!document.hidden) void this.tick(); }, POLL_MS);
    // Reconexión: al volver a la pestaña o recuperar la red se refresca todo (equivale al refresh tras reconectar el socket).
    const onVisible = () => { if (!document.hidden) void this.tick(); };
    const onOnline = () => void this.tick();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      this.search.release();
      void this.audio?.close().catch(() => undefined);
    });

    // Nuevas solicitudes de asesor: toast + sonido (el aviso de la campana lo genera PaulaAlerts).
    let lastSeq = this.alerts.fresh()?.seq ?? 0;
    effect(() => {
      const f = this.alerts.fresh();
      if (!f || f.seq === lastSeq) return;
      lastSeq = f.seq;
      const text = f.items.length === 1 ? `${f.items[0].name} necesita un asesor.` : `${f.items.length} conversaciones necesitan un asesor.`;
      this.toast(text, 'info');
      this.liveMsg.set(text);
      this.ping();
    });

    // Lista: búsqueda (con retardo), modo y estado se aplican en el servidor; al cambiar vuelve a la primera página.
    let firstFilter = true;
    effect((onCleanup) => {
      this.q(); this.modeFilter(); this.statusFilter();
      if (firstFilter) { firstFilter = false; return; }
      if (this.tab() === 'directory') return;
      const t = setTimeout(() => {
        this.pageLimit.set(PAGE_SIZE); this.loaded.set(false); void this.tick();
      }, 300);
      onCleanup(() => clearTimeout(t));
    });

    // Enlace desde la campana (?sessionId=…): abre esa conversación.
    const sid = this.route.snapshot.queryParamMap.get('sessionId');
    if (sid) void this.openById(sid);

    // Directorio: recarga al entrar, al cambiar filtro o búsqueda (con retardo)
    effect((onCleanup) => {
      if (this.tab() !== 'directory') return;
      this.dirFilter(); this.q();
      const t = setTimeout(() => void this.loadDirectory(), 300);
      onCleanup(() => clearTimeout(t));
    });

    // Desplaza el chat al final si el asesor estaba al final
    effect(() => {
      this.lastMsgKey();
      if (!this.stickBottom()) return;
      setTimeout(() => {
        const el = this.msgsBox()?.nativeElement;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }

  // ---------- Utilidades de presentación ----------
  protected maskPhone(p: string | null | undefined) {
    if (p && p.includes('•')) return p; // el backend ya lo envía enmascarado ("••• ••• 1234")
    const d = (p ?? '').replace(/\D/g, '');
    return d.length > 4 ? `•••• ${d.slice(-4)}` : d ? '••••' : '—';
  }
  protected maskNit(n: string | null | undefined) {
    const d = (n ?? '').trim();
    return d.length > 3 ? `${'•'.repeat(Math.min(d.length - 3, 6))}${d.slice(-3)}` : d || '—';
  }
  protected ago(iso: string | null | undefined) {
    if (!iso) return '—';
    const s = Math.max(0, Math.round((this.now() - new Date(iso).getTime()) / 1000));
    if (s < 45) return 'ahora';
    const m = Math.round(s / 60);
    if (m < 60) return `hace ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return `hace ${d} d`;
  }
  protected modeTone(c: PaulaConversation) {
    if (c.status === 'Cerrada') return 'dim';
    return c.mode === 'MANUAL' ? 'tone-orange' : c.mode === 'AGENT' ? 'tone-blue' : 'tone-green';
  }
  protected modeText(c: PaulaConversation) { return c.status === 'Cerrada' ? 'Cerrada' : c.modeLabel; }
  protected queueWarn(s: PaulaStatus | null) {
    return !!s && (s.queue.failed > 0 || (s.queue.oldestPendingAgeMs ?? 0) > 120000);
  }
  protected authTone(s: string) { return s === 'authorized' ? 'tone-green' : s === 'not_authorized' ? 'tone-red' : 'tone-orange'; }
  protected authText(s: string) { return s === 'authorized' ? 'Autorizado' : s === 'not_authorized' ? 'No autorizado' : s === 'pending' ? 'Pendiente' : s; }
  protected tabCount(k: TabKey) { return k === 'unassigned' ? this.needsCount() : 0; }
  protected msgLabel(m: { from: string; authorName: string | null }, c: PaulaConversation) {
    switch (m.from) {
      case 'user': return c.name;
      case 'bot': return 'Paula';
      case 'advisor': return m.authorName ?? 'Asesor';
      case 'note': return `Nota interna${m.authorName ? ' · ' + m.authorName : ''}`;
      default: return 'Sistema';
    }
  }
  protected primaryClass(primary: boolean) { return primary && !this.modalOpen() ? 'btn-grad' : 'btn-ghost'; }

  // ---------- Toasts ----------
  protected toast(text: string, tone: Toast['tone'] = 'ok') {
    const id = ++this.toastSeq;
    this.toasts.update((l) => [...l.slice(-3), { id, text, tone }]);
    setTimeout(() => this.dismissToast(id), tone === 'err' ? 8000 : 5000);
  }
  protected dismissToast(id: number) { this.toasts.update((l) => l.filter((t) => t.id !== id)); }

  private ping() {
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.audio ??= new AC();
      const ctx = this.audio;
      void ctx.resume();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.26);
    } catch { /* sin audio disponible o bloqueado por el navegador */ }
  }

  // ---------- Carga ----------
  protected setTab(k: TabKey) {
    if (this.tab() === k) return;
    if (k !== 'directory') this.statusFilter.set('');
    this.tab.set(k);
    this.selectedId.set(null);
    this.showDetail.set(false);
    if (k !== 'directory') {
      this.convs.set([]); this.loaded.set(false); this.listError.set('');
      this.pageLimit.set(PAGE_SIZE); this.hasMore.set(false);
      void this.tick();
    }
  }

  /** "Cargar más": suma una página; el siguiente ciclo (inmediato) trae hasta ese tamaño. */
  protected async loadMore() {
    this.loadingMore.set(true);
    this.pageLimit.update((n) => Math.min(n + PAGE_SIZE, 500));
    try { await this.fetchList(this.tab() as View); } finally { this.loadingMore.set(false); }
  }

  /** Abre una conversación por id (enlace de la campana). */
  private async openById(id: string) {
    try {
      const r = await this.api.get<{ data: PaulaConversation[] }>(`/admin/paula/conversations?view=all&limit=1&q=${encodeURIComponent(id)}`);
      const c = (r.data ?? []).find((x) => x.id === id);
      if (!c) return;
      this.tab.set('all'); this.convs.set([]); this.loaded.set(false);
      this.select(c);
      void this.tick();
    } catch { /* si no existe o no hay acceso, se queda en la bandeja */ }
  }

  protected retry() { this.loaded.set(false); void this.tick(); }

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    this.now.set(Date.now());
    const k = this.tab();
    try {
      const calls: Promise<unknown>[] = [
        this.api.get<{ data: PaulaStatus }>('/admin/paula/status').then((r) => this.status.set(r.data)).catch(() => undefined),
        this.alerts.refresh(),
      ];
      if (k !== 'directory') calls.push(this.fetchList(k));
      await Promise.all(calls);
      if (k !== 'directory') { await this.loadMessages(); await this.loadAudit(); }
    } finally {
      this.ticking = false;
    }
  }

  private async fetchList(view: View) {
    try {
      const p = new URLSearchParams({ view, limit: String(this.pageLimit()) });
      const q = this.q().trim();
      if (q) p.set('q', q);
      if (this.modeFilter()) p.set('mode', this.modeFilter());
      if (this.statusFilter()) p.set('status', this.statusFilter());
      const r = await this.api.get<{ data: PaulaConversation[]; configured?: boolean; hasMore?: boolean }>(`/admin/paula/conversations?${p}`);
      if (this.tab() !== view) return;
      this.convs.set(r.data ?? []);
      this.hasMore.set(r.hasMore === true);
      if (r.configured === false && this.status()?.configured !== false) {
        this.status.update((s) => ({ configured: false, queue: s?.queue ?? { pending: 0, sending: 0, sent: 0, failed: 0, oldestPendingAgeMs: null } }));
      }
      this.listError.set('');
    } catch (e) {
      if (this.tab() === view) this.listError.set(errText(e, 'No se pudo consultar el servidor.'));
    } finally {
      if (this.tab() === view) this.loaded.set(true);
    }
  }

  protected select(c: PaulaConversation) {
    this.selectedId.set(c.id);
    this.selectedSnapshot.set(c);
    this.latest.set([]); this.older.set([]); this.hasOlder.set(false);
    this.msgsError.set(''); this.msgsLoading.set(true);
    this.lastMsgId = null; this.stickBottom.set(true);
    this.actionError.set(''); this.assignUserId.set('');
    this.draft.set(''); this.noteMode.set(false); this.sugerencias.set(null);
    this.audit.set([]); this.auditError.set(''); this.auditFor = '';
    void this.loadMessages();
    void this.loadAudit();
  }

  /** Línea de tiempo de auditoría (solo si el rol puede asignar). Se recarga cuando cambia la versión de la conversación. */
  private async loadAudit() {
    const c = this.selected();
    if (!c || !this.canAssign() || !this.configured()) return;
    const stamp = `${c.id}:${c.version}:${c.messageCount}`;
    if (this.auditFor === stamp) return;
    try {
      const r = await this.api.get<{ data: AuditItem[] }>(`/admin/paula/conversations/${encodeURIComponent(c.id)}/audit`);
      if (this.selectedId() !== c.id) return;
      this.audit.set(r.data ?? []);
      this.auditError.set('');
      this.auditFor = stamp;
    } catch (e) {
      if (this.selectedId() === c.id) this.auditError.set(errText(e, 'No se pudo cargar la auditoría.'));
    }
  }

  protected copyId(id: string) {
    void navigator.clipboard?.writeText(id).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    }).catch(() => this.toast('No se pudo copiar al portapapeles.', 'err'));
  }

  protected back() { this.selectedId.set(null); this.showDetail.set(false); }

  protected retryMessages() { this.msgsLoading.set(true); void this.loadMessages(); }

  private async loadMessages() {
    const id = this.selectedId();
    if (!id) return;
    try {
      const r = await this.api.get<{ data: PaulaMessage[]; hasMore?: boolean }>(`/admin/paula/conversations/${encodeURIComponent(id)}/messages`);
      if (this.selectedId() !== id) return;
      const data = r.data ?? [];
      const last = data[data.length - 1];
      if (this.lastMsgId !== null && last && last.id !== this.lastMsgId && last.from === 'user') {
        this.liveMsg.set(`Nuevo mensaje de ${this.selected()?.name ?? 'la persona'}: ${last.text}`);
      }
      this.lastMsgId = last?.id ?? '';
      this.latest.set(data);
      if (!this.older().length) this.hasOlder.set(r.hasMore === true);
      this.msgsError.set('');
    } catch (e) {
      if (this.selectedId() === id) this.msgsError.set(errText(e, 'No se pudieron cargar los mensajes.'));
    } finally {
      if (this.selectedId() === id) this.msgsLoading.set(false);
    }
  }

  /** Mensajes anteriores a los ya cargados (paginación hacia atrás por fecha). */
  protected async loadOlder() {
    const id = this.selectedId();
    const first = this.messages()[0];
    if (!id || !first || this.loadingOlder()) return;
    this.loadingOlder.set(true);
    try {
      const r = await this.api.get<{ data: PaulaMessage[]; hasMore?: boolean }>(
        `/admin/paula/conversations/${encodeURIComponent(id)}/messages?before=${encodeURIComponent(first.at)}&limit=200`);
      if (this.selectedId() !== id) return;
      this.stickBottom.set(false);
      this.older.update((o) => [...(r.data ?? []), ...o]);
      this.hasOlder.set(r.hasMore === true);
    } catch (e) {
      this.toast(errText(e, 'No se pudieron cargar los mensajes anteriores.'), 'err');
    } finally {
      this.loadingOlder.set(false);
    }
  }

  protected onMsgsScroll(ev: Event) {
    const el = ev.target as HTMLElement;
    this.stickBottom.set(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  }

  // ---------- Composer ----------
  protected onInput(ev: Event) {
    const el = ev.target as HTMLTextAreaElement;
    let v = el.value;
    if (!this.noteMode() && el.selectionStart === v.length) {
      // 1) diccionario curado; 2) nspell para palabras largas con typo evidente (si el diccionario ya cargó).
      const fixed = corregirUltimaPalabraSiCargado(autocorregirAlEscribir(v));
      if (fixed !== v) { v = fixed; el.value = v; }
    }
    this.draft.set(v);
    // 3) sugerencias (chips) para la palabra en curso; el asesor elige con un clic.
    this.sugerencias.set(this.noteMode() ? null : sugerenciasUltimaPalabra(v));
  }

  protected applyChip(elegida: string) {
    const info = this.sugerencias();
    if (!info) return;
    this.draft.set(aplicarSugerencia(this.draft(), info, elegida));
    this.sugerencias.set(null);
    this.composerBox()?.nativeElement.focus();
  }

  protected onKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      void this.send();
    }
  }

  protected applySuggestion() {
    this.draft.set(this.suggestion());
    this.composerBox()?.nativeElement.focus();
  }

  protected insertQuick(text: string) {
    const cur = this.draft();
    this.draft.set(cur && !/\s$/.test(cur) ? `${cur} ${text}` : cur + text);
    this.sugerencias.set(null);
    this.showQuick.set(false);
    setTimeout(() => this.composerBox()?.nativeElement.focus());
  }

  /** Guarda una respuesta rápida nueva o, si se está editando una, actualiza esa. */
  protected addQuick() {
    const editing = this.qrEditId();
    const ok = editing ? this.quick.update(editing, this.qrTitle(), this.qrText()) : this.quick.add(this.qrTitle(), this.qrText());
    if (ok) { this.qrTitle.set(''); this.qrText.set(''); this.qrEditId.set(null); }
    else this.toast('Escribe un título y un texto para guardar la respuesta rápida.', 'err');
  }

  protected editQuick(r: { id: string; title: string; text: string }) {
    this.qrEditId.set(r.id); this.qrTitle.set(r.title); this.qrText.set(r.text);
  }

  protected cancelQuickEdit() { this.qrEditId.set(null); this.qrTitle.set(''); this.qrText.set(''); }

  protected removeQuick(r: { id: string; title: string }) {
    this.openConfirm({
      title: 'Eliminar respuesta rápida',
      body: `Se eliminará la respuesta rápida "${r.title}". Solo tú la veías.`,
      confirm: 'Eliminar', danger: true,
      run: async () => { if (this.qrEditId() === r.id) this.cancelQuickEdit(); this.quick.remove(r.id); },
    });
  }

  protected async send() {
    const c = this.selected();
    let text = this.draft().trim();
    if (!c || !text || !this.composerVisible()) return;
    // Autocorrección al enviar (solo mensajes al cliente, no notas): reglas + diccionario completo (nspell).
    if (!this.noteMode()) text = (await corregirTextoSpell(corregirTexto(text))).trim();
    this.sugerencias.set(null);
    const entry: PendingMsg = {
      key: `${c.id}:${uuid()}`, clientMessageId: uuid(), text,
      note: this.noteMode(), state: 'sending', at: new Date().toISOString(),
    };
    this.pending.update((l) => [...l, entry]);
    this.draft.set('');
    this.stickBottom.set(true);
    await this.deliver(entry.key);
  }

  protected retrySend(key: string) { void this.deliver(key); }

  protected discardPending(key: string) { this.pending.update((l) => l.filter((p) => p.key !== key)); }

  private async deliver(key: string) {
    const p = this.pending().find((x) => x.key === key);
    if (!p) return;
    const convId = key.split(':')[0];
    this.pending.update((l) => l.map((x) => (x.key === key ? { ...x, state: 'sending', error: undefined } : x)));
    try {
      if (p.note) await this.api.post(`/admin/paula/conversations/${encodeURIComponent(convId)}/notes`, { text: p.text });
      else await this.api.post(`/admin/paula/conversations/${encodeURIComponent(convId)}/messages`, { text: p.text, clientMessageId: p.clientMessageId });
      this.pending.update((l) => l.filter((x) => x.key !== key));
      await this.loadMessages();
    } catch (e) {
      const msg = errText(e, 'No se pudo enviar el mensaje.');
      this.pending.update((l) => l.map((x) => (x.key === key ? { ...x, state: 'failed', error: msg } : x)));
      this.toast(msg, 'err');
    }
  }

  // ---------- Acciones sobre la conversación ----------
  private async act(label: string, fn: () => Promise<unknown>) {
    this.busy.set(true); this.actionError.set('');
    try {
      const r = (await fn()) as { data?: PaulaConversation } | undefined;
      // La API devuelve la conversación actualizada: se usa de inmediato (sin esperar al sondeo).
      if (r?.data?.id && r.data.id === this.selectedId()) this.selectedSnapshot.set(r.data);
      this.toast(label, 'ok');
      await this.tick();
    } catch (e) {
      const msg = errText(e, 'No se pudo completar la acción.');
      this.actionError.set(msg);
      this.toast(msg, 'err');
    } finally {
      this.busy.set(false);
    }
  }

  protected take() {
    const c = this.selected();
    if (!c) return;
    void this.act('Conversación tomada. Ya puedes responder.', () => this.api.post(`/admin/paula/conversations/${encodeURIComponent(c.id)}/take`, {}));
  }

  protected askAssign() {
    const c = this.selected();
    const u = this.assignees().find((x) => x.id === this.assignUserId());
    if (!c || !u) return;
    this.openConfirm({
      title: 'Asignar conversación',
      body: `Se asignará la conversación con ${c.name} a ${u.name}. Quien la tenía dejará de gestionarla.`,
      confirm: 'Asignar', run: async () => {
        await this.act(`Conversación asignada a ${u.name}.`, () => this.api.post(`/admin/paula/conversations/${encodeURIComponent(c.id)}/assign`, { userId: u.id }));
        this.assignUserId.set('');
      },
    });
  }

  protected askReturn() {
    const c = this.selected();
    if (!c) return;
    this.openConfirm({
      title: 'Devolver a Paula',
      body: `La conversación con ${c.name} volverá a Paula. Dejarás de poder escribir en ella.`,
      confirm: 'Devolver a Paula',
      run: () => this.act('Conversación devuelta a Paula.', () => this.api.post(`/admin/paula/conversations/${encodeURIComponent(c.id)}/return`, {})),
    });
  }

  protected askClose() {
    const c = this.selected();
    if (!c) return;
    this.openConfirm({
      title: 'Cerrar conversación',
      body: `Se cerrará la conversación con ${c.name}. Paula dejará de atenderla hasta que la persona escriba de nuevo.`,
      confirm: 'Cerrar conversación', danger: true,
      run: () => this.act('Conversación cerrada.', () => this.api.post(`/admin/paula/conversations/${encodeURIComponent(c.id)}/close`, {})),
    });
  }

  // ---------- Diálogos ----------
  private openConfirm(spec: ConfirmSpec) {
    this.confirmSpec.set(spec);
    this.modalOpen.set(true);
    this.confirmDlg()?.nativeElement.showModal();
  }

  /** Eliminación lógica de un mensaje del asesor (autor, o supervisor/admin), con motivo opcional. */
  protected canDelete(m: PaulaMessage) {
    if (m.deleted || !this.canOperate() || !this.configured()) return false;
    if (m.from !== 'advisor' && m.from !== 'note') return false;
    return this.canAssign() || (!!m.authorId && m.authorId === 'jan-' + this.meId());
  }

  protected askDeleteMessage(m: PaulaMessage) {
    const c = this.selected();
    if (!c) return;
    this.confirmReason.set('');
    this.openConfirm({
      title: 'Eliminar mensaje',
      body: 'Se eliminará este mensaje del portal (el contenido se conserva para auditoría). Si ya se envió por WhatsApp, la persona puede seguir viéndolo en su teléfono.',
      confirm: 'Eliminar mensaje', danger: true, withReason: true,
      run: async (reason) => {
        this.busy.set(true);
        try {
          const qs = reason?.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : '';
          await this.api.delete(`/admin/paula/conversations/${encodeURIComponent(c.id)}/messages/${encodeURIComponent(m.id)}${qs}`);
          this.toast('Mensaje eliminado.', 'ok');
          await this.loadMessages();
          this.older.update((o) => o.map((x) => (x.id === m.id ? { ...x, deleted: true, text: 'Mensaje eliminado' } : x)));
          this.auditFor = '';
          await this.loadAudit();
        } catch (e) {
          this.toast(errText(e, 'No se pudo eliminar el mensaje.'), 'err');
        } finally {
          this.busy.set(false);
        }
      },
    });
  }

  protected async confirmYes() {
    const spec = this.confirmSpec();
    const reason = this.confirmReason();
    this.closeConfirm();
    if (spec) await spec.run(reason);
  }

  protected closeConfirm() {
    const d = this.confirmDlg()?.nativeElement;
    if (d?.open) d.close();
    this.confirmSpec.set(null);
    this.modalOpen.set(false);
  }

  protected onConfirmClosed() { this.confirmSpec.set(null); this.modalOpen.set(false); }

  // ---------- Directorio ----------
  protected async loadDirectory() {
    const p = new URLSearchParams({ filter: this.dirFilter() });
    const q = this.q().trim();
    if (q) p.set('q', q);
    try {
      const r = await this.api.get<{ data: DirEntry[] }>(`/admin/paula/directory?${p}`);
      this.dir.set(r.data ?? []);
      this.dirError.set('');
    } catch (e) {
      this.dirError.set(errText(e, 'No se pudo cargar el directorio.'));
    } finally {
      this.dirLoaded.set(true);
    }
  }

  protected retryDirectory() { this.dirLoaded.set(false); void this.loadDirectory(); }

  protected openDrawer(entry: DirEntry | null) {
    this.dirEditing.set(entry);
    this.dirFormError.set('');
    this.dirForm.set({
      username: entry?.username ?? '', displayName: entry?.displayName ?? '',
      phoneE164: entry?.phoneE164 ?? '', nit: entry?.nit ?? '', bsuid: entry?.bsuid ?? '',
    });
    this.modalOpen.set(true);
    this.drawerDlg()?.nativeElement.showModal();
  }

  protected closeDrawer() {
    const d = this.drawerDlg()?.nativeElement;
    if (d?.open) d.close();
    this.modalOpen.set(false);
  }

  protected setForm(field: 'username' | 'displayName' | 'phoneE164' | 'nit' | 'bsuid', v: string) {
    this.dirForm.update((f) => ({ ...f, [field]: v }));
  }

  protected async saveDirectory() {
    const f = this.dirForm();
    const username = f.username.trim().replace(/^@+/, '');
    if (!username) { this.dirFormError.set('El usuario es obligatorio.'); return; }
    const phone = f.phoneE164.trim();
    if (phone && !/^\+\d{8,15}$/.test(phone)) { this.dirFormError.set('El teléfono debe ir en formato internacional, por ejemplo +573001234567.'); return; }
    const editing = this.dirEditing();
    this.busy.set(true); this.dirFormError.set('');
    try {
      if (editing) {
        const body: Record<string, string> = {};
        if (username !== editing.username) body['username'] = username;
        if (f.displayName.trim() !== (editing.displayName ?? '')) body['displayName'] = f.displayName.trim();
        if (phone !== (editing.phoneE164 ?? '')) body['phoneE164'] = phone;
        if (f.nit.trim() !== (editing.nit ?? '')) body['nit'] = f.nit.trim();
        if (f.bsuid.trim() !== (editing.bsuid ?? '')) body['bsuid'] = f.bsuid.trim();
        if (Object.keys(body).length) await this.api.patch(`/admin/paula/directory/${encodeURIComponent(editing.id)}`, body);
      } else {
        const body: Record<string, string> = { username };
        if (f.displayName.trim()) body['displayName'] = f.displayName.trim();
        if (phone) body['phoneE164'] = phone;
        if (f.nit.trim()) body['nit'] = f.nit.trim();
        if (f.bsuid.trim()) body['bsuid'] = f.bsuid.trim();
        await this.api.post('/admin/paula/directory', body);
      }
      this.closeDrawer();
      this.toast(editing ? 'Contacto actualizado.' : 'Contacto creado.', 'ok');
      await this.loadDirectory();
    } catch (e) {
      this.dirFormError.set(errText(e, 'No se pudo guardar el contacto.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected askAuth(d: DirEntry, status: 'authorized' | 'not_authorized') {
    const name = d.displayName || '@' + d.username;
    const ok = status === 'authorized';
    this.openConfirm({
      title: ok ? 'Autorizar contacto' : 'Quitar autorización',
      body: ok
        ? `Se autorizará a ${name}. Podrá usar a Paula por WhatsApp.`
        : `Se quitará la autorización a ${name}. Dejará de poder usar a Paula por WhatsApp.`,
      confirm: ok ? 'Autorizar' : 'Quitar autorización', danger: !ok,
      run: () => this.dirAct(ok ? 'Contacto autorizado.' : 'Autorización retirada.', () => this.api.patch(`/admin/paula/directory/${encodeURIComponent(d.id)}/auth-status`, { status })),
    });
  }

  protected askDelete(d: DirEntry) {
    const name = d.displayName || '@' + d.username;
    this.openConfirm({
      title: 'Eliminar contacto',
      body: `Se eliminará a ${name} del directorio. Dejará de poder usar a Paula por WhatsApp.`,
      confirm: 'Eliminar contacto', danger: true,
      run: () => this.dirAct('Contacto eliminado.', () => this.api.delete(`/admin/paula/directory/${encodeURIComponent(d.id)}`)),
    });
  }

  private async dirAct(label: string, fn: () => Promise<unknown>) {
    this.busy.set(true);
    try {
      await fn();
      this.toast(label, 'ok');
      await this.loadDirectory();
    } catch (e) {
      this.toast(errText(e, 'No se pudo completar la acción.'), 'err');
    } finally {
      this.busy.set(false);
    }
  }
}
