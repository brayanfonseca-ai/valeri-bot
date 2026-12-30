/**
 * Reglas esenciales del editor "Desarrollo" para el servidor: se usan al PUBLICAR.
 * Espejo reducido de apps/frontend/.../flow-model.ts (un solo disparador, nodos conectados, campos obligatorios)
 * y extracción de las "capacidades" (habilidades) que declara el flujo.
 */
type Dato = Record<string, unknown>;
interface Nodo { id: string; type: string; data: Dato }
interface Conexion { from: string; to: string }

export interface Capacidad {
  codigo: string;
  nombre: string;
  descripcion: string;
  tipo: string;
  fuente: 'menu' | 'habilidad' | 'agente_ia' | 'servicio';
}

const CODIGO = /^[a-z0-9_]{2,60}$/;
const VAR_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
/** Token que vive cifrado en una conexión del módulo Conexiones (Canal vinculado): `CONEXION:CON-0001`. */
/** También `CONEXION:CON-0001:VERIFY` para el token de verificación del webhook (Entrada vinculada a Meta). */
const VAR_CONEXION = /^CONEXION:CON-\d{4,}(:VERIFY)?$/;

/** Campos obligatorios por tipo de nodo (el Canal y la Entrada dependen de su tipo). */
const REQUERIDOS: Record<string, [string, string][]> = {
  mensaje: [['texto', 'Texto']],
  menu: [['titulo', 'Título']],
  pregunta: [['texto', 'Pregunta'], ['variable', 'Variable']],
  condicion: [['campo', 'Variable a revisar'], ['operador', 'Operador']],
  habilidad: [['codigo', 'Código de la habilidad']],
  agente_ia: [['harnessArn', 'ARN del harness']],
  escalar: [['texto', 'Texto de espera']],
  fin: [['texto', 'Mensaje de cierre']],
  otp: [['texto', 'Mensaje'], ['vencimientoMin', 'Vence en (minutos)'], ['maxIntentos', 'Intentos fallidos']],
  servicio: [['servicio', 'Nombre del servicio'], ['variableSalida', 'Variable de salida']],
  documento: [['archivo', 'Nombre del archivo']],
  fecha: [['texto', 'Texto'], ['variable', 'Variable']],
  temporizador: [['minutos', 'Minutos de silencio']],
};
const REQUERIDOS_CANAL: Record<string, [string, string][]> = {
  whatsapp: [['nombreNumero', 'Nombre del número'], ['phoneNumberId', 'Phone Number ID'], ['wabaId', 'WABA ID'], ['tokenVar', 'Variable del token']],
  telegram: [['botNombre', 'Nombre del bot'], ['telegramTokenVar', 'Variable del token']],
  teams: [['appId', 'App ID'], ['teamsSecretVar', 'Variable del secreto']],
  web: [['ruta', 'Ruta'], ['claveVar', 'Variable de la clave']],
  agentcore: [],
};
const CAMPOS_VARIABLE = ['tokenVar', 'telegramTokenVar', 'teamsSecretVar', 'claveVar', 'verifyTokenVar', 'servicioVar', 'apiKeyVar'];

const ETIQUETA_VARIABLE: Record<string, string> = {
  tokenVar: 'Variable del token de acceso', telegramTokenVar: 'Variable del token de Telegram', teamsSecretVar: 'Variable del secreto de Teams',
  claveVar: 'Variable de la clave', verifyTokenVar: 'Token de verificación del webhook', servicioVar: 'Variable del servicio', apiKeyVar: 'Variable de la API key',
};
/** Mensaje claro: qué campo, qué tiene, qué se espera y cómo arreglarlo. */
function errorVariable(nodo: string, campo: string, valor: string): string {
  const etiqueta = ETIQUETA_VARIABLE[campo] ?? campo;
  return `${nodo}: el campo «${etiqueta}» tiene «${valor}», que no es válido. `
    + 'Escriba solo el NOMBRE de una variable del servidor (mayúsculas, números y _; por ejemplo META_VERIFY_TOKEN), '
    + 'nunca el valor del token. Si el bloque usa una conexión, vuelva a elegirla en el bloque y guarde.';
}

const txt = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();
const esCanal = (t: string) => t === 'meta' || t === 'meta_whatsapp' || t === 'canal';

/** Slug sin tildes, minúsculas y `_`: estable para el código de una habilidad. */
export function slugCodigo(s: string): string {
  const base = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return base.length >= 2 ? base : '';
}

function nodos(def: Dato): Nodo[] {
  return (Array.isArray(def['nodes']) ? def['nodes'] : []) as Nodo[];
}

