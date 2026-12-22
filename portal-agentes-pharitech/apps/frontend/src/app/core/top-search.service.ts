import { Injectable, signal } from '@angular/core';

export const DEFAULT_PLACEHOLDER = 'Buscar agentes, empresas, usuarios…';

/**
 * Buscador único de la barra superior.
 * - Una pantalla (p. ej. la consola de un agente) lo "toma" al entrar con `claim(placeholder)`, lee `q()`
 *   y filtra su propia lista; al salir llama `release()` y vuelve al genérico.
 * - Mientras ninguna pantalla lo reclama (`claimed() === false`) la cabecera lo usa como búsqueda global.
 */
@Injectable({ providedIn: 'root' })
export class TopSearchService {
  readonly q = signal('');
  readonly placeholder = signal(DEFAULT_PLACEHOLDER);
  /** true cuando una pantalla filtra su propia lista con este buscador. */
  readonly claimed = signal(false);
  claim(placeholder: string) {
    this.q.set('');
    this.placeholder.set(placeholder);
    this.claimed.set(true);
  }
  release() {
    this.q.set('');
    this.placeholder.set(DEFAULT_PLACEHOLDER);
    this.claimed.set(false);
  }
}
