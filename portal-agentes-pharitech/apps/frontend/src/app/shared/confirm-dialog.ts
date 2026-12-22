import { Component, ElementRef, computed, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

export interface ConfirmOptions {
  title: string;
  /** Texto principal (qué va a pasar). */
  message: string;
  /** Aviso adicional (impacto, irreversibilidad…). */
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Estilo rojo para acciones destructivas. */
  danger?: boolean;
  /** Si se indica, hay que escribir exactamente este texto (nombre o código) para habilitar «Confirmar». */
  requireText?: string;
}

/**
 * Diálogo de confirmación propio del portal (reemplaza a window.confirm).
 * Uso: `<ph-confirm-dialog />` en la plantilla, `dlg = viewChild.required(ConfirmDialog)` y
 * `if (!(await this.dlg().ask({ ... }))) return;`.
 * Accesible: role="dialog", aria-modal, foco atrapado, Esc cancela, devuelve el foco al abrir.
 */
@Component({
  selector: 'ph-confirm-dialog',
  imports: [FormsModule],
  template: `
    @if (opts(); as o) {
      <div class="back" (mousedown)="onBackdrop($event)">
        <div #box class="dlg" role="dialog" aria-modal="true" aria-labelledby="cd-title" aria-describedby="cd-msg"
             [class.danger]="o.danger" (keydown)="onKey($event)">
          <h2 id="cd-title">{{ o.title }}</h2>
          <p id="cd-msg" class="msg">{{ o.message }}</p>
          @if (o.detail) { <p class="detail" [class.danger]="o.danger">{{ o.detail }}</p> }
          @if (o.requireText) {
            <label class="req">Para confirmar, escribe <b>{{ o.requireText }}</b>
              <input #typed class="input" autocomplete="off" spellcheck="false" [ngModel]="typedText()" (ngModelChange)="typedText.set($event)"
                     (keydown.enter)="confirm()" [attr.aria-label]="'Escribe ' + o.requireText + ' para confirmar'" />
            </label>
          }
          <div class="acts">
            <button #cancelBtn class="btn-ghost" type="button" (click)="close(false)">{{ o.cancelLabel ?? 'Cancelar' }}</button>
            <button class="btn-grad" type="button" [class.btn-danger]="o.danger" [disabled]="!canConfirm()" (click)="confirm()">{{ o.confirmLabel ?? 'Confirmar' }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .back { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, .55); }
    .dlg { width: min(460px, 100%); max-height: 90vh; overflow: auto; padding: 20px 22px; border-radius: 12px; background: var(--panel); color: var(--text);
      border: 1px solid var(--line-strong, var(--line)); box-shadow: 0 20px 60px rgba(0, 0, 0, .45); }
    .dlg.danger { border-color: color-mix(in srgb, var(--jan-danger-text, #e5484d) 55%, transparent); }
    h2 { margin: 0 0 8px; font-size: 17px; }
    .msg { margin: 0 0 10px; font-size: 13.5px; line-height: 1.5; }
    .detail { margin: 0 0 12px; padding: 9px 11px; border-radius: 8px; font-size: 12.5px; line-height: 1.45; color: var(--muted); background: rgba(var(--accent-rgb), .08); }
    .detail.danger { color: var(--bad-text); background: var(--jan-danger-bg); }
    .req { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 12px; font-size: 12.5px; color: var(--muted); }
    .req b { color: var(--text); user-select: all; }
    .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
    .acts button { min-height: 36px; padding: 0 16px; font-size: 13px; white-space: nowrap; }
    .btn-danger { background: var(--jan-danger-text, #c93c3c); color: #fff; border-color: transparent; }
    .acts button:disabled { opacity: .5; cursor: not-allowed; }
  `,
})
export class ConfirmDialog {
  protected readonly opts = signal<ConfirmOptions | null>(null);
  protected readonly typedText = signal('');
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  private resolver: ((v: boolean) => void) | null = null;
  private opener: HTMLElement | null = null;

  protected readonly canConfirm = computed(() => {
    const o = this.opts();
    if (!o) return false;
    return !o.requireText || this.typedText().trim().toLowerCase() === o.requireText.trim().toLowerCase();
  });

  /** Abre el diálogo y resuelve true (confirmó) o false (canceló / Esc / clic fuera). */
  ask(o: ConfirmOptions): Promise<boolean> {
    this.resolver?.(false);
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.typedText.set('');
    this.opts.set(o);
    setTimeout(() => {
      const el = this.box()?.nativeElement;
      const target = el?.querySelector<HTMLElement>('input') ?? el?.querySelector<HTMLElement>('button');
      target?.focus();
    }, 0);
    return new Promise<boolean>((res) => (this.resolver = res));
  }

  protected confirm() {
    if (this.canConfirm()) this.close(true);
  }

  protected close(v: boolean) {
    this.opts.set(null);
    const r = this.resolver;
    this.resolver = null;
    r?.(v);
    this.opener?.focus?.();
  }

  protected onBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.close(false);
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(false); return; }
    if (e.key !== 'Tab') return;
    const f = Array.from(this.box()?.nativeElement.querySelectorAll<HTMLElement>('input,button:not([disabled])') ?? []);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}
