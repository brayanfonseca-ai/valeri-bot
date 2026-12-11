import { Injectable, signal } from '@angular/core';

const DEFAULT_PLACEHOLDER = 'Buscar agentes, empresas, usuarios…';

/**
 * Buscador único de la barra superior. Una pantalla (p. ej. la consola de un agente) lo "toma"
 * al entrar con `claim(placeholder)` y lee `q()`; al salir llama `release()` y vuelve al genérico.
 */
@Injectable({ providedIn: 'root' })
export class TopSearchService {
  readonly q = signal('');
  readonly placeholder = signal(DEFAULT_PLACEHOLDER);

  claim(placeholder: string) {
    this.q.set('');
    this.placeholder.set(placeholder);
  }

  release() {
    this.q.set('');
    this.placeholder.set(DEFAULT_PLACEHOLDER);
  }
}
