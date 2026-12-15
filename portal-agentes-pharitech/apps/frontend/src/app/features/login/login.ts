import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES } from '../../core/catalog';
import { Icon } from '../../shared/icon';

interface GNode { x: number; y: number; r: number; hub: boolean; d: number; }
interface GEdge { x1: number; y1: number; x2: number; y2: number; hot: boolean; d: number; len: number; }

// Generador con semilla fija: el grafo es identico en cada carga.
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

/** Grafo de red abstracto (decorativo): nodos en retícula con ruido y aristas a los vecinos cercanos. */
function buildGraph() {
  const r = seeded(11);
  const nodes: GNode[] = [];
  const cols = 9, rows = 6, W = 1000, H = 640;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (r() < 0.22) continue;
      const hub = r() < 0.14;
      nodes.push({
        x: (i + 0.5) * (W / cols) + (r() - 0.5) * 70,
        y: (j + 0.5) * (H / rows) + (r() - 0.5) * 60,
        r: hub ? 4.2 : 1.6 + r() * 1.4,
        hub,
        d: r() * 4,
      });
    }
  }
  const edges: GEdge[] = [];
  nodes.forEach((a, ia) => {
    nodes
      .map((b, ib) => ({ b, ib, dist: Math.hypot(a.x - b.x, a.y - b.y) }))
      .filter((o) => o.ib > ia && o.dist < 175)
      .sort((p, q) => p.dist - q.dist)
      .slice(0, 3)
      .forEach(({ b, dist }) => edges.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, hot: (a.hub || b.hub) && r() < 0.7, d: r() * 6, len: dist }));
  });
  return { nodes, edges };
}

@Component({
  selector: 'ph-login',
  imports: [FormsModule, Icon],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly show = signal(false);
  protected readonly error = signal('');
  protected readonly loading = signal(false);

  protected readonly agentCount = computed(() => AGENTS().length);
  protected readonly skillCount = computed(() => AGENTS().reduce((n, a) => n + a.skills.filter((s) => s.status === 'Activa').length, 0));
  protected readonly companyCount = computed(() => COMPANIES().filter((c) => c.status === 'Activa').length);
  protected readonly year = new Date().getFullYear();
  protected readonly graph = buildGraph();

  async ngOnInit() {
    await this.auth.whenReady();
    const aviso = this.auth.takeNotice();
    if (aviso) this.error.set(aviso);
    if (this.auth.user()) this.router.navigateByUrl('/inicio');
  }

  protected async submit() {
    this.loading.set(true);
    const r = await this.auth.login(this.email(), this.password());
    this.loading.set(false);
    if (r.ok) this.router.navigateByUrl('/inicio');
    else this.error.set(r.reason);
  }
}