/** Errores que impiden publicar (lista legible). Vacía = el flujo es válido. */
export function validarParaPublicar(def: Dato): string[] {
  const errs: string[] = [];
  const ns = nodos(def);
  const cons = (Array.isArray(def['connections']) ? def['connections'] : []) as Conexion[];
  const ids = new Set(ns.map((n) => n.id));
  const nom = (n: Nodo) => `«${txt(n.data?.['etiqueta']) || n.type}» (${n.id})`;

  const disparadores = ns.filter((n) => n.type === 'webhook');
  if (disparadores.length === 0) errs.push('Falta el nodo Entrada (disparador).');
  if (disparadores.length > 1) errs.push('Solo puede haber un nodo Entrada (disparador); hay ' + disparadores.length + '.');

  for (const n of ns) {
    const d = (n.data ?? {}) as Dato;
    let req = REQUERIDOS[n.type] ?? [];
    if (esCanal(n.type)) req = REQUERIDOS_CANAL[n.type === 'canal' ? txt(d['canalTipo']) || 'whatsapp' : 'whatsapp'] ?? [];
    if (n.type === 'webhook') req = txt(d['entradaTipo']) === 'mensaje' ? [] : [['path', 'Ruta o identificador']];
    for (const [k, label] of req) if (!txt(d[k])) errs.push(`${nom(n)}: falta «${label}».`);
    if (n.type === 'condicion' && !['vacio', 'no_vacio'].includes(txt(d['operador'])) && !txt(d['valor'])) errs.push(`${nom(n)}: falta el «Valor».`);
    for (const k of CAMPOS_VARIABLE) {
      const v = txt(d[k]);
      // Los tokens que vienen de una conexión (Canal o Entrada vinculados) son válidos tal cual.
      if (v && !VAR_NAME.test(v) && !((k === 'tokenVar' || k === 'verifyTokenVar') && VAR_CONEXION.test(v))) errs.push(errorVariable(nom(n), k, v));
    }
    if (n.type === 'menu') {
      const ops = Array.isArray(d['options']) ? (d['options'] as Dato[]) : [];
      if (!ops.length) errs.push(`${nom(n)}: agrega al menos una opción.`);
      for (const o of ops) {
        if (!txt(o['id']) || !txt(o['title'])) errs.push(`${nom(n)}: hay una opción sin id o sin título.`);
        const sc = txt(o['skillCode']);
        if (sc && !CODIGO.test(sc)) errs.push(`${nom(n)}: el código de habilidad «${sc}» no es válido (minúsculas, números y _).`);
      }
    }
    const codigo = n.type === 'habilidad' ? txt(d['codigo']) : txt(d['skillCode']);
    if (codigo && !CODIGO.test(codigo)) errs.push(`${nom(n)}: el código de habilidad «${codigo}» no es válido (minúsculas, números y _).`);
  }

  // Alcanzables desde el disparador (el Temporizador es un segundo punto de partida).
  if (disparadores.length === 1) {
    const seen = new Set<string>([disparadores[0].id, ...ns.filter((n) => n.type === 'temporizador').map((n) => n.id)]);
    const cola = [...seen];
    while (cola.length) {
      const id = cola.shift()!;
      for (const c of cons) if (c.from === id && ids.has(c.to) && !seen.has(c.to)) { seen.add(c.to); cola.push(c.to); }
    }
    for (const n of ns) if (n.type !== 'nota' && !seen.has(n.id)) errs.push(`${nom(n)}: no se alcanza desde la Entrada; conéctalo o elimínalo.`);
  }
  return errs;
}

/** Capacidades del flujo, sin repetir códigos (la primera aparición manda). */
export function extraerCapacidades(def: Dato): Capacidad[] {
  const res = new Map<string, Capacidad>();
  const add = (c: Capacidad) => { if (CODIGO.test(c.codigo) && !res.has(c.codigo)) res.set(c.codigo, c); };
  for (const n of nodos(def)) {
    const d = (n.data ?? {}) as Dato;
    if (n.type === 'menu') {
      const todas = txt(d['habilidades']) === 'si';
      for (const o of Array.isArray(d['options']) ? (d['options'] as Dato[]) : []) {
        const codigo = txt(o['skillCode']) || (todas ? slugCodigo(txt(o['title'])) : '');
        if (!codigo) continue;
        add({ codigo, nombre: txt(o['title']).slice(0, 80) || codigo, descripcion: txt(o['desc']), tipo: 'Consulta', fuente: 'menu' });
      }
    } else if (n.type === 'habilidad') {
      const codigo = txt(d['codigo']);
      add({ codigo, nombre: txt(d['etiqueta']) || codigo.replace(/_/g, ' '), descripcion: '', tipo: 'Consulta', fuente: 'habilidad' });
    } else if (n.type === 'agente_ia' || n.type === 'servicio') {
      const codigo = txt(d['skillCode']);
      if (codigo) add({ codigo, nombre: (txt(d['etiqueta']) || txt(d['servicio']) || codigo.replace(/_/g, ' ')).slice(0, 80), descripcion: txt(d['ruta']), tipo: n.type === 'agente_ia' ? 'Conversación' : 'Consulta', fuente: n.type });
    }
  }
  return [...res.values()];
}
