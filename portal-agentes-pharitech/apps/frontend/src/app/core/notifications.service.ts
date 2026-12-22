import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { GovernanceStore } from '../features/config/governance.store';
import { ApiService } from './api.service';
import { Ids } from './ids';
import { NotifCategory, PreferencesService } from './preferences.service';
import { getToken } from './session-token';

const CONVERSATION_NOTIF_MAX = 10;
const POLL_MS = 60_000;
const CATEGORIES: NotifCategory[] = ['security', 'policies', 'catalog', 'sessions', 'conversations'];
export type NotifLevel = 'info' | 'success' | 'warning' | 'danger';
const LEVELS: NotifLevel[] = ['info', 'success', 'warning', 'danger'];

export interface AppNotification extends Ids {
  category: NotifCategory;
  level: NotifLevel;
  title: string;
  body: string;
  /** Fecha REAL de creación (createdAt del backend). El «hace X» se calcula desde aquí. */
  at: Date;
  read: boolean;
  link?: string;
  sourceRef?: string; // evento de auditoria u objeto que la origino (AUD-, POL-…)
  /** true mientras el aviso creado en este navegador aún no se confirmó en el servidor. */
  pending?: boolean;
}

/** Forma de GET /admin/notifications (ver docs/api/openapi.yaml › Notification). */
interface ApiNotification {
  id: string; tipo: string; nivel: string; titulo: string; texto: string; enlace: string | null;
  origenRef: string | null; leida: boolean; createdAt: string;
}

function fromApi(n: ApiNotification): AppNotification {
  return {
    id: n.id,
    ref: `NTF-${n.id.slice(0, 8).toUpperCase()}`,
    category: (CATEGORIES as string[]).includes(n.tipo) ? (n.tipo as NotifCategory) : 'catalog',
    level: (LEVELS as string[]).includes(n.nivel) ? (n.nivel as NotifLevel) : 'info',
    title: n.titulo,
    body: n.texto,
    at: new Date(n.createdAt),
    read: n.leida,
    link: n.enlace ?? undefined,
    sourceRef: n.origenRef ?? undefined,
  };
}

