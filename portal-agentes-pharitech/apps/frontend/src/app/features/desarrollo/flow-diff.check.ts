/**
 * Comparación de versiones de un flujo (flow-diff.ts), sin navegador ni red:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-diff.check.ts
 * Corpus: flujos reales de Valeri y Paula. Sale con código 1 si algo falla.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FlowDef } from './flow-model';
import { FLUJO_VACIO, diffFlujos, resumenDiff } from './flow-diff';

let ok = 0, mal = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log(`ok    ${n}`); } else { mal++; console.log(`FALLA ${n} ${d}`); } };

const root = resolve(__dirname, '../../../../../..');
const copia = (d: FlowDef): FlowDef => JSON.parse(JSON.stringify(d));

for (const f of ['valeri-flujo-completo.json', 'paula-flujo-completo.json']) {
  const j = JSON.parse(readFileSync(resolve(root, 'database/flujos', f), 'utf8')) as Record<string, unknown>;
  const def = ((j['definicion'] as FlowDef) ?? (j as unknown as FlowDef));
  const n = def.nodes.length, c = def.connections.length;

  const mismo = diffFlujos(def, copia(def));
  check(`${f}: una copia idéntica no tiene cambios`, mismo.igual && resumenDiff(mismo) === 'Sin cambios de contenido.');

  const movido = copia(def);
  movido.nodes = movido.nodes.map((x) => ({ ...x, x: x.x + 120, y: x.y - 40 }));
  movido.view = { x: 999, y: 999, zoom: 0.3 };
  check(`${f}: mover bloques o la vista no cuenta como cambio`, diffFlujos(def, movido).igual);

  const desdeCero = diffFlujos(FLUJO_VACIO, def);
  check(`${f}: desde un flujo vacío todo es nuevo (${n} bloques, ${c} conexiones)`, desdeCero.agregados.length === n && desdeCero.conexionesAgregadas.length === c && !desdeCero.eliminados.length && !desdeCero.cambiados.length);
  const aCero = diffFlujos(def, FLUJO_VACIO);
  check(`${f}: hacia un flujo vacío todo se elimina`, aCero.eliminados.length === n && aCero.conexionesEliminadas.length === c && !aCero.agregados.length);

  // Quitar un bloque con mensaje: aparece eliminado y sus conexiones quitadas.
  const victima = def.nodes.find((x) => x.type === 'mensaje') ?? def.nodes[1];
  const sinNodo = copia(def);
  sinNodo.nodes = sinNodo.nodes.filter((x) => x.id !== victima.id);
  sinNodo.connections = sinNodo.connections.filter((x) => x.from !== victima.id && x.to !== victima.id);
  const tocadas = def.connections.filter((x) => x.from === victima.id || x.to === victima.id).length;
  const dq = diffFlujos(def, sinNodo);
  check(`${f}: quitar «${victima.id}» lo lista como eliminado`, dq.eliminados.length === 1 && dq.eliminados[0].id === victima.id && !dq.agregados.length && !dq.cambiados.length);
  check(`${f}: quitar el bloque quita sus ${tocadas} conexiones`, dq.conexionesEliminadas.length === tocadas && dq.conexionesEliminadas.every((x) => x.desdeId === victima.id || x.haciaId === victima.id));
  const inverso = diffFlujos(sinNodo, def);
  check(`${f}: la comparación inversa lo lista como agregado`, inverso.agregados.length === 1 && inverso.agregados[0].id === victima.id && inverso.conexionesAgregadas.length === tocadas);

  // Cambiar un campo: antes → después con la etiqueta del panel.
  const cambio = copia(def);
  const m = cambio.nodes.find((x) => x.id === victima.id)!;
  const antes = String(m.data['texto'] ?? '');
  m.data = { ...m.data, texto: 'Texto nuevo de prueba', etiqueta: 'Paso renombrado' };
  const dc = diffFlujos(def, cambio);
  const campo = dc.cambiados[0]?.campos.find((x) => x.campo === 'texto');
  check(`${f}: cambiar el texto se ve campo por campo`, dc.cambiados.length === 1 && !!campo && campo.antes === antes && campo.despues === 'Texto nuevo de prueba' && campo.etiqueta.length > 0, JSON.stringify(dc.cambiados[0]?.campos));
  check(`${f}: renombrar el paso aparece como «Nombre del paso»`, !!dc.cambiados[0]?.campos.some((x) => x.etiqueta === 'Nombre del paso' && x.despues === 'Paso renombrado'));
  check(`${f}: el bloque cambiado muestra su nombre nuevo`, dc.cambiados[0]?.titulo === 'Paso renombrado');

  // Reconectar una salida: una conexión quitada y una nueva.
  const reco = copia(def);
  const c0 = reco.connections[0];
  const otro = reco.nodes.find((x) => x.id !== c0.to && x.id !== c0.from && x.type !== 'nota')!;
  reco.connections = [{ ...c0, id: 'c_nueva', to: otro.id }, ...reco.connections.slice(1)];
  const dr = diffFlujos(def, reco);
  check(`${f}: reconectar una salida = 1 conexión nueva y 1 quitada`, dr.conexionesAgregadas.length === 1 && dr.conexionesEliminadas.length === 1 && dr.conexionesAgregadas[0].haciaId === otro.id && !dr.cambiados.length);
  check(`${f}: la conexión usa la etiqueta de la salida`, dr.conexionesAgregadas[0].salida.length > 0 && dr.conexionesAgregadas[0].desde.length > 0);
  const soloId = copia(def);
  soloId.connections = soloId.connections.map((x, i) => ({ ...x, id: `otro_${i}` }));
  check(`${f}: cambiar solo el id interno de las conexiones no es un cambio`, diffFlujos(def, soloId).igual);

  // Opciones de un menú.
  const menu = def.nodes.find((x) => x.type === 'menu' && (x.data.options ?? []).length);
  if (menu) {
    const om = copia(def);
    const mm = om.nodes.find((x) => x.id === menu.id)!;
    mm.data = { ...mm.data, options: [...(mm.data.options ?? []), { id: 'op_extra', title: 'Opción extra', skillCode: 'opcion_extra' }] };
    const dm = diffFlujos(def, om);
    const op = dm.cambiados[0]?.campos.find((x) => x.campo === 'options');
    check(`${f}: añadir una opción de menú se ve en «Opciones»`, !!op && op.etiqueta === 'Opciones' && op.despues.includes('Opción extra (habilidad opcion_extra)') && !op.antes.includes('Opción extra'));
  }
}

// Corpus cruzado: Valeri contra Paula (comparten algunos ids) nunca lanza y es simétrico.
{
  const leer = (f: string) => { const j = JSON.parse(readFileSync(resolve(root, 'database/flujos', f), 'utf8')) as Record<string, unknown>; return (j['definicion'] as FlowDef) ?? (j as unknown as FlowDef); };
  const v = leer('valeri-flujo-completo.json'), p = leer('paula-flujo-completo.json');
  const vp = diffFlujos(v, p), pv = diffFlujos(p, v);
  check('Valeri → Paula y Paula → Valeri son simétricos', vp.agregados.length === pv.eliminados.length && vp.eliminados.length === pv.agregados.length && vp.cambiados.length === pv.cambiados.length
    && vp.conexionesAgregadas.length === pv.conexionesEliminadas.length && !vp.igual);
  check('un flujo sin listas no lanza', (() => { try { diffFlujos({} as FlowDef, { nodes: [], connections: [] } as unknown as FlowDef); return true; } catch { return false; } })());
}

console.log(`\n${ok} ok, ${mal} fallas`);
process.exit(mal ? 1 : 0);
