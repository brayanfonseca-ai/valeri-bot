/**
 * Nodo Subflujo (plantilla reutilizada como un paso), sin navegador ni red:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-subflujo.check.ts
 * Revisa la validación (editor = servidor), la recursión, la profundidad máxima y el simulador.
 * Sale con código 1 si algo falla.
 */
import { CatalogoSubflujos, FlowConn, FlowDef, FlowNode, MAX_PROFUNDIDAD_SUBFLUJO, NODE_SPECS, PlantillaSubflujo, claveSubflujo, outputsOf, subflujosPendientes, validate } from './flow-model';
import { FlowSim, nuevaMemoria } from './flow-sim';
import { ejecutarCaso, nuevoCaso } from './flow-casos';
import { validarFlujo } from '../../../../../backend/src/modules/desarrollo/flow-core/validar-flujo';

let ok = 0, mal = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log(`ok    ${n}`); } else { mal++; console.log(`FALLA ${n} ${d}`); } };

const nodo = (id: string, type: FlowNode['type'], data: FlowNode['data'] = {}): FlowNode => ({ id, type, x: 0, y: 0, data });
const con = (from: string, to: string, out = 'out'): FlowConn => ({ id: `c_${from}_${out}`, from, out, to });
const flujo = (nodes: FlowNode[], connections: FlowConn[]): FlowDef => ({ nodes, connections, view: { x: 0, y: 0, zoom: 1 } });
const sub = (id: string, plantillaId: string, version = '') => nodo(id, 'subflujo', { plantillaId, plantillaVersion: version, plantillaNombre: '' });
const plantilla = (id: string, nombre: string, version: number, def: FlowDef): PlantillaSubflujo => ({ id, nombre, version, definicion: def });
const uuid = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;

const A = uuid(1), B = uuid(2), SIN_INICIO = uuid(3);
const C = [uuid(11), uuid(12), uuid(13), uuid(14)];

// Plantilla A: pide el número de pedido y termina (su Fin no se le dice al cliente: vuelve al flujo principal).
const defA = flujo(
  [nodo('ini', 'webhook', { entradaTipo: 'mensaje' }), nodo('p', 'pregunta', { texto: '¿Número de pedido?', variable: 'pedido' }), nodo('m', 'mensaje', { texto: 'Pedido {{pedido}} anotado.' }), nodo('f', 'fin', { texto: 'ADIÓS DE LA PLANTILLA' })],
  [con('ini', 'p'), con('p', 'm'), con('m', 'f')],
);
// Plantilla B: se incluye a sí misma.
const defB = flujo([nodo('ini', 'webhook', { entradaTipo: 'mensaje' }), sub('s', B), nodo('f', 'fin', { texto: 'x' })], [con('ini', 's'), con('s', 'f')]);
// Cadena C1 → C2 → C3 → C4 (C4 solo saluda).
const defC = (i: number): FlowDef => i === 3
  ? flujo([nodo('ini', 'webhook', { entradaTipo: 'mensaje' }), nodo('m', 'mensaje', { texto: 'Hola desde el nivel 4' }), nodo('f', 'fin', { texto: 'x' })], [con('ini', 'm'), con('m', 'f')])
  : flujo([nodo('ini', 'webhook', { entradaTipo: 'mensaje' }), sub('s', C[i + 1]), nodo('f', 'fin', { texto: 'x' })], [con('ini', 's'), con('s', 'f')]);

const catalogo: CatalogoSubflujos = {
  [claveSubflujo(A, '2')]: plantilla(A, 'Pedir pedido', 2, defA),
  [claveSubflujo(B, '')]: plantilla(B, 'Recursiva', 1, defB),
  [claveSubflujo(SIN_INICIO, '')]: plantilla(SIN_INICIO, 'Sin inicio', 1, flujo([nodo('m', 'mensaje', { texto: 'hola' })], [])),
  ...Object.fromEntries(C.map((id, i) => [claveSubflujo(id, ''), plantilla(id, `Nivel ${i + 1}`, 1, defC(i))])),
};

