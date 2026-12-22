/**
 * Siembra las plantillas de flujo del SISTEMA (estudio «Desarrollo») por la API:
 * PUT /admin/desarrollo/plantillas/sistema (crea o actualiza por nombre: se puede repetir sin duplicar).
 *
 *   npx tsx database/prisma/seed-plantillas-flujo.ts
 *
 * Credenciales (nunca se imprimen), por orden:
 *   1. variables de entorno JAN_SEED_EMAIL y JAN_SEED_PASSWORD;
 *   2. el script local %LOCALAPPDATA%\kportal\crear-superadmin-local.ps1 (variables $email y $pass).
 * Opcional: JAN_API (por defecto http://127.0.0.1:3000/api/v1).
 * Plantilla AgentCore: PLANTILLA_AGENTCORE_ARN (ARN del harness; si falta queda «<PENDIENTE: ARN del harness>») y
 * PLANTILLA_AGENTCORE_QUALIFIER (vacío = DEFAULT). El ARN no se escribe en el repositorio.
 * Las plantillas de Valeri y Paula salen de database/flujos/*.json (regenerarlos antes con build-flujo-*.ts).
 * Ningún flujo lleva secretos: solo NOMBRES de variable y marcadores «PENDIENTE».
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const API = (process.env['JAN_API'] ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const FLUJOS = join(__dirname, '..', 'flujos');

type Dato = Record<string, unknown>;
interface Nodo { id: string; type: string; x: number; y: number; data: Dato }
interface Conn { id: string; from: string; out: string; to: string }
interface Def { nodes: Nodo[]; connections: Conn[]; view: { x: number; y: number; zoom: number } }
interface Plantilla { nombre: string; descripcion: string; categoria: string; canalTipo: string; definicion: Def }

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
  const r = await fetch(`${API}${ruta}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text();
  let json: unknown;
  try { json = txt ? JSON.parse(txt) : undefined; } catch { json = undefined; }
  if (!r.ok) {
    const msg = (json as { message?: string | string[] } | undefined)?.message;
    throw new Error(`${method} ${ruta} → HTTP ${r.status}${msg ? ': ' + (Array.isArray(msg) ? msg.join('; ') : msg) : ''}`);
  }
  return json as T;
}

// ---------- utilidades para armar flujos pequeños ----------
const nodo = (id: string, type: string, x: number, y: number, data: Dato): Nodo => ({ id, type, x, y, data });
const link = (from: string, out: string, to: string): Conn => ({ id: `c_${from}_${out.replace(':', '_')}`, from, out, to });
const def = (nodes: Nodo[], connections: Conn[]): Def => ({ nodes, connections, view: { x: 30, y: 20, zoom: 0.8 } });
const opt = (id: string, title: string, skillCode: string, desc?: string) => ({ id, title, ...(desc ? { desc } : {}), skillCode });
const entradaWebhook = (path: string, verify: string) => nodo('entrada', 'webhook', 40, 200, { entradaTipo: 'webhook', path, verifyTokenVar: verify, evento: 'Mensaje entrante' });
const entradaMensaje = () => nodo('entrada', 'webhook', 40, 200, { entradaTipo: 'mensaje', evento: 'Mensaje de canal' });
const canalWhatsapp = () => nodo('canal', 'canal', 320, 200, { canalTipo: 'whatsapp', nombreNumero: 'Número de pruebas', phoneNumberId: '<PENDIENTE: Phone Number ID>', wabaId: '<PENDIENTE: WABA ID>', tokenVar: 'META_TOKEN_AGENTE' });

/**
 * Ayuda didáctica: agrega, debajo de cada nodo indicado, una Nota con título y explicación (solo anotación visual).
 * Cada ayuda es [id del nodo, título, texto].
 */
function conAyudas(d: Def, ayudas: [string, string, string][], color = 'azul'): Def {
  const notas = ayudas.map(([id, titulo, texto]) => {
    const n = d.nodes.find((x) => x.id === id);
    if (!n) throw new Error(`conAyudas: el nodo «${id}» no existe`);
    return nodo(`ayuda_${id}`, 'nota', n.x, 450, { titulo, texto, color, ancho: '232', alto: '190' });
  });
  return { ...d, nodes: [...d.nodes, ...notas] };
}

/** ARN del harness: NUNCA se escribe en el repositorio; viene de PLANTILLA_AGENTCORE_ARN (el ARN es público). */
const MARCADOR_ARN = '<PENDIENTE: ARN del harness>';
const arnAgentcore = () => (process.env['PLANTILLA_AGENTCORE_ARN'] ?? '').trim() || MARCADOR_ARN;
/** Vacío = endpoint DEFAULT. */
const qualifierAgentcore = () => (process.env['PLANTILLA_AGENTCORE_QUALIFIER'] ?? '').trim();

