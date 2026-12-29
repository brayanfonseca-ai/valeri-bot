/**
 * Comprobación del bloqueo de secretos (Fase 5.2).
 *   npx tsx scripts/secretos.check.ts
 * Los flujos reales (Valeri, Paula, flujo inicial) NO deben dar falsos positivos;
 * cada forma de credencial conocida SÍ debe bloquearse. Los valores de prueba son falsos.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buscarSecreto, mensajeSecreto } from '../apps/backend/src/modules/desarrollo/flow-core/secretos';
import { flujoInicial } from '../apps/backend/src/modules/desarrollo/flujo-inicial';

let ok = 0, mal = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log(`ok    ${n}`); } else { mal++; console.log(`FALLA ${n} ${d}`); } };

const root = resolve(__dirname, '..');
for (const f of ['valeri-flujo-completo.json', 'paula-flujo-completo.json']) {
  const j = JSON.parse(readFileSync(resolve(root, 'database/flujos', f), 'utf8')) as Record<string, unknown>;
  const def = ((j['definicion'] as Record<string, unknown>) ?? j);
  const h = buscarSecreto(def['nodes']);
  check(`${f}: sin falsos positivos`, h === null, JSON.stringify(h));
}
const ini = flujoInicial('AGT-0099') as unknown as Record<string, unknown>;
check('flujo inicial: sin falsos positivos', buscarSecreto(ini['nodes'] ?? ini) === null, JSON.stringify(buscarSecreto(ini['nodes'] ?? ini)));

const nodo = (data: Record<string, unknown>) => [{ id: 'n1', type: 'agente', data: { etiqueta: 'Mi nodo', ...data } }];
const r = (s: number) => 'Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7dEf0hIj3kLm6n'.repeat(3).slice(0, s);
const casos: [string, Record<string, unknown>][] = [
  ['token de Meta dentro de un texto', { prompt: `usa este EAA${r(60)} para enviar` }],
  ['JWT', { nota: `eyJ${r(20)}.${r(30)}.${r(20)}` }],
  ['clave AWS', { nota: 'AKIA' + 'ABCDEFGHIJKLMNOP' }],
  ['llave privada PEM', { nota: '-----BEGIN RSA PRIVATE KEY-----\nMIIE' }],
  ['GitHub ghp_', { nota: 'ghp_' + r(36) }],
  ['Slack', { nota: 'xoxb-' + '1234567890-' + r(20) }],
  ['OpenAI sk-', { nota: 'sk-proj-' + r(40) }],
  ['Stripe', { nota: 'sk_live_' + r(24) }],
  ['Google AIza', { nota: 'AIza' + r(35) }],
  ['Telegram', { nota: '123456789:AA' + r(33) }],
  ['Bearer', { cabecera: 'Authorization: Bearer ' + r(30) }],
  ['URL con contraseña', { url: 'postgres://admin:SuperClave1@db:5432/x' }],
  ['campo password', { password: 'x' }],
  ['campo client_secret', { client_secret: 'x' }],
  ['campo api-key', { 'api-key': 'x' }],
  ['campo contraseña', { contraseña: 'x' }],
  ['secreto anidado', { cfg: { headers: [{ Authorization: 'x' }] } }],
];
for (const [n, data] of casos) {
  const h = buscarSecreto(nodo(data));
  check(`bloquea: ${n}`, h !== null);
  if (h) {
    const msg = mensajeSecreto(h, nodo(data));
    const valores: string[] = [];
    const juntar = (v: unknown): void => { if (typeof v === 'string') valores.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(juntar); };
    juntar(data);
    check(`mensaje nombra el nodo y no repite el valor: ${n}`, msg.includes('Mi nodo') && valores.every((v) => v.length < 2 || !msg.includes(v)), msg);
  }
}
const limpios: [string, Record<string, unknown>][] = [
  ['nombre de variable', { tokenVar: 'META_TOKEN_JEFE_IA', apiKeyVar: 'ETL_TOKEN' }],
  ['conexión vinculada', { tokenVar: 'CONEXION:CON-0001', verifyTokenVar: 'CONEXION:CON-0001:VERIFY' }],
  ['campo token vacío', { token: '' }],
  ['URL sin credenciales', { url: 'https://graph.facebook.com/v26.0/123/messages' }],
  ['phone number id', { phoneNumberId: '1359363753916152', wabaId: '987654321098765' }],
  ['texto con la palabra token', { prompt: 'Nunca pidas el token ni la contraseña al usuario.' }],
];
for (const [n, data] of limpios) check(`permite: ${n}`, buscarSecreto(nodo(data)) === null, JSON.stringify(buscarSecreto(nodo(data))));

console.log(`\n${ok} ok, ${mal} fallas`);
process.exit(mal ? 1 : 0);