/** Flujo principal: Inicio → Mensaje → Subflujo → Mensaje → Fin, con temporizador de inactividad. */
const principal = (s: FlowNode) => flujo(
  [nodo('w', 'webhook', { entradaTipo: 'mensaje' }), nodo('hola', 'mensaje', { texto: 'Hola' }), s, nodo('despues', 'mensaje', { texto: 'De vuelta: {{pedido}}' }), nodo('fin', 'fin', { texto: 'Chao' }),
    nodo('t', 'temporizador', { minutos: '5' }), nodo('tfin', 'fin', { texto: 'Cerrado por inactividad' })],
  [con('w', 'hola'), con('hola', s.id), con(s.id, 'despues'), con('despues', 'fin'), con('t', 'tfin', 'vencio')],
);
const errores = (d: FlowDef, cat: CatalogoSubflujos = catalogo) => validate(d, [], cat).filter((i) => i.level === 'error');
const errSub = (d: FlowDef, cat: CatalogoSubflujos = catalogo) => errores(d, cat).filter((i) => i.nodeId === 's');
const mismo = (d: FlowDef, cat: CatalogoSubflujos) => {
  const e = validate(d, [], cat).map((i) => `${i.level}:${i.text}`).sort();
  const v = validarFlujo(d as unknown as Record<string, unknown>, cat);
  const s = [...v.errores, ...v.avisos].map((i) => `${i.level}:${i.text}`).sort();
  return e.length === s.length && e.every((x, i) => x === s[i]);
};

// ---- catálogo y paleta ----
check('«Subflujo» está en el grupo Lógica', NODE_SPECS.subflujo.label === 'Subflujo' && NODE_SPECS.subflujo.group === 'Lógica' && !NODE_SPECS.subflujo.hidden);
check('el Subflujo tiene una salida «Al terminar»', JSON.stringify(outputsOf(sub('s', A))) === JSON.stringify([{ id: 'out', label: 'Al terminar' }]));

// ---- validación ----
const bien = principal(sub('s', A, '2'));
check('con la plantilla cargada el flujo no tiene errores', errores(bien).length === 0, JSON.stringify(errores(bien)));
check('sin la plantilla en el catálogo: «no existe o no está disponible»', errSub(bien, {}).some((i) => i.text.includes('no existe o no está disponible')));
check('una versión que no está cargada también es «no existe»', errSub(principal(sub('s', A, '7'))).some((i) => i.text.includes('(versión 7) no existe')));
check('plantilla marcada como null (borrada) = «no existe»', errSub(bien, { [claveSubflujo(A, '2')]: null }).length === 1);
check('sin plantilla elegida: falta «Plantilla»', errSub(principal(sub('s', ''))).some((i) => i.text.includes('falta «Plantilla»')));
check('versión que no es un número: error', errSub(principal(sub('s', A, 'abc'))).some((i) => i.text.includes('número entero')));
check('una plantilla que se incluye a sí misma es un error', errSub(principal(sub('s', B))).some((i) => i.text.includes('se incluye a sí misma')));
check('plantilla sin Inicio: error', errSub(principal(sub('s', SIN_INICIO))).some((i) => i.text.includes('no tiene «Inicio')));
check(`${MAX_PROFUNDIDAD_SUBFLUJO} subflujos anidados están permitidos (C2 → C3 → C4)`, errSub(principal(sub('s', C[1]))).length === 0, JSON.stringify(errSub(principal(sub('s', C[1])))));
check(`${MAX_PROFUNDIDAD_SUBFLUJO + 1} anidados es un error (C1 → C2 → C3 → C4)`, errSub(principal(sub('s', C[0]))).some((i) => i.text.includes(`más de ${MAX_PROFUNDIDAD_SUBFLUJO} subflujos`)));
for (const [n, d, cat] of [
  ['flujo bien', bien, catalogo], ['plantilla faltante', bien, {}], ['recursiva', principal(sub('s', B)), catalogo],
  ['demasiado profundo', principal(sub('s', C[0])), catalogo], ['sin inicio', principal(sub('s', SIN_INICIO)), catalogo],
] as [string, FlowDef, CatalogoSubflujos][]) check(`servidor = editor: ${n}`, mismo(d, cat));