/** El tipo antiguo `meta` pasa a `canal` tipo WhatsApp (igual que hace el editor al cargar). */
function normalizar(d: Def): Def {
  return { ...d, nodes: d.nodes.map((n) => (n.type === 'meta' ? { ...n, type: 'canal', data: { ...n.data, canalTipo: 'whatsapp' } } : n)) };
}
function desdeArchivo(archivo: string): Def {
  const j = JSON.parse(readFileSync(join(FLUJOS, archivo), 'utf8')) as { definicion: Def };
  return normalizar(j.definicion);
}

function plantillas(): Plantilla[] {
  const menuAsesor = def(
    [
      entradaWebhook('/webhook/agente', 'META_VERIFY_AGENTE'),
      canalWhatsapp(),
      nodo('bienvenida', 'mensaje', 600, 200, { texto: 'Hola {{nombre}} 👋. ¿En qué te puedo ayudar?' }),
      nodo('menu', 'menu', 880, 180, {
        titulo: 'Elige una opción:', boton: 'Ver opciones', habilidades: 'si',
        options: [opt('info', 'Información', 'informacion', 'Horarios y datos generales'), opt('asesor', 'Hablar con un asesor', 'escalar_asesor', 'Te atiende una persona')],
      }),
      nodo('info', 'mensaje', 1180, 80, { texto: 'Atendemos de lunes a viernes de 8:00 a. m. a 6:00 p. m.' }),
      nodo('asesor', 'escalar', 1180, 300, { texto: 'Te comunico con un asesor, en un momento te atiende.', horario: 'Lunes a viernes, 8:00 a. m. a 6:00 p. m.' }),
      nodo('fin', 'fin', 1480, 200, { texto: '¡Gracias por escribirnos! 👋' }),
    ],
    [link('entrada', 'out', 'canal'), link('canal', 'out', 'bienvenida'), link('bienvenida', 'out', 'menu'), link('menu', 'opt:info', 'info'), link('menu', 'opt:asesor', 'asesor'), link('info', 'out', 'fin'), link('asesor', 'out', 'fin')],
  );

  const agenteWeb = def(
    [
      entradaWebhook('/api/v1/chat/agente', 'WEB_VERIFY_AGENTE'),
      nodo('canal', 'canal', 320, 200, { canalTipo: 'web', ruta: '/api/v1/chat/agente', claveVar: 'API_KEY_AGENTE' }),
      nodo('agente', 'agente_ia', 600, 200, { harnessArn: '<PENDIENTE: ARN del harness de AgentCore>', qualifier: 'DEFAULT', saludo: 'Escríbeme con tus palabras. Para terminar escribe menú.', salida: 'Listo, terminamos la conversación.', salidaAsesor: '', skillCode: 'agente_ia' }),
      nodo('fin', 'fin', 880, 200, { texto: '¡Gracias por escribirnos!' }),
    ],
    [link('entrada', 'out', 'canal'), link('canal', 'out', 'agente'), link('agente', 'out', 'fin')],
  );

  const telegram = def(
    [
      entradaMensaje(),
      nodo('canal', 'canal', 320, 200, { canalTipo: 'telegram', botNombre: 'mi_agente_bot', telegramTokenVar: 'TELEGRAM_TOKEN_AGENTE' }),
      nodo('bienvenida', 'mensaje', 600, 200, { texto: 'Hola 👋 Soy tu asistente. ¿Qué necesitas?' }),
      nodo('menu', 'menu', 880, 180, {
        titulo: 'Elige una opción:', boton: '', habilidades: 'si',
        options: [opt('horarios', 'Horarios', 'consultar_horarios'), opt('contacto', 'Contacto', 'consultar_contacto')],
      }),
      nodo('horarios', 'mensaje', 1180, 80, { texto: 'Atendemos de lunes a viernes, de 8:00 a 18:00.' }),
      nodo('contacto', 'mensaje', 1180, 300, { texto: 'Escríbenos a contacto@ejemplo.com' }),
      nodo('fin', 'fin', 1480, 200, { texto: '¡Hasta pronto!' }),
    ],
    [link('entrada', 'out', 'canal'), link('canal', 'out', 'bienvenida'), link('bienvenida', 'out', 'menu'), link('menu', 'opt:horarios', 'horarios'), link('menu', 'opt:contacto', 'contacto'), link('horarios', 'out', 'fin'), link('contacto', 'out', 'fin')],
  );

  const teams = def(
    [
      entradaMensaje(),
      nodo('canal', 'canal', 320, 200, { canalTipo: 'teams', appId: '<PENDIENTE: App ID de Azure>', teamsSecretVar: 'TEAMS_SECRET_AGENTE' }),
      nodo('agente', 'agente_ia', 600, 200, { harnessArn: '<PENDIENTE: ARN del harness de AgentCore>', qualifier: 'DEFAULT', saludo: 'Hola, soy tu asistente en Teams. Pregúntame lo que necesites.', salida: 'Hasta luego.', salidaAsesor: '', skillCode: 'asistente_teams' }),
      nodo('fin', 'fin', 880, 200, { texto: 'Conversación finalizada.' }),
    ],
    [link('entrada', 'out', 'canal'), link('canal', 'out', 'agente'), link('agente', 'out', 'fin')],
  );

  const agentcore = def(
    [
      entradaMensaje(),
      nodo('canal', 'canal', 320, 200, { canalTipo: 'agentcore' }),
      nodo('bienvenida', 'mensaje', 600, 200, { texto: 'Hola 👋 Soy un asistente de inteligencia artificial. Cuéntame con tus palabras qué necesitas y te ayudo.' }),
      nodo('agente', 'agente_ia', 880, 200, {
        harnessArn: arnAgentcore(), qualifier: qualifierAgentcore(),
        saludo: 'Ya puedes escribirme. Para terminar la conversación escribe menú.',
        salida: 'Listo, terminamos la conversación. ¡Hasta pronto! 👋', salidaAsesor: '', skillCode: 'agente_agentcore',
      }),
      nodo('fin', 'fin', 1180, 200, { texto: '¡Gracias por conversar con nosotros! Si necesitas algo más, escríbenos de nuevo.' }),
    ],
    [link('entrada', 'out', 'canal'), link('canal', 'out', 'bienvenida'), link('bienvenida', 'out', 'agente'), link('agente', 'out', 'fin')],
  );

  const ayudaMenu = conAyudas(menuAsesor, [
    ['entrada', 'Entrada', 'Aquí empieza todo. Un webhook es la dirección que Meta llama cuando alguien escribe a tu número de WhatsApp. El token de verificación es solo el NOMBRE de una variable del servidor.'],
    ['canal', 'Canal WhatsApp', 'Indica por qué número conversa el agente. Reemplaza los datos «PENDIENTE» por los de Meta Business. El token se guarda como variable de entorno, nunca aquí.'],
    ['bienvenida', 'Bienvenida', 'Primer mensaje que ve la persona. {{nombre}} se reemplaza por su nombre.'],
    ['menu', 'Menú', 'Muestra opciones; cada una tiene su salida. Hasta 3 opciones se ven como botones, más de 3 como lista. Al Publicar, cada opción crea su habilidad.'],
    ['asesor', 'Asesor humano', 'Pasa la conversación a una persona. El bot guarda silencio hasta que el asesor termina.'],
    ['fin', 'Fin', 'Cierra la conversación con una despedida.'],
  ]);
  const ayudaWeb = conAyudas(agenteWeb, [
    ['entrada', 'Entrada', 'Llega una petición HTTP a la ruta indicada. El token es solo el nombre de una variable del servidor.'],
    ['canal', 'Canal Web / API', 'La página o el sistema cliente llama a esta ruta con su clave (nombre de variable, nunca el valor).'],
    ['agente', 'Agente IA', 'La persona conversa directo con el agente de AgentCore. Pega el ARN del harness. Para terminar escribe «menú».'],
    ['fin', 'Fin', 'Despedida cuando el cliente sale del agente.'],
  ]);
  const ayudaTelegram = conAyudas(telegram, [
    ['entrada', 'Entrada', 'Arranca cuando la persona escribe al bot en Telegram.'],
    ['canal', 'Canal Telegram', 'Crea el bot con @BotFather y escribe su nombre. El token del bot va como NOMBRE de variable de entorno.'],
    ['bienvenida', 'Bienvenida', 'Saludo inicial del bot.'],
    ['menu', 'Menú', 'Dos consultas de ejemplo. Cambia los títulos y textos por los de tu agente.'],
    ['fin', 'Fin', 'Cierre de la conversación.'],
  ]);
  const ayudaTeams = conAyudas(teams, [
    ['entrada', 'Entrada', 'Arranca cuando alguien escribe al bot en Microsoft Teams.'],
    ['canal', 'Canal Teams', 'App ID de la aplicación registrada en Azure (Bot Framework). El secreto va como NOMBRE de variable.'],
    ['agente', 'Agente IA', 'Pasa la conversación a un agente de AgentCore. Pega el ARN del harness; escribir «menú» sale del agente.'],
    ['fin', 'Fin', 'Cierre de la conversación.'],
  ]);
  const ayudaAgentcore = conAyudas(agentcore, [
    ['entrada', 'Entrada: mensaje de canal', 'Aquí empieza todo: arranca cuando la persona escribe. No necesita webhook.'],
    ['canal', 'Canal: solo agente', 'Sin canal de mensajería: es solo el agente de AgentCore. Si lo quieres por internet, cambia el tipo a «Web / API REST».'],
    ['bienvenida', 'Mensaje de bienvenida', 'Lo primero que lee la persona. Cámbialo por el tono de tu agente.'],
    ['agente', 'Agente IA (AgentCore)', 'Cada mensaje va al harness de Amazon Bedrock AgentCore. El ARN identifica al agente; el endpoint vacío usa DEFAULT. En «Probar flujo» activa «Respuesta real del agente».'],
    ['fin', 'Fin', 'Se llega aquí por «Volver al menú», cuando la persona escribe «menú».'],
  ], 'violeta');

  return [
    { nombre: 'Atención por WhatsApp con autenticación y menú (Valeri)', descripcion: 'Flujo completo de Valeri: política, verificación por código, menú de nómina y vacaciones, agente de IA y asesor.', categoria: 'WhatsApp', canalTipo: 'whatsapp', definicion: desdeArchivo('valeri-flujo-completo.json') },
    { nombre: 'Verificación de número y menú (Paula)', descripcion: 'Flujo completo de Paula: verificación del número, política de datos, extracto, certificados, PQR y agente de IA.', categoria: 'WhatsApp', canalTipo: 'whatsapp', definicion: desdeArchivo('paula-flujo-completo.json') },
    { nombre: 'Menú con asesor humano', descripcion: 'Bienvenida, menú de dos opciones (información y asesor) y despedida. Punto de partida para cualquier bot de WhatsApp.', categoria: 'Básicas', canalTipo: 'whatsapp', definicion: ayudaMenu },
    { nombre: 'Agente de IA directo (AgentCore) por Web/API', descripcion: 'Entrada → Canal Web/API → Agente de IA → Fin. Sin menú: la persona conversa directo con el agente.', categoria: 'Agentes de IA', canalTipo: 'web', definicion: ayudaWeb },
    { nombre: 'Bot de Telegram con menú simple', descripcion: 'Bot de Telegram con bienvenida y un menú de dos consultas (horarios y contacto).', categoria: 'Básicas', canalTipo: 'telegram', definicion: ayudaTelegram },
    { nombre: 'Asistente en Teams con agente de IA', descripcion: 'Entrada por mensaje de Microsoft Teams que pasa directo a un agente de IA de AgentCore.', categoria: 'Agentes de IA', canalTipo: 'teams', definicion: ayudaTeams },
    { nombre: 'Agente de IA en Amazon Bedrock AgentCore', descripcion: 'Entrada → Canal «Solo agente (AgentCore)» → Mensaje de bienvenida → Agente IA (AgentCore) → Fin. La persona conversa directo con un harness de AgentCore; con «menú» vuelve y termina. Cada bloque trae su ayuda.', categoria: 'Agentes de IA', canalTipo: 'agentcore', definicion: ayudaAgentcore },
  ];
}

