import { Component, HostListener, input, signal } from '@angular/core';
import { Icon } from './icon';

/**
 * Ayuda contextual puntual: un circulo "?" que al pulsar (o enfocar con teclado) muestra
 * una explicacion corta en el momento, sin salir de la pantalla ni abrir el centro de ayuda.
 * Pensado para los conceptos que mas confunden (ALLOW/DENY, alcance, borrador...).
 */
@Component({
  selector: 'ph-hint',
  imports: [Icon],
  template: `
    <span class="hint-wrap">
      <button type="button" class="hint-btn" (click)="open.set(!open())" [attr.aria-expanded]="open()" [attr.aria-label]="'Ayuda: ' + title()">
        <ph-icon name="help" [size]="13" />
      </button>
      @if (open()) {
        <div class="hint-pop" role="tooltip">
          <b>{{ title() }}</b>
          <p>{{ text() }}</p>
        </div>
      }
    </span>
  `,
  styles: `
    .hint-wrap { position: relative; display: inline-flex; vertical-align: middle; margin-left: 4px; }
    .hint-btn {
      display: grid; place-items: center; width: 17px; height: 17px; border-radius: 50%;
      border: 1px solid var(--line-strong); background: var(--bg-1); color: var(--muted); padding: 0;
    }
    .hint-btn:hover, .hint-btn[aria-expanded="true"] { color: var(--accent-text); border-color: var(--accent-text); }
    .hint-pop {
      position: absolute; z-index: 60; top: calc(100% + 6px); left: 0; width: 240px;
      padding: 10px 12px; border-radius: 8px; font-size: 12px; line-height: 1.5; text-align: left;
      background: var(--panel-solid); border: 1px solid var(--line-strong); box-shadow: var(--shadow);
    }
    .hint-pop b { display: block; margin-bottom: 4px; font-size: 12.5px; color: var(--accent-text); }
    .hint-pop p { margin: 0; color: var(--text-2); }
  `,
})
export class Hint {
  readonly title = input.required<string>();
  readonly text = input.required<string>();
  protected readonly open = signal(false);

  @HostListener('document:click', ['$event'])
  protected onDocClick(e: MouseEvent) {
    if (!(e.target as HTMLElement)?.closest('ph-hint')) this.open.set(false);
  }
  @HostListener('document:keydown.escape')
  protected onEscape() {
    this.open.set(false);
  }
}