/**
 * Campana del portal. Fuente de verdad: el backend (tabla notifications, por usuario), así las
 * notificaciones sobreviven a recargar la página. Sondeo cada 60 s mientras haya sesión, sin
 * peticiones solapadas. La interfaz pública es la misma que usaba la cabecera:
 * items · toasts · visible · unread · add · dismiss · markRead · markAllRead · clear · dismissToast.
 * Añadidos (opcionales): serverUnread (no leídas según el servidor, sin filtro de Preferencias),
 * loading y refresh().
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly api = inject(ApiService);
  private readonly store = inject(GovernanceStore);
  private readonly prefs = inject(PreferencesService);

  readonly items = signal<AppNotification[]>([]);
  /** Avisos emergentes visibles (se cierran solos). */
  readonly toasts = signal<AppNotification[]>([]);
  /** No leídas según el servidor (todas las categorías). */
  readonly serverUnread = signal(0);
  readonly loading = signal(false);

  /** Solo las categorias activas en Preferencias. */
  readonly visible = computed(() => {
    const p = this.prefs.prefs().notifications;
    return p.enabled ? this.items().filter((n) => p.categories[n.category]) : [];
  });
  /** Contador de la campana = no leídas de la bandeja visible (coincide con la pestaña «No leídas»). */
  readonly unread = computed(() => this.visible().filter((n) => !n.read).length);

  /** Ids ya vistos: lo nuevo que llega en un sondeo (y no estaba) sale como aviso emergente. */
  private readonly known = new Set<string>();
  private firstLoad = true;
  private inFlight: Promise<void> | null = null;
  private userId: string | null = null;
  private localSeq = 0;

  constructor() {
    // Al iniciar o cerrar sesión (o cambiar de usuario) se reinicia la bandeja y se pide al servidor.
    effect(() => {
      const id = this.store.actor()?.id ?? null;
      untracked(() => {
        if (id === this.userId) return;
        this.userId = id;
        this.reset();
        if (id) void this.refresh();
      });
    });
    const timer = setInterval(() => {
      if (this.userId && getToken() && !document.hidden) void this.refresh();
    }, POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** Pide la bandeja al servidor. Si ya hay una petición en curso, devuelve esa (sin duplicar). */
  refresh(): Promise<void> {
    if (!getToken()) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    this.loading.set(true);
    const owner = this.userId;
    this.inFlight = this.api
      .get<{ data: ApiNotification[]; meta: { noLeidas: number } }>('/admin/notifications?limite=50')
      .then((r) => {
        if (owner !== this.userId) return; // cambió la sesión mientras tanto
        const server = r.data.map(fromApi);
        const fresh = this.firstLoad ? [] : server.filter((n) => !this.known.has(n.id) && !n.read);
        server.forEach((n) => this.known.add(n.id));
        this.firstLoad = false;
        // Se conservan los avisos locales aún no guardados (o que no se pudieron guardar).
        const pending = this.items().filter((n) => n.id.startsWith('local-'));
        this.items.set(this.cap([...pending, ...server]));
        this.serverUnread.set(r.meta.noLeidas);
        fresh.reverse().forEach((n) => this.toast(n));
      })
      .catch(() => { /* sin conexión o sesión vencida: se reintenta en el siguiente ciclo */ })
      .finally(() => { this.inFlight = null; this.loading.set(false); });
    return this.inFlight;
  }

  /**
   * Aviso generado en el portal (p. ej. «Solicitud de asesor» de Paula/Valeri o la prueba de
   * Preferencias). Se muestra al instante y se guarda en el servidor para el usuario de la sesión.
   */
  add(n: Omit<AppNotification, 'id' | 'ref' | 'at' | 'read'>) {
    const tmpId = `local-${++this.localSeq}-${Date.now()}`;
    const item: AppNotification = { ...n, id: tmpId, ref: 'NTF-…', at: new Date(), read: false, pending: true };
    this.items.update((list) => this.cap([item, ...list]));
    this.toast(item);
    if (!getToken()) return;
    // Clave por hora: varias pestañas abiertas no duplican el mismo aviso.
    const hora = new Date().toISOString().slice(0, 13);
    const clave = n.sourceRef ? `${n.category}:${n.title}:${n.sourceRef}:${hora}`.slice(0, 160) : undefined;
    void this.api
      .post<{ data: ApiNotification | null }>('/admin/notifications', {
        tipo: n.category, nivel: n.level, titulo: n.title, texto: n.body,
        ...(n.link?.startsWith('/') ? { enlace: n.link } : {}),
        ...(n.sourceRef ? { origenRef: n.sourceRef.slice(0, 64) } : {}),
        ...(clave ? { clave } : {}),
      })
      .then((r) => {
        const saved = r.data ? fromApi(r.data) : null;
        if (saved) this.known.add(saved.id);
        this.items.update((list) => {
          const local = list.find((x) => x.id === tmpId);
          const rest = list.filter((x) => x.id !== tmpId && (!saved || x.id !== saved.id));
          if (!saved) return local ? [{ ...local, pending: false }, ...rest] : rest;
          return this.cap([{ ...saved, read: local?.read ?? saved.read }, ...rest]);
        });
        if (saved && this.items().find((x) => x.id === saved.id)?.read && !saved.read) {
          void this.api.post(`/admin/notifications/${saved.id}/leer`, {}).catch(() => undefined);
        }
      })
      .catch(() => {
        // No se pudo guardar: queda solo en esta pestaña.
        this.items.update((list) => list.map((x) => (x.id === tmpId ? { ...x, pending: false } : x)));
      });
  }

  /** Descarta una notificación de la lista (en el servidor queda marcada como descartada). */
  dismiss(id: string) {
    this.items.update((list) => list.filter((n) => n.id !== id));
    if (this.isServerId(id)) void this.api.post(`/admin/notifications/${id}/descartar`, {}).then(() => this.syncCount()).catch(() => undefined);
  }

  markRead(id: string) {
    const n = this.items().find((x) => x.id === id);
    if (!n || n.read) return;
    this.items.update((list) => list.map((x) => (x.id === id ? { ...x, read: true } : x)));
    if (this.isServerId(id)) void this.api.post(`/admin/notifications/${id}/leer`, {}).then(() => this.syncCount()).catch(() => undefined);
  }

  markAllRead() {
    this.items.update((list) => list.map((n) => ({ ...n, read: true })));
    this.serverUnread.set(0);
    if (getToken()) void this.api.post('/admin/notifications/leer-todas', {}).catch(() => undefined);
  }

  clear() {
    this.items.set([]);
    this.serverUnread.set(0);
    if (getToken()) void this.api.post('/admin/notifications/descartar-todas', {}).catch(() => undefined);
  }

  dismissToast(id: string) {
    this.toasts.update((t) => t.filter((x) => x.id !== id));
  }

  // ---------- internos ----------

  private toast(item: AppNotification) {
    const p = this.prefs.prefs().notifications;
    // Los avisos de conversaciones salen con toast y sonido en la consola de Paula/Valeri, no aquí.
    if (item.category !== 'conversations' && p.enabled && p.toasts && p.categories[item.category]) {
      this.toasts.update((t) => [...t, item].slice(-3));
      setTimeout(() => this.dismissToast(item.id), 5000);
    }
  }

  /** Máximo 100 en memoria; de conversaciones, como en la campana de Paula, solo las 10 más recientes. */
  private cap(list: AppNotification[]): AppNotification[] {
    const sorted = [...list].sort((a, b) => b.at.getTime() - a.at.getTime());
    let conv = 0;
    return sorted.filter((n) => n.category !== 'conversations' || ++conv <= CONVERSATION_NOTIF_MAX).slice(0, 100);
  }

  private syncCount() {
    this.serverUnread.set(this.items().filter((n) => !n.read && !n.pending).length);
  }

  private isServerId(id: string) {
    return !id.startsWith('local-') && !!getToken();
  }

  private reset() {
    this.items.set([]);
    this.toasts.set([]);
    this.serverUnread.set(0);
    this.known.clear();
    this.firstLoad = true;
    this.inFlight = null;
  }
}
