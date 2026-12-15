import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { uuid } from '../../core/ids';

/**
 * Respuestas rápidas PRIVADAS del asesor: viven en localStorage del navegador, separadas por
 * id de usuario (`jan.paula.quickReplies.<userId>`). No viajan al servidor.
 */
export interface QuickReply { id: string; title: string; text: string; }

const PREFIX = 'jan.paula.quickReplies.';

@Injectable({ providedIn: 'root' })
export class PaulaQuickReplies {
  private readonly auth = inject(AuthService);
  private readonly _items = signal<QuickReply[]>([]);
  readonly items = this._items.asReadonly();
  /** Prefijo de la clave en localStorage; cada agente usa el suyo (Valeri lo cambia). */
  protected readonly prefix: string = PREFIX;

  private key() {
    const id = this.auth.user()?.id;
    return id ? this.prefix + id : null;
  }

  load() {
    const key = this.key();
    if (!key) { this._items.set([]); return; }
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? '[]') as QuickReply[];
      this._items.set(Array.isArray(parsed) ? parsed.filter((r) => r && r.id && r.title && r.text) : []);
    } catch { this._items.set([]); }
  }

  private persist(list: QuickReply[]) {
    this._items.set(list);
    const key = this.key();
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* cuota o modo privado: queda en memoria */ }
  }

  add(title: string, text: string) {
    const t = title.trim(); const x = text.trim();
    if (!t || !x) return false;
    this.persist([...this._items(), { id: uuid(), title: t, text: x }]);
    return true;
  }

  update(id: string, title: string, text: string) {
    const t = title.trim(); const x = text.trim();
    if (!t || !x) return false;
    this.persist(this._items().map((r) => (r.id === id ? { ...r, title: t, text: x } : r)));
    return true;
  }

  remove(id: string) {
    this.persist(this._items().filter((r) => r.id !== id));
  }
}

/** Respuestas rápidas de la consola de Valeri: clave propia (jan.valeri.quickReplies.<userId>), sin tocar las de Paula. */
@Injectable({ providedIn: 'root' })
export class ValeriQuickReplies extends PaulaQuickReplies {
  protected override readonly prefix = 'jan.valeri.quickReplies.';
}
