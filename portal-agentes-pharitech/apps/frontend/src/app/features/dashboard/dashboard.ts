import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES } from '../../core/catalog';
import { Icon } from '../../shared/icon';
import { WelcomeTour } from '../../shared/welcome-tour';

interface Usage {
  rangeDays: number;
  totals: { conversations: number; people: number; messages: number; aiConversations: number; activeNow: number };
  daily: { day: string; conversations: number; people: number }[];
  skills: { id: string; label: string; uses: number }[];
  hours: number[];
  auth: { result: string; count: number }[];
  closes: { reason: string; count: number }[];
}
interface AgentUsage { agentId: string; ref: string; code: string; name: string; status: 'OK' | 'SIN_FUENTE' | 'ERROR'; usage?: Usage; error?: string }

const AUTH_ES: Record<string, string> = {
  SUCCESS: 'Exitosas', OK: 'Exitosas', VERIFIED: 'Exitosas', VALID: 'Exitosas',
  FAILED: 'Fallidas', FAIL: 'Fallidas', INVALID: 'Fallidas', ERROR: 'Con error',
  NOT_FOUND: 'No encontradas', BLOCKED: 'Bloqueadas', EXPIRED: 'Vencidas', PENDING: 'Pendientes',
};
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const REFRESCO_MS = 60_000;

/**
 * Inicio: tablero PLANO del uso de los agentes (sin filtros). Datos reales de cada agente con fuente
 * conectada (hoy Valeri), últimos 30 días; se actualiza solo cada minuto.
 */
@Component({
  selector: 'ph-dashboard',
  imports: [RouterLink, Icon, WelcomeTour, DatePipe, DecimalPipe],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  protected readonly user = this.auth.user;

  protected readonly agents = signal<AgentUsage[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly updatedAt = signal<Date | null>(null);
  private timer?: ReturnType<typeof setInterval>;

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  });

  // ---- catálogo del portal ----
  protected readonly portal = computed(() => ({
    agents: AGENTS().length,
    activeAgents: AGENTS().filter((a) => a.status === 'Activo').length,
    skills: AGENTS().reduce((n, a) => n + a.skills.filter((s) => s.status === 'Activa').length, 0),
    companies: COMPANIES().filter((c) => c.status === 'Activa').length,
  }));

  /** Agentes con datos reales. */
  protected readonly live = computed(() => this.agents().filter((a) => a.status === 'OK' && a.usage));
  protected readonly liveNames = computed(() => this.live().map((a) => a.name).join(', '));

  protected readonly totals = computed(() => {
    const t = { conversations: 0, people: 0, messages: 0, aiConversations: 0, activeNow: 0 };
    for (const a of this.live()) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += a.usage!.totals[k];
    return t;
  });
  protected readonly aiPct = computed(() => {
    const t = this.totals();
    return t.conversations ? Math.round((t.aiConversations / t.conversations) * 100) : 0;
  });

  /** Conversaciones por día (14 días), sumando agentes. */
  protected readonly daily = computed(() => {
    const map = new Map<string, number>();
    for (const a of this.live()) for (const d of a.usage!.daily) map.set(d.day, (map.get(d.day) ?? 0) + d.conversations);
    const rows = [...map.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([day, n]) => {
      const dt = new Date(day + 'T12:00:00');
      return { day, n, label: String(dt.getDate()), title: `${DIAS[dt.getDay()]} ${dt.getDate()}` };
    });
    const max = Math.max(1, ...rows.map((r) => r.n));
    return rows.map((r) => ({ ...r, pct: Math.round((r.n / max) * 100) }));
  });

  /** Habilidades más usadas (opción elegida en el menú de WhatsApp). */
  protected readonly topSkills = computed(() => {
    const rows = this.live().flatMap((a) => a.usage!.skills.map((s) => ({ ...s, agent: a.name })));
    rows.sort((x, y) => y.uses - x.uses);
    const top = rows.slice(0, 6);
    const max = Math.max(1, ...top.map((r) => r.uses));
    return top.map((r) => ({ ...r, pct: Math.round((r.uses / max) * 100) }));
  });

  /** Mensajes de personas por hora (0-23). */
  protected readonly hours = computed(() => {
    const h = Array.from({ length: 24 }, () => 0);
    for (const a of this.live()) a.usage!.hours.forEach((n, i) => (h[i] += n));
    const max = Math.max(1, ...h);
    const peak = h.indexOf(Math.max(...h));
    return { bars: h.map((n, i) => ({ h: i, n, pct: Math.round((n / max) * 100), peak: n > 0 && i === peak })), peak: h[peak] ? peak : null };
  });

  protected readonly auths = computed(() => this.share(this.live().flatMap((a) => a.usage!.auth.map((x) => ({ label: AUTH_ES[x.result] ?? x.result, count: x.count, ok: /^(SUCCESS|OK|VERIFIED|VALID)$/.test(x.result) })))));
  protected readonly closes = computed(() => this.share(this.live().flatMap((a) => a.usage!.closes.map((x) => ({ label: x.reason, count: x.count, ok: x.reason !== 'Cierre técnico' })))));

  constructor() {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESCO_MS);
  }

  ngOnDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  protected conversationsOf(a: AgentUsage) {
    return a.usage?.totals.conversations ?? 0;
  }

  private async refresh() {
    try {
      const r = await this.api.get<{ data: AgentUsage[]; generatedAt: string }>('/admin/dashboard/usage');
      this.agents.set(r.data ?? []);
      this.updatedAt.set(new Date(r.generatedAt));
      this.error.set('');
    } catch {
      this.error.set('No se pudo actualizar el tablero. Se reintenta en un minuto.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Agrupa por etiqueta y calcula el porcentaje de cada parte. */
  private share(rows: { label: string; count: number; ok: boolean }[]) {
    const map = new Map<string, { label: string; count: number; ok: boolean }>();
    for (const r of rows) {
      const m = map.get(r.label);
      if (m) m.count += r.count; else map.set(r.label, { ...r });
    }
    const list = [...map.values()].sort((x, y) => y.count - x.count);
    const total = list.reduce((n, r) => n + r.count, 0);
    return { total, list: list.map((r) => ({ ...r, pct: total ? Math.round((r.count / total) * 100) : 0 })) };
  }
}
