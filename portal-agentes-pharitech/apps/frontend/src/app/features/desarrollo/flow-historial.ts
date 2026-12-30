/**
 * Edición avanzada del editor de flujos (Fase 4), sin Angular ni DOM:
 *  - pila de deshacer/rehacer con instantáneas del flujo,
 *  - copiar/pegar nodos con sus conexiones internas, ids nuevos y sin secretos.
 * Prueba: npx tsx apps/frontend/src/app/features/desarrollo/flow-historial.check.ts
 */
import type { FlowConn, FlowDef, FlowNode } from './flow-model';
import { uid } from './flow-model';

export const MAX_HISTORIAL = 100;
/** Cambios seguidos de la misma clave (p. ej. escribir en un campo) dentro de esta ventana forman un solo paso. */
export const VENTANA_AGRUPAR_MS = 800;
export const DESPLAZAMIENTO_PEGAR = 40;

/** Texto que identifica el contenido del flujo (sin la vista: mover o acercar el lienzo no cuenta como cambio). */
export function claveContenido(d: FlowDef): string {
  const { view: _view, ...resto } = d as FlowDef & { view?: unknown };
  void _view;
  return JSON.stringify(resto);
}

/** Pila de instantáneas. Guarda el estado ANTERIOR a cada cambio; las instantáneas son inmutables (no se copian). */
export class Historial {
  private pasado: FlowDef[] = [];
  private futuro: FlowDef[] = [];
  private ultimaClave: string | null = null;
  private ultimaHora = 0;

  constructor(private readonly tope = MAX_HISTORIAL) {}

  get puedeDeshacer() { return this.pasado.length > 0; }
  get puedeRehacer() { return this.futuro.length > 0; }
  get tamano() { return this.pasado.length; }

  /** Vacía la pila (al cargar o recargar un flujo). */
  limpiar() { this.pasado = []; this.futuro = []; this.ultimaClave = null; this.ultimaHora = 0; }

  /**
   * Registra el estado previo a un cambio. Con `clave`, los cambios consecutivos con la misma clave en menos de
   * VENTANA_AGRUPAR_MS se agrupan en un paso (se conserva el estado previo del primero).
   */
  registrar(previo: FlowDef, clave?: string, ahora = Date.now()) {
    const agrupa = !!clave && clave === this.ultimaClave && ahora - this.ultimaHora < VENTANA_AGRUPAR_MS && this.pasado.length > 0;
    this.ultimaClave = clave ?? null;
    this.ultimaHora = ahora;
    if (agrupa) return;
    this.pasado.push(previo);
    if (this.pasado.length > this.tope) this.pasado.shift();
    this.futuro = [];
  }

  /** Devuelve el estado anterior (o null) y deja `actual` disponible para rehacer. */
  deshacer(actual: FlowDef): FlowDef | null {
    const prev = this.pasado.pop();
    if (!prev) return null;
    this.futuro.push(actual);
    this.ultimaClave = null;
    return prev;
  }

  rehacer(actual: FlowDef): FlowDef | null {
    const sig = this.futuro.pop();
    if (!sig) return null;
    this.pasado.push(actual);
    if (this.pasado.length > this.tope) this.pasado.shift();
    this.ultimaClave = null;
    return sig;
  }
}

// ---------------------------------------------------------------- copiar y pegar

export interface Portapapeles { nodes: FlowNode[]; connections: FlowConn[]; }

/** Claves cuyo valor es el NOMBRE de una variable secreta (se conserva el nombre, nunca un valor). */
const CLAVES_VARIABLE = new Set(['tokenVar', 'verifyTokenVar', 'telegramTokenVar', 'teamsSecretVar', 'claveVar', 'servicioVar', 'apiKeyVar']);
const NOMBRE_VARIABLE = /^[A-Za-z0-9_][A-Za-z0-9_:.\-]{0,79}$/;
/** Claves que podrían contener un valor secreto literal (no acaban en «Var»): se descartan al copiar. */
const CLAVE_SECRETA = /(token|secret|password|passwd|clave|apikey|api_key|authorization|accesskey|secretkey)/i;

