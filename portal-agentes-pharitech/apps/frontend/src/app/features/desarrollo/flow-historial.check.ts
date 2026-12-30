/**
 * Prueba de deshacer/rehacer y de copiar/pegar, sin navegador:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-historial.check.ts
 */
import { FlowDef, FlowNode, newNode } from './flow-model';
import { DESPLAZAMIENTO_PEGAR, Historial, claveContenido, copiarSeleccion, escribiendoEn, nodosEnRect, pegarPortapapeles } from './flow-historial';

let ok = 0, mal = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log(`ok    ${n}`); } else { mal++; console.log(`FALLA ${n} ${d}`); } };

const mk = (n: number): FlowDef => ({ nodes: Array.from({ length: n }, (_, i) => ({ ...newNode('mensaje', i * 10, 0), id: `n${i}` })), connections: [], view: { x: 0, y: 0, zoom: 1 } });

// ---- deshacer / rehacer
{
  const h = new Historial();
  check('vacío: no se puede deshacer ni rehacer', !h.puedeDeshacer && !h.puedeRehacer);
  const a = mk(1), b = mk(2), c = mk(3);
  h.registrar(a); h.registrar(b);
  check('con pasos se puede deshacer', h.puedeDeshacer && !h.puedeRehacer);
  const u1 = h.deshacer(c);
  check('deshacer devuelve el estado previo', u1 === b);
  const u2 = h.deshacer(b);
  check('deshacer dos veces llega al primero', u2 === a && !h.puedeDeshacer);
  check('deshacer sin pasos devuelve null', h.deshacer(a) === null);
  const r1 = h.rehacer(a);
  check('rehacer devuelve el estado deshecho', r1 === b && h.puedeDeshacer);
  const r2 = h.rehacer(b);
  check('rehacer dos veces recupera el último', r2 === c && !h.puedeRehacer);
  h.deshacer(c);
  h.registrar(b);
  check('un cambio nuevo borra la pila de rehacer', !h.puedeRehacer);
  h.limpiar();
  check('limpiar vacía todo', !h.puedeDeshacer && !h.puedeRehacer && h.tamano === 0);
}
{
  const h = new Historial();
  for (let i = 0; i < 130; i++) h.registrar(mk(1));
  check('el tope es 100 pasos', h.tamano === 100, String(h.tamano));
  const primero = mk(2);
  const h2 = new Historial(3);
  h2.registrar(primero); h2.registrar(mk(3)); h2.registrar(mk(4)); h2.registrar(mk(5));
  let ult: FlowDef | null = null, act = mk(6);
  while (h2.puedeDeshacer) { ult = h2.deshacer(act); act = ult!; }
  check('al pasar el tope se descarta lo más antiguo', ult !== primero && ult!.nodes.length === 3);
}
{
  const h = new Historial();
  const a = mk(1), b = mk(2);
  h.registrar(a, 'campo:n0:texto', 1000);
  h.registrar(b, 'campo:n0:texto', 1300);
  h.registrar(b, 'campo:n0:texto', 1500);
  check('escribir seguido en un campo es un solo paso', h.tamano === 1);
  h.registrar(b, 'campo:n0:texto', 5000);
  check('pasada la ventana se registra otro paso', h.tamano === 2);
  h.registrar(b, 'campo:n0:otro', 5100);
  check('otro campo es otro paso', h.tamano === 3);
  const u = h.deshacer(mk(3));
  h.registrar(u!, 'campo:n0:otro', 5200);
  check('tras deshacer no se agrupa con el paso anterior', h.tamano === 3);
  check('el primer estado del grupo es el que se restaura', (() => { const g = new Historial(); g.registrar(a, 'k', 0); g.registrar(b, 'k', 10); return g.deshacer(mk(3)) === a; })());
}
// ---- dirty: la clave ignora la vista
{
  const a = mk(2);
  const movida: FlowDef = { ...a, view: { x: 50, y: 50, zoom: 2 } };
  check('mover la vista no cambia la clave de contenido', claveContenido(a) === claveContenido(movida));
  const editada: FlowDef = { ...a, nodes: a.nodes.map((n, i) => (i ? n : { ...n, x: 99 })) };
  check('mover un nodo cambia la clave', claveContenido(a) !== claveContenido(editada));
  const h = new Historial();
  const guardada = claveContenido(a);
  h.registrar(a);
  const u = h.deshacer(editada)!;
  check('deshacer hasta lo guardado deja el flujo sin cambios', claveContenido(u) === guardada);
}

