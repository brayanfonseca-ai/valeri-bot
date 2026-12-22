/**
 * Prueba del modo «Respuesta real del agente (AgentCore)» del simulador, sin navegador ni red:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-sim-agentcore.check.ts
 * Sale con código 1 si algo falla.
 */
import { FlowDef } from './flow-model';
import { FlowSim, esArnReal } from './flow-sim';

let fallos = 0;
const ok = (c: boolean, m: string) => { if (!c) { fallos++; console.error('FALLA:', m); } else console.log('ok   ', m); };

const flujo = (arn: string): FlowDef => ({
  nodes: [
    { id: 'e', type: 'webhook', x: 0, y: 0, data: { entradaTipo: 'mensaje' } },
    { id: 'a', type: 'agente_ia', x: 200, y: 0, data: { harnessArn: arn, qualifier: 'DEFAULT', saludo: 'Hola', salida: 'Chao', salidaAsesor: '' } },
    { id: 'f', type: 'fin', x: 400, y: 0, data: { texto: 'Fin' } },
  ],
  connections: [{ id: 'c1', from: 'e', out: 'out', to: 'a' }, { id: 'c2', from: 'a', out: 'out', to: 'f' }],
  view: { x: 0, y: 0, zoom: 1 },
});
const ARN = 'arn:aws:bedrock-agentcore:us-east-2:111122223333:harness/ejemplo-AbC';

ok(esArnReal(ARN), 'un ARN válido es real');
ok(!esArnReal('<PENDIENTE: ARN del harness>') && !esArnReal(''), 'el marcador y el vacío no son ARN reales');

const real = new FlowSim(flujo(ARN)); real.setAgenteReal(true); real.start();
ok(real.waiting?.kind === 'agente', 'llega al agente y espera');
real.answer('hola agente');
ok(real.pendienteAgente?.arn === ARN && real.pendienteAgente.texto === 'hola agente' && real.pendienteAgente.qualifier === 'DEFAULT', 'en modo real deja el mensaje pendiente con ARN y qualifier');
ok(!real.msgs.some((m) => m.text.includes('[simulado] aquí respondería')), 'en modo real no inventa respuesta simulada');
real.answer('otro mensaje');
ok(real.pendienteAgente?.texto === 'hola agente', 'mientras espera ignora otro mensaje');
real.agenteResponde('Soy el agente');
ok(real.pendienteAgente === null && real.msgs.at(-1)?.text === 'Soy el agente', 'muestra la respuesta del agente');
real.answer('hola'); real.agenteFalla('AccessDeniedException: sin permiso');
ok(real.msgs.at(-1)?.from === 'sys' && /AccessDenied/.test(real.msgs.at(-1)!.text), 'un error se muestra legible y se puede reintentar');
real.answer('menú');
ok(real.pendienteAgente === null && real.waiting?.kind === 'fin' && real.visited.has('f'), '«menú» sigue volviendo y sale por «Volver al menú»');

const sim = new FlowSim(flujo(ARN)).start(); sim.answer('hola');
ok(sim.pendienteAgente === null && sim.msgs.at(-1)!.text.includes('[simulado]'), 'con el interruptor apagado se simula como siempre');

const marcador = new FlowSim(flujo('<PENDIENTE: ARN del harness>')); marcador.setAgenteReal(true); marcador.start(); marcador.answer('hola');
ok(marcador.pendienteAgente === null && marcador.msgs.at(-1)!.text.includes('[simulado]'), 'con el marcador PENDIENTE no consulta AWS');

if (fallos) { console.error(`${fallos} fallo(s)`); process.exit(1); }
console.log('Todo en verde.');
