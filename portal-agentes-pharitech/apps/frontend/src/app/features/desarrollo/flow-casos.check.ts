/**
 * Prueba de los casos de prueba guardados, sin navegador:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-casos.check.ts
 * Graba recorridos reales sobre los flujos de Valeri y Paula, los repite (deben dar igual), cambia el flujo
 * a propósito (deben detectar la diferencia) y revisa las variables de empresa, usuario y rol de prueba.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FlowDef } from './flow-model';
import { CODIGO_OTP_SIMULADO } from './flow-sim';
import { OpcionesCaso, PasoCaso, aplicarPaso, ejecutarCaso, nuevoCaso, simuladorDe, varsDePrueba } from './flow-casos';

let ok = 0, mal = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log(`ok    ${n}`); } else { mal++; console.log(`FALLA ${n} ${d}`); } };
const dir = resolve(__dirname, '../../../../../../database/flujos');
const cargar = (f: string): FlowDef => JSON.parse(readFileSync(resolve(dir, f), 'utf8')).definicion;
const copia = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Recorrido determinista: en cada menú elige la opción `k`-ésima (rotando), responde lo que se pida. */
function grabar(def: FlowDef, o: OpcionesCaso, semilla: number) {
  const sim = simuladorDe(def, o);
  sim.start();
  const pasos: PasoCaso[] = [];
  for (let i = 0; i < 25 && sim.waiting && sim.waiting.kind !== 'fin'; i++) {
    const w = sim.waiting;
    const n = def.nodes.find((x) => x.id === w.nodeId)!;
    let p: PasoCaso;
    if (w.kind === 'menu') {
      const ops = sim.opcionesVisibles(n);
      if (!ops.length) break;
      p = { t: 'opcion', id: ops[(semilla + i) % ops.length].id };
    } else if (w.kind === 'otp') p = { t: 'texto', v: CODIGO_OTP_SIMULADO };
    else if (w.kind === 'fecha') p = { t: 'fecha' };
    else if (w.kind === 'asesor') p = { t: 'asesor_fin' };
    else p = { t: 'texto', v: w.kind === 'agente' ? 'menu' : '1020304050' };
    if (!aplicarPaso(sim, p)) break;
    pasos.push(p);
  }
  return { sim, pasos };
}

const base: OpcionesCaso = { servicio: 'ok', autorizado: false, vars: '' };
for (const f of ['valeri-flujo-completo.json', 'paula-flujo-completo.json']) {
  const def = cargar(f);
  for (const semilla of [0, 1, 2, 3]) {
    const opciones: OpcionesCaso = { ...base, autorizado: semilla % 2 === 1, servicio: semilla === 3 ? 'sin_datos' : 'ok' };
    const { sim, pasos } = grabar(def, opciones, semilla);
    const caso = nuevoCaso(`${f} #${semilla}`, opciones, pasos, sim.msgs);
    const r = ejecutarCaso(def, caso);
    check(`${f} semilla ${semilla}: repetir da lo mismo (${pasos.length} pasos, ${caso.esperado.length} mensajes)`, r.ok, JSON.stringify(r.diferencia ?? r.pasoFallido));

    // Cambiar el texto de un mensaje del bot que salió en la conversación => el caso lo detecta.
    const nodoTexto = def.nodes.find((n) => n.type === 'mensaje' && sim.visited.has(n.id) && typeof n.data['texto'] === 'string' && !String(n.data['texto']).includes('{{'));
    if (nodoTexto) {
      const d2 = copia(def);
      d2.nodes.find((n) => n.id === nodoTexto.id)!.data['texto'] = 'Texto cambiado a propósito';
      const r2 = ejecutarCaso(d2, caso);
      check(`${f} semilla ${semilla}: detecta un mensaje cambiado`, !r2.ok && !!r2.diferencia, JSON.stringify(r2));
    }
    // Quitar una opción de menú que el caso usa => paso fallido.
    const usada = pasos.find((p) => p.t === 'opcion') as { t: 'opcion'; id: string } | undefined;
    if (usada) {
      const d3 = copia(def);
      for (const n of d3.nodes) if (n.data.options) n.data.options = n.data.options.filter((op) => op.id !== usada.id);
      const r3 = ejecutarCaso(d3, caso);
      check(`${f} semilla ${semilla}: detecta una opción borrada`, !r3.ok, JSON.stringify(r3.pasoFallido));
    }
  }
}

// Contexto de prueba: empresa, usuario y rol llegan como variables.
const v = varsDePrueba('con_asesor=si, a=b=c', { empresa: 'TVIGIA', empresaNombre: 'Transportes Vigía', usuario: 'Ana Pérez', rol: 'conductor' });
check('variables manuales', v['con_asesor'] === 'si' && v['a'] === 'b=c');
check('empresa de prueba', v['empresa'] === 'TVIGIA' && v['empresa_nombre'] === 'Transportes Vigía');
check('usuario de prueba también es el nombre', v['usuario'] === 'Ana Pérez' && v['nombre'] === 'Ana Pérez');
check('rol de prueba', v['rol'] === 'conductor');
const sinCtx = varsDePrueba('', undefined);
check('sin contexto no inventa variables', Object.keys(sinCtx).length === 0);

// Un flujo que saluda con {{nombre}} usa el usuario de prueba.
const saludo: FlowDef = {
  view: { x: 0, y: 0, zoom: 1 },
  nodes: [
    { id: 'w', type: 'webhook', x: 0, y: 0, data: { entradaTipo: 'webhook', path: '/webhook/x', verifyTokenVar: 'V', evento: 'm' } },
    { id: 'm', type: 'mensaje', x: 200, y: 0, data: { texto: 'Hola {{nombre}} de {{empresa_nombre}}' } },
  ],
  connections: [{ id: 'c1', from: 'w', out: 'out', to: 'm' }],
};
const s = simuladorDe(saludo, { ...base, contexto: { usuario: 'Ana', empresa: 'TVIGIA', empresaNombre: 'Transportes Vigía' } });
s.start();
check('el mensaje usa el usuario y la empresa de prueba', s.msgs.some((m) => m.from === 'bot' && m.text === 'Hola Ana de Transportes Vigía'), JSON.stringify(s.msgs));

console.log(`\n${ok} ok, ${mal} fallas`);
process.exit(mal ? 1 : 0);
