import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuditEntry, GovernanceStore } from '../features/config/governance.store';
import { AGENTS } from './catalog';
import { Ids, newIds } from './ids';
import { NotifCategory, PreferencesService } from './preferences.service';

const CONVERSATION_NOTIF_MAX = 10;
export type NotifLevel = 'info' | 'success' | 'warning' | 'danger';

export interface AppNotification extends Ids {
  category: NotifCategory;
  level: NotifLevel;
  title: string;
  body: string;
  at: Date;
  read: boolean;
  link?: string;
  sourceRef?: string; // evento de auditoria u objeto que la origino (AUD-, POL-…)
}

/** Clasifica un evento de auditoria en una categoria y nivel de notificacion. */
function classify(e: AuditEntry): { category: NotifCategory; level: NotifLevel; link: string } {
  const a = e.action.toLowerCase();
  if (e.result === 'DENEGADO' || a.includes('suspendió') || a.includes('denegado') || a.includes('retiró'))
    return { category: 'security', level: 'danger', link: '/configuracion/auditoria' };
  if (a.includes('inicio de sesión')) return { category: 'sessions', level: 'info', link: '/configuracion/auditoria' };
  if (a.includes('política')) return { category: 'policies', level: 'warning', link: '/politicas' };
  return { category: 'catalog', level: 'success', link: a.includes('habilidad') ? '/habilidades' : a.includes('empresa') ? '/empresas' : a.includes('agente') ? '/agentes' : '/configuracion/auditoria' };
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly store = inject(GovernanceStore);
  private readonly prefs = inject(PreferencesService);

  readonly items = signal<AppNotification[]>([]);
  /** Avisos emergentes visibles (se cierran solos). */
  readonly toasts = signal<AppNotification[]>([]);

  /** Solo las categorias activas en Preferencias. */
  readonly visible = computed(() => {
    const p = this.prefs.prefs().notifications;
    return p.enabled ? this.items().filter((n) => p.categories[n.category]) : [];
  });
  readonly unread = computed(() => this.visible().filter((n) => !n.read).length);

  private readonly seen = new Set<string>();

  constructor() {
    // Lo que ya estaba en la bitacora al iniciar no genera avisos emergentes.
    this.store.audit().forEach((e) => this.seen.add(e.id));
    this.seed();

    // Cada evento NUEVO de auditoria se convierte en notificacion.
    effect(() => {
      const events = this.store.audit();
      untracked(() => {
        const fresh = events.filter((e) => !this.seen.has(e.id)).reverse();
        fresh.forEach((e) => {
          this.seen.add(e.id);
          const c = classify(e);
          this.add({
            ...c,
            title: e.result === 'DENEGADO' ? `Denegado · ${e.action}` : e.action,
            body: `${e.target} — por ${e.actor} (${e.actorRef})`,
            sourceRef: e.ref,
          });
        });
      });
    });
  }

  add(n: Omit<AppNotification, 'id' | 'ref' | 'at' | 'read'>) {
    const item: AppNotification = { ...newIds('notification'), ...n, at: new Date(), read: false };
    this.items.update((list) => {
      const next = [item, ...list];
      if (item.category !== 'conversations') return next.slice(0, 100);
      // Conversaciones (como la campana de Paula): como máximo 10; entra la nueva y sale la más antigua.
      let seen = 0;
      return next.filter((n) => n.category !== 'conversations' || ++seen <= CONVERSATION_NOTIF_MAX).slice(0, 100);
    });
    const p = this.prefs.prefs().notifications;
    // Los avisos de conversaciones salen con toast y sonido en la consola de Paula, no aquí.
    if (item.category !== 'conversations' && p.enabled && p.toasts && p.categories[item.category]) {
      this.toasts.update((t) => [...t, item].slice(-3));
      setTimeout(() => this.dismissToast(item.id), 5000);
    }
  }

  /** Descarta una notificación de la lista. */
  dismiss(id: string) {
    this.items.update((list) => list.filter((n) => n.id !== id));
  }

  markRead(id: string) {
    this.items.update((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }
  markAllRead() {
    this.items.update((list) => list.map((n) => ({ ...n, read: true })));
  }
  clear() {
    this.items.set([]);
  }
  dismissToast(id: string) {
    this.toasts.update((t) => t.filter((x) => x.id !== id));
  }

  /** Avisos iniciales calculados a partir del estado real del catalogo y las politicas. */
  private seed() {
    const now = Date.now();
    const at = (min: number) => new Date(now - min * 60000);
    const base: Omit<AppNotification, 'id' | 'ref'>[] = [];

    const expiring = this.store.policies().filter((p) => p.validUntil);
    expiring.forEach((p) =>
      base.push({ category: 'policies', level: 'warning', title: `Política ${p.ref} con vencimiento`, body: `${p.name} vence el ${p.validUntil}. Al vencer deja de aplicar.`, at: at(12), read: false, link: '/politicas', sourceRef: p.ref }),
    );
    AGENTS().forEach((a) => {
      const drafts = a.skills.filter((s) => s.status === 'Borrador').length;
      if (drafts) base.push({ category: 'catalog', level: 'info', title: `${a.name}: ${drafts} habilidades en borrador`, body: 'No se ofrecen a nadie hasta activarlas y habilitarlas por empresa y rol.', at: at(40), read: false, link: '/habilidades', sourceRef: a.ref });
    });
    const denied = this.store.audit().find((e) => e.result === 'DENEGADO');
    if (denied) base.push({ category: 'security', level: 'danger', title: `Denegado · ${denied.action}`, body: `${denied.target} — por ${denied.actor} (${denied.actorRef})`, at: at(95), read: false, link: '/configuracion/auditoria', sourceRef: denied.ref });
    base.push({ category: 'security', level: 'warning', title: 'Hallazgo: endpoint de Paula sin autenticación', body: 'orch_agente_paula /chat figura como público. Protegerlo (Cognito / API Key) antes de integrarlo.', at: at(180), read: true, link: '/agentes/paula' });

    this.items.set(base.map((n) => ({ ...n, ...newIds('notification') })));
  }
}
