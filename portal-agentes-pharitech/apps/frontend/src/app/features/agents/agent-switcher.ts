import { Component, ElementRef, HostListener, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AGENTS, AgentInfo } from '../../core/catalog';
import { AuthService } from '../../core/auth.service';

/** Consolas en vivo disponibles (bandeja de Conversaciones); el resto de agentes abre su ficha. */
export const CONSOLAS = new Set(['valeri', 'paula']);
/** Última bandeja abierta: "Conversaciones" vuelve a ella. */
export const ULTIMA_CONSOLA = 'ph-ultima-consola';

/** Paleta por agente (estable por código) para la tarjeta y la inicial. */
const PALETA = [
  ['#f5b324', '#1d1300'], ['#3b82f6', '#fff'], ['#22c55e', '#052e16'], ['#a78bfa', '#1e1040'],
  ['#22d3ee', '#042f2e'], ['#f472b6', '#3b0a24'], ['#fb923c', '#2a1003'], ['#94a3b8', '#0f172a'],
];

/**
 * Lanzador de agentes estilo Google: el agente actual + botón de cuadrícula que despliega
 * tarjetas pequeñas de TODOS los agentes a los que el usuario tiene acceso. Escala a muchos agentes
 * (con buscador). Clic en una tarjeta = su consola, o su ficha si no tiene consola.
 */
@Component({
  selector: 'ph-agent-switcher',
  imports: [FormsModule],
  template: `
    @if (current(); as a) {
      <button type="button" class="current" (click)="toggle()" [attr.aria-expanded]="open()" title="Cambiar de agente">
        <span class="ini" [style.background]="color(a.code)[0]" [style.color]="color(a.code)[1]">{{ a.name.charAt(0) }}</span>
        <b>{{ a.name }}</b>
      </button>
    }
    <button type="button" class="grid-btn" [class.on]="open()" (click)="toggle()" aria-label="Ver todos los agentes" title="Todos los agentes">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        @for (y of [5, 12, 19]; track y) { @for (x of [5, 12, 19]; track x) { <circle [attr.cx]="x" [attr.cy]="y" r="2.1" fill="currentColor" /> } }
      </svg>
    </button>

    @if (open()) {
      <div class="panel" role="dialog" aria-label="Agentes">
        <div class="ph">
          <b>Agentes</b>
          <small>{{ visibles().length }} de {{ agents().length }}</small>
        </div>
        <div class="cards">
          @for (a of visibles(); track a.code) {
            <button type="button" class="card" [class.sel]="a.code === code()" (click)="go(a)" [title]="a.tagline || a.name">
              <span class="ini big" [style.background]="color(a.code)[0]" [style.color]="color(a.code)[1]">{{ a.name.charAt(0) }}</span>
              <span class="nm">{{ a.name }}</span>
              <span class="st" [class.off]="a.status !== 'Activo'">● {{ a.status === 'Activo' ? (hasConsole(a) ? 'En vivo' : 'Ficha') : 'Suspendido' }}</span>
            </button>
          } @empty {
            <p class="none">Ningún agente coincide.</p>
          }
        </div>
        <button type="button" class="all" (click)="goAll()">Ver catálogo de agentes →</button>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: flex; align-items: center; gap: 6px; }
    .current {
      display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px 0 4px; border-radius: 999px;
      border: 1px solid rgba(var(--accent-rgb), .55); background: rgba(255,255,255,.1); color: #fff; font-size: 12.5px; cursor: pointer;
      box-shadow: 0 0 0 3px rgba(var(--accent-rgb), .12), 0 0 14px -4px rgba(var(--accent-rgb), .8);
    }
    .current b { font-weight: 600; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ini { width: 24px; height: 24px; border-radius: 999px; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; }
    .ini.big { width: 40px; height: 40px; font-size: 16px; box-shadow: 0 6px 16px -8px rgba(0,0,0,.6); }
    .grid-btn {
      width: 32px; height: 32px; display: grid; place-items: center; border-radius: 999px; cursor: pointer;
      border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.06); color: #b9c8e4; transition: background .15s, color .15s;
    }
    .grid-btn:hover, .grid-btn.on { background: rgba(255,255,255,.14); color: #fff; }

    .panel {
      position: absolute; top: calc(100% + 10px); left: 0; z-index: 30; width: min(340px, calc(100vw - 24px)); max-height: 70vh; overflow: auto;
      padding: 12px; border-radius: 16px; background: var(--panel); border: 1px solid var(--line);
      box-shadow: 0 24px 60px -20px rgba(2, 12, 32, .55); animation: pop .14s ease-out;
    }
    @keyframes pop { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
    .ph { display: flex; justify-content: space-between; align-items: baseline; padding: 2px 4px 10px; }
    .ph b { font-size: 13px; color: var(--text); }
    .ph small { font-size: 11px; color: var(--muted); }
    .psearch input {
      width: 100%; height: 34px; margin-bottom: 10px; padding: 0 12px; border-radius: 999px; font-size: 12.5px;
      background: var(--bg-0); border: 1px solid var(--line-strong); color: var(--text); outline: 0;
    }
    .psearch input:focus { border-color: var(--accent-text); }
    .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .card {
      display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 6px 10px; border-radius: 12px;
      border: 1px solid transparent; background: transparent; cursor: pointer; text-align: center; transition: background .12s, border-color .12s;
    }
    .card:hover { background: var(--bg-2); border-color: var(--line); }
    .card.sel { background: rgba(var(--accent-rgb), .1); border-color: rgba(var(--accent-rgb), .45); }
    .nm { font-size: 12px; color: var(--text); font-weight: 600; line-height: 1.2; max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .st { font-size: 10px; color: var(--ok-text); }
    .st.off { color: var(--bad-text); }
    .none { grid-column: 1 / -1; text-align: center; color: var(--muted); font-size: 12px; }
    .all {
      display: block; width: 100%; margin-top: 10px; padding: 8px; border-radius: 10px; border: 1px solid var(--line);
      background: transparent; color: var(--accent-text); font-size: 12px; cursor: pointer;
    }
    .all:hover { background: var(--bg-2); }
  `,
})
export class AgentSwitcher {
  /** Código del agente cuya consola está abierta (valeri, paula…). */
  readonly code = input.required<string>();

  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected readonly open = signal(false);
  protected readonly q = signal('');