async function main() {
  const login = await http<{ data: { token: string; user: { ref: string } } }>('POST', '/auth/login', credenciales());
  const auth = { Authorization: `Bearer ${login.data.token}`, 'X-Actor-Ref': login.data.user.ref };
  console.log(`Sesión iniciada como ${login.data.user.ref} → ${API}`);
  for (const p of plantillas()) {
    const r = await http<{ data: { id: string; nodos: number; creada: boolean } }>('PUT', '/admin/desarrollo/plantillas/sistema', p, auth);
    console.log(`${r.data.creada ? 'Creada     ' : 'Actualizada'} «${p.nombre}» · ${p.canalTipo} · ${r.data.nodos} nodos`);
  }
  const lista = await http<{ data: Array<{ nombre: string; sistema: boolean }> }>('GET', '/admin/desarrollo/plantillas', undefined, auth);
  console.log(`ARN de la plantilla AgentCore: ${arnAgentcore() === MARCADOR_ARN ? 'PENDIENTE (define PLANTILLA_AGENTCORE_ARN)' : 'tomado de PLANTILLA_AGENTCORE_ARN'}`);
  console.log(`Verificado: ${lista.data.filter((t) => t.sistema).length} plantillas del sistema en la base.`);
}

main().catch((e) => { console.error('ERROR:', e instanceof Error ? e.message : e); process.exit(1); });