// ---- plantillas que hay que cargar ----
check('pendientes: sin catálogo pide la plantilla del flujo', JSON.stringify(subflujosPendientes(bien, {}).map((r) => r.clave)) === JSON.stringify([claveSubflujo(A, '2')]));
check('pendientes: con todo cargado no pide nada', subflujosPendientes(principal(sub('s', C[0])), catalogo).length === 0);
const parcial: CatalogoSubflujos = { [claveSubflujo(C[0], '')]: catalogo[claveSubflujo(C[0], '')] };
check('pendientes: va nivel a nivel (tras C1 pide C2)', JSON.stringify(subflujosPendientes(principal(sub('s', C[0])), parcial).map((r) => r.id)) === JSON.stringify([C[1]]));
check('pendientes: la recursiva no se pide en bucle', subflujosPendientes(principal(sub('s', B)), catalogo).length === 0);

// ---- simulador ----
{
  const s = new FlowSim(bien, { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  check('entra al subflujo y espera la pregunta de la plantilla', s.waiting?.kind === 'pregunta' && s.waiting.nodeId === 'p' && s.msgs.some((m) => m.text.includes('Entra al subflujo «Pedir pedido»')));
  check('mientras está dentro, el nodo activo es el Subflujo del lienzo', s.activeId === 's' && s.profundidad === 1);
  check('el nodo que espera es el de la plantilla', s.nodoEspera()?.data['texto'] === '¿Número de pedido?');
  s.answer('A-77');
  check('al llegar al Fin de la plantilla vuelve por «Al terminar»', s.msgs.some((m) => m.text === 'Pedido A-77 anotado.') && s.msgs.some((m) => m.from === 'bot' && m.text === 'De vuelta: A-77') && s.waiting?.kind === 'fin');
  check('el Fin de la plantilla no se despide del cliente', !s.msgs.some((m) => m.text === 'ADIÓS DE LA PLANTILLA') && s.msgs.at(-1)?.text === 'Chao');
  check('cobertura: solo cuenta nodos del flujo principal', s.visited.has('s') && s.visited.has('despues') && !s.visited.has('p') && s.profundidad === 0);
}
{
  const s = new FlowSim(bien, { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  s.inactividad();
  check('inactividad dentro del subflujo: sale al temporizador del flujo principal', s.msgs.at(-1)?.text === 'Cerrado por inactividad' && s.waiting?.kind === 'fin' && s.profundidad === 0);
}
{
  const s = new FlowSim(bien, { memoria: nuevaMemoria() }).start();
  check('sin plantillas cargadas el simulador lo dice y termina', s.waiting?.kind === 'fin' && s.msgs.some((m) => m.text.includes('no existe o no está cargada')));
  const r = new FlowSim(principal(sub('s', B)), { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  check('simulador: la plantilla recursiva se detiene', r.waiting?.kind === 'fin' && r.msgs.some((m) => m.text.includes('Subflujo recursivo')));
  const p = new FlowSim(principal(sub('s', C[0])), { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  check('simulador: más de 3 anidados se detiene', p.waiting?.kind === 'fin' && p.msgs.some((m) => m.text.includes(`más de ${MAX_PROFUNDIDAD_SUBFLUJO} subflujos`)));
  const t = new FlowSim(principal(sub('s', C[1])), { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  const salidas = t.msgs.filter((m) => m.text.includes('Termina el subflujo')).length;
  check('simulador: 3 anidados llegan al fondo y vuelven nivel a nivel', t.msgs.some((m) => m.text === 'Hola desde el nivel 4') && salidas === 3 && t.msgs.at(-1)?.text === 'Chao' && t.waiting?.kind === 'fin');
}

// ---- casos de prueba con subflujo ----
{
  const s = new FlowSim(bien, { memoria: nuevaMemoria(), subflujos: catalogo }).start();
  s.answer('B-1');
  const caso = nuevoCaso('con subflujo', { servicio: 'ok', autorizado: false, vars: '' }, [{ t: 'texto', v: 'B-1' }], s.msgs);
  check('un caso grabado con subflujo se repite igual', ejecutarCaso(bien, caso, catalogo).ok);
  check('sin las plantillas el caso ya no responde igual', !ejecutarCaso(bien, caso).ok);
}

console.log(`\n${ok} ok, ${mal} fallas`);
process.exit(mal ? 1 : 0);