// ---- copiar / pegar
const nodo = (id: string, type: FlowNode['type'], x: number, y: number, data: Record<string, unknown> = {}): FlowNode => ({ ...newNode(type, x, y), id, data: { ...newNode(type, x, y).data, ...data } as FlowNode['data'] });
const flujo: FlowDef = {
  nodes: [
    nodo('w1', 'webhook', 0, 0),
    nodo('a', 'mensaje', 100, 0),
    nodo('b', 'mensaje', 300, 0),
    nodo('c', 'canal', 500, 0, { conexionId: 'x1', conexionRef: 'CON-0001', tokenVar: 'CONEXION:CON-0001', tokenSecreto: 'EAAG-SECRETO-REAL', apiKey: 'sk-123' }),
  ],
  connections: [
    { id: 'c1', from: 'w1', out: 'out', to: 'a' },
    { id: 'c2', from: 'a', out: 'out', to: 'b' },
    { id: 'c3', from: 'b', out: 'out', to: 'c' },
  ],
  view: { x: 0, y: 0, zoom: 1 },
};
{
  const { clip, omitidos } = copiarSeleccion(flujo, ['a', 'b']);
  check('copia los nodos elegidos', clip?.nodes.length === 2 && omitidos === 0);
  check('copia solo las conexiones entre ellos', clip?.connections.length === 1 && clip.connections[0].id === 'c2');
  const p = pegarPortapapeles(clip!, flujo.nodes.map((n) => n.id));
  check('los nodos pegados tienen ids nuevos y únicos', p.nodes.length === 2 && new Set([...p.nodes.map((n) => n.id), ...flujo.nodes.map((n) => n.id)]).size === 6);
  check('la conexión interna apunta a los ids nuevos', p.connections.length === 1 && p.connections[0].from === p.nodes[0].id && p.connections[0].to === p.nodes[1].id);
  check('el id de la conexión pegada es nuevo', p.connections[0].id !== 'c2');
  check('la posición se desplaza 40 px', p.nodes[0].x === 100 + DESPLAZAMIENTO_PEGAR && p.nodes[0].y === DESPLAZAMIENTO_PEGAR && DESPLAZAMIENTO_PEGAR === 40);
  check('pegar no altera el portapapeles', clip!.nodes[0].id === 'a' && clip!.nodes[0].x === 100);
  const p2 = pegarPortapapeles(clip!, [...flujo.nodes.map((n) => n.id), ...p.nodes.map((n) => n.id)], 80, 80);
  check('pegar de nuevo da ids distintos', p2.nodes.every((n) => !p.nodes.some((m) => m.id === n.id)) && p2.nodes[0].x === 180);
}
{
  const { clip, omitidos } = copiarSeleccion(flujo, ['w1', 'a']);
  check('el Inicio (webhook) nunca se copia', clip?.nodes.length === 1 && clip.nodes[0].id === 'a' && omitidos === 1);
  check('solo el Inicio: no hay nada que copiar', copiarSeleccion(flujo, ['w1']).clip === null && copiarSeleccion(flujo, ['w1']).omitidos === 1);
  check('la conexión desde el Inicio no se copia', clip!.connections.length === 0);
  const forzado = pegarPortapapeles({ nodes: [flujo.nodes[0], flujo.nodes[1]], connections: [flujo.connections[0]] }, []);
  check('pegar tampoco duplica el Inicio aunque venga en el portapapeles', forzado.nodes.length === 1 && forzado.omitidos === 1 && forzado.connections.length === 0);
}
{
  const { clip } = copiarSeleccion(flujo, ['c']);
  const d = clip!.nodes[0].data as Record<string, unknown>;
  check('conserva el nombre de variable de la conexión', d['tokenVar'] === 'CONEXION:CON-0001');
  check('descarta valores secretos literales', !('tokenSecreto' in d) && !('apiKey' in d) && !JSON.stringify(clip).includes('EAAG-SECRETO-REAL') && !JSON.stringify(clip).includes('sk-123'));
  const raro = nodo('r', 'canal', 0, 0, { tokenVar: 'EAAGabc def ghi secreto largo con espacios' });
  const lim = copiarSeleccion({ ...flujo, nodes: [raro], connections: [] }, ['r']).clip!.nodes[0].data as Record<string, unknown>;
  check('un valor que no es un nombre de variable se vacía', lim['tokenVar'] === '');
  const ok2 = pegarPortapapeles(clip!, ['c']).nodes[0].data as Record<string, unknown>;
  check('lo pegado tampoco lleva secretos', !('tokenSecreto' in ok2) && ok2['tokenVar'] === 'CONEXION:CON-0001');
  check('el nodo original no se modifica', (flujo.nodes[3].data as Record<string, unknown>)['tokenSecreto'] === 'EAAG-SECRETO-REAL');
}
{
  let k = 0;
  const gen = (pre: string) => `${pre}${k++ < 3 ? 'dup' : k}`;
  const q = pegarPortapapeles(copiarSeleccion(flujo, ['a', 'b']).clip!, ['ndup'], 40, 40, gen);
  check('evita ids ya usados', new Set(q.nodes.map((n) => n.id)).size === 2 && !q.nodes.some((n) => n.id === 'ndup'));
  const lim = pegarPortapapeles(copiarSeleccion(flujo, ['a', 'b']).clip!, [], 40, 40, undefined, 1);
  check('respeta el máximo de nodos', lim.nodes.length === 1 && lim.connections.length === 0 && lim.omitidos === 1);
}

// ---- selección por rectángulo y atajos
{
  const ns = [{ id: 'p', x: 0, y: 0 }, { id: 'q', x: 500, y: 500 }, { id: 'r', x: 190, y: 50 }];
  const tam = () => ({ w: 200, h: 100 });
  check('el rectángulo elige los nodos que toca', nodosEnRect(ns, tam, { x1: 195, y1: 60, x2: -10, y2: 70 }).join() === 'p,r');
  check('un rectángulo vacío no elige nada', nodosEnRect(ns, tam, { x1: 300, y1: 300, x2: 320, y2: 320 }).length === 0);
  check('escribir en input/textarea/select ignora atajos', escribiendoEn({ tagName: 'INPUT' }) && escribiendoEn({ tagName: 'textarea' }) && escribiendoEn({ tagName: 'SELECT' }));
  check('contenteditable ignora atajos', escribiendoEn({ tagName: 'DIV', isContentEditable: true }));
  check('el chat de Probar flujo ignora atajos', escribiendoEn({ tagName: 'DIV', closest: (s) => (s.includes('.chat') ? {} : null) }));
  check('el lienzo no ignora atajos', !escribiendoEn({ tagName: 'SECTION', closest: () => null }) && !escribiendoEn(null));
}

console.log(`\n${ok} ok, ${mal} fallas`);
if (mal) process.exit(1);
