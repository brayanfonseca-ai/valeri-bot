/**
 * Nodos vinculados a conexiones (módulo Conexiones), sin navegador ni red:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-conexiones.check.ts
 * Sale con código 1 si algo falla.
 */
import { ConexionDisponible, FlowDef, datosDeConexion, refrescarConexiones, validate } from './flow-model';

let fallos = 0;
const ok = (c: boolean, m: string) => { if (!c) { fallos++; console.error('FALLA:', m); } else console.log('ok   ', m); };

const meta: ConexionDisponible = {
  id: '11111111-1111-4111-8111-111111111111', ref: 'CON-0001', nombre: 'WA pruebas', tipo: 'META_WHATSAPP', descripcion: '',
  config: { nombreNumero: 'Pruebas', phoneNumberId: '123456789012345', wabaId: '987654321098765', version: 'v26.0' }, secretosConfigurados: { token: true },
};
const ac: ConexionDisponible = {
  id: '22222222-2222-4222-8222-222222222222', ref: 'CON-0002', nombre: 'Jefe IA', tipo: 'AGENTCORE', descripcion: '',
  config: { harnessArn: 'arn:aws:bedrock-agentcore:us-east-2:123456789012:harness/jefe', qualifier: '' }, secretosConfigurados: {},
};
const flujo = (): FlowDef => ({
  nodes: [
    { id: 'w', type: 'webhook', x: 0, y: 0, data: { entradaTipo: 'mensaje' } },
    { id: 'c', type: 'canal', x: 0, y: 0, data: { ...datosDeConexion(meta), phoneNumberId: '000' } },
    { id: 'a', type: 'agente_ia', x: 0, y: 0, data: { ...datosDeConexion(ac), harnessArn: 'arn:aws:bedrock-agentcore:us-east-2:123456789012:harness/viejo', saludo: 'Hola' } },
    { id: 'f', type: 'fin', x: 0, y: 0, data: { texto: 'Chao' } },
  ],
  connections: [{ id: '1', from: 'w', out: 'out', to: 'c' }, { id: '2', from: 'c', out: 'out', to: 'a' }, { id: '3', from: 'a', out: 'out', to: 'f' }],
  view: { x: 0, y: 0, zoom: 1 },
});

const r = refrescarConexiones(flujo(), [meta, ac]);
ok(r.noDisponibles.length === 0, 'con ambas conexiones disponibles no hay nodos sin conexión');
ok(r.def.nodes[1].data['phoneNumberId'] === '123456789012345', 'el Canal toma el Phone Number ID actual de la conexión');
ok(r.def.nodes[1].data['tokenVar'] === 'CONEXION:CON-0001', 'el token del Canal apunta a la conexión');
ok(r.def.nodes[2].data['harnessArn'] === ac.config['harnessArn'], 'el Agente IA toma el ARN actual de la conexión');
ok(r.def.nodes[2].data['saludo'] === 'Hola', 'los campos no vinculados se conservan');
ok(!validate(r.def, r.noDisponibles).some((i) => i.level === 'error'), 'tokenVar CONEXION:CON-0001 es válido y el flujo no tiene errores');

const r2 = refrescarConexiones(flujo(), [meta]);
ok(r2.noDisponibles.includes('a'), 'sin la conexión AgentCore el nodo queda como no disponible');
ok(validate(r2.def, r2.noDisponibles).some((i) => i.level === 'error' && i.nodeId === 'a' && i.text.includes('Conexión no disponible')), 'la validación muestra «Conexión no disponible»');

const r3 = refrescarConexiones(flujo(), [{ ...meta, id: ac.id }]);
ok(r3.noDisponibles.includes('a'), 'una conexión de otro tipo no se aplica al nodo');

if (fallos) { console.error(`\n${fallos} prueba(s) fallaron`); process.exit(1); }
console.log('\nTodas las pruebas de conexiones pasaron');
