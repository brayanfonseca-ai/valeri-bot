import { Component, OnInit, inject, signal } from '@angular/core';
import { OnboardingService } from '../core/onboarding.service';
import { Icon } from './icon';

interface Step { title: string; text: string; }

const STEPS: Step[] = [
  { title: 'Bienvenido a NEBULA', text: 'NEBULA es la Central de agentes de Pharitech: aquí decides qué empresa puede usar qué agente de IA, y qué persona puede usar qué habilidad. Todo queda registrado.' },
  { title: '1. Empresas', text: 'Cada empresa del grupo habilita o no un agente. Eso es el límite máximo: ninguna política de persona puede superarlo.' },
  { title: '2. Agentes y habilidades', text: 'Cada agente (Paula, Valeri) tiene habilidades propias. Una habilidad nueva nace en Borrador: nadie la ve hasta que la activas y la habilitas.' },
  { title: '3. Políticas de acceso', text: 'Aquí das (ALLOW) o niegas (DENY) el uso de un agente a una empresa completa o a una persona. Si hay conflicto, siempre gana el DENY.' },
  { title: '4. Auditoría', text: 'Todo cambio y todo intento de acceso, permitido o denegado, queda registrado con su propio código único. Nada se puede borrar ni editar ahí.' },
  { title: 'Listo', text: 'Si te pierdes, el botón de ayuda (el signo de pregunta en la barra superior) tiene guías paso a paso y preguntas frecuentes en cualquier momento.' },
];

/**
 * Guia de bienvenida de 6 pasos, se muestra una sola vez (OnboardingService) la primera
 * vez que alguien entra a Inicio. Se puede repetir desde Preferencias.
 */
@Component({
  selector: 'ph-welcome-tour',
  imports: [Icon],
  template: `
    @if (visible()) {
      <div class="scrim" (click)="skip()"></div>
      <div class="tour" role="dialog" aria-label="Guía de bienvenida">
        <button type="button" class="x" (click)="skip()" aria-label="Cerrar guía"><ph-icon name="close" [size]="16" /></button>
        <span class="step-n">Paso {{ i() + 1 }} de {{ steps.length }}</span>
        <h3>{{ steps[i()].title }}</h3>
        <p>{{ steps[i()].text }}</p>
        <div class="dots">
          @for (s of steps; track $index) { <i [class.on]="$index === i()"></i> }
        </div>
        <div class="actions">
          @if (i() > 0) { <button type="button" class="btn-ghost" (click)="back()">Atrás</button> }
          <span class="grow"></span>
          <button type="button" class="btn-ghost" (click)="skip()">Saltar</button>
          @if (i() < steps.length - 1) {
            <button type="button" class="btn-grad" (click)="next()">Siguiente</button>
          } @else {
            <button type="button" class="btn-grad" (click)="finish()">Entendido</button>
          }
        </div>
      </div>
    }
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 70; background: rgba(6, 19, 35, 0.55); }
    .tour {
      position: fixed; z-index: 71; left: 50%; top: 50%; transform: translate(-50%, -50%);
      width: min(420px, calc(100vw - 32px)); padding: 22px 24px; border-radius: 12px;
      background: var(--panel-solid); border: 1px solid var(--line-strong); box-shadow: var(--shadow);
    }
    .x { position: absolute; top: 12px; right: 12px; border: 0; background: transparent; color: var(--muted); padding: 4px; }
    .x:hover { color: var(--text); }
    .step-n { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--accent-text); }
    h3 { margin: 6px 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 13.5px; line-height: 1.55; color: var(--text-2); }
    .dots { display: flex; gap: 6px; margin-bottom: 16px; }
    .dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--line-strong); }
    .dots i.on { background: var(--accent); width: 18px; border-radius: 4px; }
    .actions { display: flex; align-items: center; gap: 8px; }
    .grow { flex: 1; }
  `,
})
export class WelcomeTour implements OnInit {
  private readonly onboarding = inject(OnboardingService);

  protected readonly steps = STEPS;
  protected readonly i = signal(0);
  protected readonly visible = signal(false);

  ngOnInit() {
    if (!this.onboarding.hasSeen('welcome')) this.visible.set(true);
  }

  /** Vuelve a mostrar el recorrido desde el primer paso (botón "Recorrido guiado" de Inicio). */
  open() {
    this.i.set(0);
    this.visible.set(true);
  }

  protected next() {
    this.i.update((x) => Math.min(x + 1, this.steps.length - 1));
  }
  protected back() {
    this.i.update((x) => Math.max(x - 1, 0));
  }
  protected skip() {
    this.finish();
  }
  protected finish() {
    this.visible.set(false);
    this.onboarding.markSeen('welcome');
  }
}
