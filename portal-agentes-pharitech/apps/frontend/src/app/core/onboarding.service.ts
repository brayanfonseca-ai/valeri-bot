import { Injectable, signal } from '@angular/core';

const KEY = 'ph-onboarding-seen';

/**
 * Recuerda que pantallas ya vio una persona, para no repetirle la guia de bienvenida.
 * Se guarda en localStorage de este navegador (igual que las preferencias): no es un dato
 * de servidor, es solo "no me vuelvas a mostrar esto".
 */
@Injectable({ providedIn: 'root' })
export class OnboardingService {
  private readonly seen = signal<Set<string>>(this.load());

  hasSeen(id: string) {
    return this.seen().has(id);
  }

  markSeen(id: string) {
    if (this.seen().has(id)) return;
    const next = new Set(this.seen());
    next.add(id);
    this.seen.set(next);
    this.persist(next);
  }

  /** Vuelve a mostrar todas las guias (botón "Ver de nuevo la guía" en Preferencias/Ayuda). */
  resetAll() {
    this.seen.set(new Set());
    localStorage.removeItem(KEY);
  }

  private load(): Set<string> {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  }

  private persist(set: Set<string>) {
    try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch { /* sin almacenamiento disponible */ }
  }
}