  /** Agentes que el usuario puede ver (mismo criterio que el guard de rutas). */
  protected readonly agents = computed(() => AGENTS().filter((a) => this.auth.agentAccess(a.code).allowed));
  protected readonly current = computed(() => AGENTS().find((a) => a.code === this.code()));
  protected readonly visibles = computed(() => {
    const q = this.q().trim().toLowerCase();
    return q ? this.agents().filter((a) => a.name.toLowerCase().includes(q) || a.code.includes(q)) : this.agents();
  });

  protected color(code: string) {
    let h = 0;
    for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETA[h % PALETA.length];
  }

  protected hasConsole(a: AgentInfo) {
    return CONSOLAS.has(a.code);
  }

  protected toggle() {
    this.open.update((v) => !v);
    this.q.set('');
  }

  protected go(a: AgentInfo) {
    this.open.set(false);
    // Con bandeja: se abre su bandeja de conversaciones. Sin bandeja: su ficha del catálogo.
    void this.router.navigate(CONSOLAS.has(a.code) ? ['/agentes', a.code] : ['/agentes', a.code, 'ficha']);
  }

  protected goAll() {
    this.open.set(false);
    void this.router.navigate(['/agentes']);
  }

  @HostListener('document:click', ['$event'])
  protected onDocClick(ev: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(ev.target as Node)) this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  protected onEsc() {
    this.open.set(false);
  }
}
