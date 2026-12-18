/**
 * Guarda el flujo completo de Paula en la base LOCAL, por la API (PUT /admin/desarrollo/flujos/:agentId).
 * Solo para el entorno local de pruebas: no toca producción ni el bot.
 *
 *   npx tsx database/prisma/build-flujo-paula.ts   # (opcional) regenera el JSON
 *   npx tsx database/prisma/seed-flujo-paula.ts    # inicia sesión por HTTP y guarda el flujo
 *
 * Credenciales (nunca se imprimen), por orden:
 *   1. variables de entorno JAN_SEED_EMAIL y JAN_SEED_PASSWORD;
 *   2. el script local %LOCALAPPDATA%\kportal\crear-superadmin-local.ps1 (variables $email y $pass).
 * Opcional: JAN_API (por defecto http://127.0.0.1:3000/api/v1) y JAN_FLUJO (ruta de otro JSON).
 * Se puede repetir las veces que se quiera: cada ejecución sube la versión del flujo en 1.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const API = (process.env['JAN_API'] ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const ARCHIVO = process.env['JAN_FLUJO'] ?? join(__dirname, '..', 'flujos', 'paula-flujo-completo.json');
const AGENTE = 'paula';

function credenciales(): { email: string; password: string } {
  const e = process.env['JAN_SEED_EMAIL'], p = process.env['JAN_SEED_PASSWORD'];
  if (e && p) return { email: e, password: p };
  const ps1 = join(process.env['LOCALAPPDATA'] ?? '', 'kportal', 'crear-superadmin-local.ps1');
  if (existsSync(ps1)) {
    const txt = readFileSync(ps1, 'utf8');
    const val = (name: string) => new RegExp(`\\$${name}\\s*=\\s*(?:'([^']*)'|"([^"]*)")`).exec(txt);
    const em = val('email'), pw = val('pass');
    if (em && pw) return { email: em[1] ?? em[2], password: pw[1] ?? pw[2] };
  }
  throw new Error('Faltan credenciales: define JAN_SEED_EMAIL y JAN_SEED_PASSWORD (o deja el script local de superadmin).');
}

async function http<T>(method: string, ruta: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(`${API}${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const txt = await r.text();
  let json: unknown;
  try { json = txt ? JSON.parse(txt) : undefined; } catch { json = undefined; }
  if (!r.ok) {
    const msg = (json as { message?: string | string[] } | undefined)?.message;
    throw new Error(`${method} ${ruta} → HTTP ${r.status}${msg ? ': ' + (Array.isArray(msg) ? msg.join('; ') : msg) : ''}`);
  }
  return json as T;
}

async function main() {
  const flujo = JSON.parse(readFileSync(ARCHIVO, 'utf8')) as { nombre: string; estado: string; definicion: { nodes: unknown[]; connections: unknown[] } };
  console.log(`Flujo: «${flujo.nombre}» (${flujo.definicion.nodes.length} nodos, ${flujo.definicion.connections.length} conexiones) → ${API}`);

  const login = await http<{ data: { token: string; user: { ref: string } } }>('POST', '/auth/login', credenciales());
  const auth = { Authorization: `Bearer ${login.data.token}`, 'X-Actor-Ref': login.data.user.ref };
  console.log(`Sesión iniciada como ${login.data.user.ref}.`);

  const ag = await http<{ data: Array<{ id: string; ref: string; code: string; name: string }> }>('GET', '/admin/agents', undefined, auth);
  const paula = ag.data.find((a) => a.code === AGENTE);
  if (!paula) throw new Error(`No hay un agente con código «${AGENTE}» en la base local (agentes: ${ag.data.map((a) => a.code).join(', ') || 'ninguno'}).`);
  console.log(`Agente: ${paula.name} (${paula.ref}) id ${paula.id}`);

  const r = await http<{ data: { version: number; estado: string; nombre: string } }>('PUT', `/admin/desarrollo/flujos/${paula.id}`, {
    nombre: flujo.nombre, estado: flujo.estado, definicion: flujo.definicion,
  }, auth);
  console.log(`Guardado: «${r.data.nombre}» versión ${r.data.version}, estado ${r.data.estado}.`);

  // Comprobación: se vuelve a leer y se compara el número de nodos.
  const g = await http<{ data: { flow: { definicion: { nodes: unknown[] }; estado: string } | null } }>('GET', `/admin/desarrollo/flujos/${paula.id}`, undefined, auth);
  const n = g.data.flow?.definicion.nodes.length ?? 0;
  if (n !== flujo.definicion.nodes.length) throw new Error(`La lectura devolvió ${n} nodos y se guardaron ${flujo.definicion.nodes.length}.`);
  console.log(`Verificado: la base devuelve ${n} nodos. Abrir: http://localhost:8090/desarrollo → tarjeta de Paula (editor: http://localhost:8090/desarrollo/${paula.id}).`);
}

main().catch((e) => { console.error('ERROR:', e instanceof Error ? e.message : e); process.exit(1); });
