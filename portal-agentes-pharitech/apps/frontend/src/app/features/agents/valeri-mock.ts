import { Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { COMPANIES, agentByCode } from '../../core/catalog';
import { Icon } from '../../shared/icon';

// MOCKUP de Valeri: todos los numeros son ficticios y deterministas (semilla por empresa/periodo).
const W = 560, H = 170;

function rng(seed: number) {
  let s = seed % 2147483647 || 7;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}
function seedOf(text: string) {
  return [...text].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
}

@Component({
  selector: 'ph-valeri-mock',
  imports: [RouterLink, Icon],
  templateUrl: './valeri-mock.html',
  styleUrl: './valeri-mock.scss',
})
export class ValeriMock {
  protected get agent() { return agentByCode('valeri')!; }
  protected get companies() { return COMPANIES().filter((c) => this.agent.companies.includes(c.code)); }
  protected readonly periods = [
    { id: 'hoy', label: 'Hoy', k: 0.16 },
    { id: '7d', label: '7 días', k: 1 },
    { id: '30d', label: '30 días', k: 4.1 },
  ];
  protected readonly days = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  protected readonly company = signal('ALL');
  protected readonly period = signal('7d');

  // Generador nuevo en cada llamada: cada grafico es estable e independiente del orden de evaluacion.
  private readonly r = () => rng(seedOf(this.company() + this.period()));
  private readonly k = computed(() => {
    const p = this.periods.find((x) => x.id === this.period())!.k;
    return this.company() === 'ALL' ? p : p * (0.22 + (seedOf(this.company()) % 30) / 100);
  });

  protected readonly kpis = computed(() => {
    const r = this.r(), k = this.k();
    return [
      { label: 'Conversaciones', value: Math.round(1323 * k).toLocaleString('es-CO'), delta: `▲ ${(8 + r() * 10).toFixed(1)} %`, up: true, icon: 'bot' },
      { label: 'Resueltas sin espera', value: `${Math.round(80 + r() * 12)} %`, delta: `▲ ${(1 + r() * 4).toFixed(0)} pts`, up: true, icon: 'spark' },
      { label: 'Solicitudes de vacaciones', value: String(Math.round(36 * k)), delta: `▲ ${Math.round(2 + r() * 6)} vs anterior`, up: true, icon: 'list' },
      { label: 'Respuesta humana', value: `${Math.round(1 + r() * 3)} m ${Math.round(r() * 59)} s`, delta: `▼ ${Math.round(r() * 3)} min`, up: false, icon: 'users' },
      { label: 'Satisfacción', value: `${(4.3 + r() * 0.6).toFixed(1)} / 5`, delta: `${Math.round(120 + r() * 300)} respuestas`, up: true, icon: 'shield' },
    ];
  });

  /** Serie de volumen (periodo actual vs anterior) como trazos SVG. */
  protected readonly volume = computed(() => {
    const r = this.r(), k = this.k();
    const cur = this.days.map((_, i) => (180 + Math.sin(i / 1.3) * 60 + r() * 50) * (i > 4 ? 0.45 : 1) * k);
    const prev = cur.map((v) => v * (0.75 + r() * 0.2));
    const max = Math.max(...cur, ...prev) * 1.15;
    const pts = (s: number[]) => s.map((v, i) => [(i / (s.length - 1)) * W, H - (v / max) * H] as const);
    const line = (p: readonly (readonly [number, number])[]) =>
      p.map(([x, y], i) => {
        if (i === 0) return `M${x},${y}`;
        const [px, py] = p[i - 1];
        const cx = (px + x) / 2;
        return `C${cx},${py} ${cx},${y} ${x},${y}`;
      }).join(' ');
    const c = pts(cur), p = pts(prev);
    return {
      cur: line(c),
      area: `${line(c)} L${W},${H} L0,${H} Z`,
      prev: line(p),
      ticks: [0.25, 0.5, 0.75].map((t) => ({ y: H - t * H, label: Math.round(max * t) })),
    };
  });

  protected readonly attend = computed(() => {
    const r = this.r();
    const bot = Math.round(58 + r() * 10), va = Math.round(20 + r() * 8);
    const parts = [
      { label: 'Bot (flujo guiado)', pct: bot, color: '#EFB54D' },
      { label: 'Asistente IA', pct: va, color: '#91C4FF' },
      { label: 'Persona de RR. HH.', pct: 100 - bot - va, color: '#B8C9DB' },
    ];
    const C = 2 * Math.PI * 42;
    let acc = 0;
    return parts.map((p) => {
      const seg = { ...p, dash: `${(p.pct / 100) * C} ${C}`, offset: -(acc / 100) * C };
      acc += p.pct;
      return seg;
    });
  });

  protected readonly reasons = computed(() => {
    const r = this.r();
    const raw = [
      { label: 'Comprobante de pago', v: 40 + r() * 8, color: '#EFB54D' },
      { label: 'Vacaciones', v: 18 + r() * 6, color: '#91C4FF' },
      { label: 'Certificado laboral', v: 14 + r() * 4, color: 'var(--ok-text)' },
      { label: 'Novedades viales', v: 8 + r() * 5, color: '#B8C9DB' },
      { label: 'Otros', v: 5 + r() * 3, color: '#788AA1' },
    ];
    const t = raw.reduce((a, b) => a + b.v, 0);
    return raw.map((x) => ({ ...x, pct: Math.round((x.v / t) * 100) }));
  });

  protected readonly autoRes = computed(() => {
    const pct = Math.round(82 + this.r()() * 10);
    const len = Math.PI * 80;
    return { pct, dash: `${(pct / 100) * len} ${len}` };
  });

  protected readonly funnel = computed(() => {
    const k = this.k(), r = this.r();
    const base = 131 * k;
    const steps = ['Iniciaron', 'Eligieron días', 'Eligieron fecha', 'Confirmaron', 'Registradas en Buk'];
    let v = base;
    return steps.map((label, i) => {
      if (i) v *= 0.82 + r() * 0.1;
      return { label, n: Math.round(v), pct: Math.round((v / base) * 100) };
    });
  });

  protected readonly docs = computed(() => {
    const k = this.k(), r = this.r();
    const d = [
      { label: 'Comprobantes de pago', n: Math.round(129 * k), err: Math.round(r() * 4) },
      { label: 'Certificados laborales', n: Math.round(63 * k), err: Math.round(r() * 2) },
      { label: 'Saldos de vacaciones', n: Math.round(20 * k), err: 0 },
    ];
    const max = Math.max(...d.map((x) => x.n), 1);
    return d.map((x) => ({ ...x, w: (x.n / max) * 100 }));
  });

  protected readonly live = [
    { ini: 'LV', name: 'Luisa V.', phone: '••• ••• 4821', reason: 'Dudas de nómina', who: 'Persona', wait: 'ahora' },
    { ini: 'FM', name: 'Felipe M.', phone: '••• ••• 1190', reason: 'Comprobante de octubre', who: 'Bot', wait: '1 min' },
    { ini: 'CD', name: 'Carolina D.', phone: '••• ••• 7730', reason: 'Vacaciones · 10 días', who: 'Asistente', wait: '1 min' },
    { ini: 'AR', name: 'Andrés R.', phone: '••• ••• 0042', reason: 'Certificado no aparece', who: 'Persona', wait: '3 min' },
    { ini: 'MP', name: 'María P.', phone: '••• ••• 5566', reason: 'Novedades vía Bogotá–Tunja', who: 'Asistente', wait: '2 min' },
  ];

  protected readonly integrations = [
    { name: 'Bot Valeri', status: 'Operando', ok: true, metric: '99,9 %' },
    { name: 'WhatsApp Business', status: 'Operando', ok: true, metric: '210 ms' },
    { name: 'Buk (nómina y vacaciones)', status: 'Lento', ok: false, metric: '1,9 s' },
    { name: 'Motor de autorización', status: 'Operando', ok: true, metric: '38 ms' },
    { name: 'Base de datos', status: 'Operando', ok: true, metric: '12 ms' },
  ];
}
