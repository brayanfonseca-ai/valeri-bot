import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { NotificationService } from '../../core/notifications.service';
import { ValeriConversation } from './valeri-types';

import { ALERTS_POLL_MS, ATTENTION_LIMIT, once } from './polling';

/**
 * Vigilancia global de Valeri (equivale al NotificationsService + campana del portal de Valeri).
 * Consulta cada 30 s (en pausa con la pestaña oculta, máx. 50, una sola petición en vuelo) las conversaciones que requieren atención (bandeja `attention`):
 *  - handoff: modo MANUAL sin asignar (la persona pidió un asesor).
 *  - ia: modo AGENT (la persona está con el agente de IA; se monitorea).
 * Por cada nueva se agrega una notificación a la campana del portal (máx. 10, categoría "conversations") y se publica
 * `fresh` para que la consola muestre el aviso con sonido. Solo corre si el usuario puede atender conversaciones.
 */
@Injectable({ providedIn: 'root' })
export class ValeriAlerts {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly notif = inject(NotificationService);

  /** Conversaciones abiertas en modo AGENT o MANUAL sin asignar. */
  readonly attention = signal<ValeriConversation[]>([]);
  readonly needsCount = computed(() => this.attention().filter((c) => c.needsAdvisor).length);
  /** Último lote de solicitudes de asesor nuevas (para toast + sonido en la consola). */
  readonly fresh = signal<{ seq: number; items: ValeriConversation[] } | null>(null);

  private started = false;
  private seeded = false;
  private ticking = false;
  private seq = 0;
  private readonly notificadas = new Set<string>();

  private allowed() {
    const u = this.auth.user();
    return !!u && (u.role === 'SUPERADMIN' || this.auth.can('conversations.operate') || this.auth.can('conversations.assign'));
  }

  /** Idempotente: se llama una vez desde el Shell. */
  start() {
    if (this.started) return;
    this.started = true;
    void this.tick();
    setInterval(() => { if (!document.hidden) void this.tick(); }, ALERTS_POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.tick(); });
    window.addEventListener('online', () => void this.tick());
  }

  /** Refresca ya (la consola lo usa tras tomar/asignar/devolver/cerrar). */
  refresh() { return once('alerts-valeri', () => this.tick()); }

  private async tick() {
    if (this.ticking || !this.allowed()) return;
    this.ticking = true;
    try {
      const r = await this.api.get<{ data: ValeriConversation[]; configured?: boolean }>(`/admin/valeri/conversations?view=attention&limit=${ATTENTION_LIMIT}`);
      if (r.configured === false) return;
      this.attention.set(r.data ?? []);
      this.procesar(r.data ?? []);
    } catch { /* sin conexión o sin permiso: se reintenta en el siguiente ciclo */ }
    finally { this.ticking = false; }
  }

  private kind(c: ValeriConversation): 'handoff' | 'ia' | null {
    if (c.rawStatus === 'CLOSED') return null;
    if (c.mode === 'MANUAL' && !c.assignedTo) return 'handoff';
    if (c.mode === 'AGENT') return 'ia';
    return null;
  }

  private procesar(list: ValeriConversation[]) {
    const vigentes = new Set<string>();
    const nuevos: ValeriConversation[] = [];
    for (const c of list) {
      const k = this.kind(c);
      if (!k) continue;
      const key = `${c.id}:${k}`;
      vigentes.add(key);
      if (this.notificadas.has(key)) continue;
      this.notificadas.add(key);
      if (!this.seeded) continue; // lo que ya estaba al abrir el portal no genera avisos
      this.notif.add({
        category: 'conversations',
        level: k === 'handoff' ? 'warning' : 'info',
        title: k === 'handoff' ? 'Valeri: solicitud de asesor' : 'Valeri: usuario con el agente',
        body: k === 'handoff' ? `${c.name} está esperando a un asesor en Valeri.` : `${c.name} está siendo atendido por el agente de IA de Valeri.`,
        link: `/agentes/valeri?sessionId=${encodeURIComponent(c.id)}`,
        sourceRef: c.id,
      });
      if (k === 'handoff') nuevos.push(c);
    }
    // Las que dejaron de requerir atención pueden volver a avisar si reinciden.
    for (const key of [...this.notificadas]) if (!vigentes.has(key)) this.notificadas.delete(key);
    this.seeded = true;
    if (nuevos.length) this.fresh.set({ seq: ++this.seq, items: nuevos });
  }
}