/** Copia del nodo apta para el portapapeles: conserva solo nombres de variables y descarta valores secretos. */
export function limpiarSecretos(n: FlowNode): FlowNode {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n.data as Record<string, unknown>)) {
    if (CLAVES_VARIABLE.has(k)) {
      const s = typeof v === 'string' ? v.trim() : '';
      data[k] = NOMBRE_VARIABLE.test(s) ? s : '';
    } else if (CLAVE_SECRETA.test(k) && !/Var$/.test(k) && typeof v === 'string') {
      continue;
    } else {
      data[k] = typeof v === 'object' && v !== null ? JSON.parse(JSON.stringify(v)) : v;
    }
  }
  return { ...n, data: data as FlowNode['data'] };
}

/** Selecciona los nodos (sin el Inicio «webhook») y las conexiones ENTRE ellos. */
export function copiarSeleccion(def: FlowDef, ids: Iterable<string>): { clip: Portapapeles | null; omitidos: number } {
  const sel = new Set(ids);
  const elegidos = def.nodes.filter((n) => sel.has(n.id));
  const nodes = elegidos.filter((n) => n.type !== 'webhook').map(limpiarSecretos);
  const omitidos = elegidos.length - nodes.length;
  if (!nodes.length) return { clip: null, omitidos };
  const dentro = new Set(nodes.map((n) => n.id));
  const connections = def.connections.filter((c) => dentro.has(c.from) && dentro.has(c.to)).map((c) => ({ ...c }));
  return { clip: { nodes, connections }, omitidos };
}

/**
 * Nodos y conexiones nuevos a partir del portapapeles: ids únicos, conexiones reasignadas a los ids nuevos y
 * posición desplazada. `existentes` evita choques de id con el flujo; `max` limita la cantidad de nodos nuevos.
 */
export function pegarPortapapeles(
  clip: Portapapeles, existentes: Iterable<string>, dx = DESPLAZAMIENTO_PEGAR, dy = DESPLAZAMIENTO_PEGAR,
  generar: (p: string) => string = uid, max = Infinity,
): { nodes: FlowNode[]; connections: FlowConn[]; omitidos: number } {
  const usados = new Set(existentes);
  const nuevo = (p: string) => { let id = generar(p); while (usados.has(id)) id = generar(p); usados.add(id); return id; };
  const base = clip.nodes.filter((n) => n.type !== 'webhook');
  const tomados = base.slice(0, Math.max(0, max));
  const mapa = new Map<string, string>();
  const nodes = tomados.map((n) => {
    const limpio = limpiarSecretos(n);
    const id = nuevo('n');
    mapa.set(n.id, id);
    return { ...limpio, id, x: n.x + dx, y: n.y + dy };
  });
  const connections: FlowConn[] = clip.connections
    .filter((c) => mapa.has(c.from) && mapa.has(c.to))
    .map((c) => ({ id: nuevo('c'), from: mapa.get(c.from)!, out: c.out, to: mapa.get(c.to)! }));
  return { nodes, connections, omitidos: clip.nodes.length - nodes.length };
}

/** Ids de los nodos cuyo rectángulo (coordenadas del flujo) cruza el rectángulo de selección. */
export function nodosEnRect<T extends { id: string; x: number; y: number }>(
  nodes: T[], tam: (n: T) => { w: number; h: number },
  r: { x1: number; y1: number; x2: number; y2: number },
): string[] {
  const x1 = Math.min(r.x1, r.x2), x2 = Math.max(r.x1, r.x2), y1 = Math.min(r.y1, r.y2), y2 = Math.max(r.y1, r.y2);
  return nodes.filter((n) => { const t = tam(n); return n.x < x2 && n.x + t.w > x1 && n.y < y2 && n.y + t.h > y1; }).map((n) => n.id);
}

/** ¿Las teclas de atajo deben ignorarse porque la persona está escribiendo? */
export function escribiendoEn(t: { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown } | null | undefined): boolean {
  if (!t) return false;
  const tag = (t.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (t.isContentEditable) return true;
  return !!t.closest?.('[contenteditable=""], [contenteditable="true"], .chat');
}
