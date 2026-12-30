/**
 * Comparación de dos versiones de un flujo: lógica pura, sin Angular ni red.
 * La usan «Comparar con la actual» (Historial) y el paso «Cambios» del asistente de Publicar.
 * Solo cuenta el contenido: mover un bloque en el lienzo, la vista y los casos de prueba no son cambios.
 */
import { FlowConn, FlowDef, FlowNode, MenuOption, NODE_SPECS, nodeTitle, normalizeFlow, outputsOf } from './flow-model';

export interface NodoRef { id: string; tipo: string; titulo: string; }
export interface CambioCampo { campo: string; etiqueta: string; antes: string; despues: string; }
export interface NodoCambiado extends NodoRef { campos: CambioCampo[]; }
export interface ConexionRef { desde: string; salida: string; hacia: string; desdeId: string; haciaId: string; out: string; }
export interface FlowDiff {
  agregados: NodoRef[];
  eliminados: NodoRef[];
  cambiados: NodoCambiado[];
  conexionesAgregadas: ConexionRef[];
  conexionesEliminadas: ConexionRef[];
  /** true si no hay ningún cambio de contenido. */
  igual: boolean;
}

/** Flujo vacío: sirve como «antes» cuando no hay una versión anterior (primera publicación). */
export const FLUJO_VACIO: FlowDef = { nodes: [], connections: [], view: { x: 0, y: 0, zoom: 1 } };

const ETIQUETAS_EXTRA: Record<string, string> = { etiqueta: 'Nombre del paso', options: 'Opciones', tipo: 'Tipo de bloque' };

/** Texto legible de un valor del nodo (las opciones del menú se resumen una por una). */
export function textoValor(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) {
    return v.map((o) => {
      if (o && typeof o === 'object' && 'title' in (o as Record<string, unknown>)) {
        const m = o as MenuOption;
        const extra = [m.skillCode ? `habilidad ${m.skillCode}` : '', m.restringida ? 'solo autorizados' : '', m.desc ? `«${m.desc}»` : ''].filter(Boolean).join(', ');
        return `${m.title}${extra ? ` (${extra})` : ''}`;
      }
      return textoValor(o);
    }).join(' · ');
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function etiquetaCampo(n: FlowNode, campo: string): string {
  return NODE_SPECS[n.type]?.fields.find((f) => f.key === campo)?.label ?? ETIQUETAS_EXTRA[campo] ?? campo;
}

const ref = (n: FlowNode): NodoRef => ({ id: n.id, tipo: NODE_SPECS[n.type]?.label ?? String(n.type), titulo: nodeTitle(n) });
const claveConn = (c: FlowConn) => `${c.from}\u0000${c.out}\u0000${c.to}`;

function refConexion(c: FlowConn, byId: Map<string, FlowNode>): ConexionRef {
  const a = byId.get(c.from), b = byId.get(c.to);
  const salida = a ? outputsOf(a).find((p) => p.id === c.out)?.label ?? c.out : c.out;
  return { desde: a ? nodeTitle(a) : c.from, salida, hacia: b ? nodeTitle(b) : c.to, desdeId: c.from, haciaId: c.to, out: c.out };
}

/** Campos que cambiaron entre dos versiones del mismo nodo (mismo id). */
export function camposCambiados(a: FlowNode, b: FlowNode): CambioCampo[] {
  const res: CambioCampo[] = [];
  if (a.type !== b.type) res.push({ campo: 'tipo', etiqueta: ETIQUETAS_EXTRA['tipo'], antes: NODE_SPECS[a.type]?.label ?? String(a.type), despues: NODE_SPECS[b.type]?.label ?? String(b.type) });
  const da = (a.data ?? {}) as Record<string, unknown>, db = (b.data ?? {}) as Record<string, unknown>;
  // Orden estable: primero los campos del tipo (como en el panel), luego el resto alfabético.
  const orden = (NODE_SPECS[b.type]?.fields ?? []).map((f) => f.key);
  const claves = [...new Set([...Object.keys(da), ...Object.keys(db)])].sort((x, y) => {
    const ix = orden.indexOf(x), iy = orden.indexOf(y);
    if (ix !== -1 || iy !== -1) return (ix === -1 ? 999 : ix) - (iy === -1 ? 999 : iy);
    return x.localeCompare(y);
  });
  for (const k of claves) {
    const antes = textoValor(da[k]), despues = textoValor(db[k]);
    if (antes !== despues) res.push({ campo: k, etiqueta: etiquetaCampo(b, k), antes, despues });
  }
  return res;
}

/** Diferencias de contenido entre `antes` y `despues`. */
export function diffFlujos(antes: FlowDef, despues: FlowDef): FlowDiff {
  const A = normalizeFlow({ ...FLUJO_VACIO, ...antes, nodes: antes?.nodes ?? [], connections: antes?.connections ?? [] });
  const B = normalizeFlow({ ...FLUJO_VACIO, ...despues, nodes: despues?.nodes ?? [], connections: despues?.connections ?? [] });
  const ia = new Map(A.nodes.map((n) => [n.id, n]));
  const ib = new Map(B.nodes.map((n) => [n.id, n]));
  const agregados = B.nodes.filter((n) => !ia.has(n.id)).map(ref);
  const eliminados = A.nodes.filter((n) => !ib.has(n.id)).map(ref);
  const cambiados: NodoCambiado[] = [];
  for (const n of B.nodes) {
    const prev = ia.get(n.id);
    if (!prev) continue;
    const campos = camposCambiados(prev, n);
    if (campos.length) cambiados.push({ ...ref(n), campos });
  }
  const ca = new Set(A.connections.map(claveConn));
  const cb = new Set(B.connections.map(claveConn));
  const conexionesAgregadas = B.connections.filter((c) => !ca.has(claveConn(c))).map((c) => refConexion(c, ib));
  const conexionesEliminadas = A.connections.filter((c) => !cb.has(claveConn(c))).map((c) => refConexion(c, ia));
  return {
    agregados, eliminados, cambiados, conexionesAgregadas, conexionesEliminadas,
    igual: !agregados.length && !eliminados.length && !cambiados.length && !conexionesAgregadas.length && !conexionesEliminadas.length,
  };
}

/** Resumen corto: «2 bloques nuevos, 1 eliminado, 3 cambiados, 4 conexiones nuevas, 1 quitada». */
export function resumenDiff(d: FlowDiff): string {
  if (d.igual) return 'Sin cambios de contenido.';
  const p: string[] = [];
  if (d.agregados.length) p.push(`${d.agregados.length} bloque(s) nuevo(s)`);
  if (d.eliminados.length) p.push(`${d.eliminados.length} eliminado(s)`);
  if (d.cambiados.length) p.push(`${d.cambiados.length} cambiado(s)`);
  if (d.conexionesAgregadas.length) p.push(`${d.conexionesAgregadas.length} conexión(es) nueva(s)`);
  if (d.conexionesEliminadas.length) p.push(`${d.conexionesEliminadas.length} conexión(es) quitada(s)`);
  return p.join(', ') + '.';
}
