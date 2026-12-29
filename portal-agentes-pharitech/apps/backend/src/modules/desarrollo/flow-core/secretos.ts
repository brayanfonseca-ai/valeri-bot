/**
 * Bloqueo de secretos en flujos y plantillas (Fase 5.2). El flujo solo guarda NOMBRES de variables;
 * cualquier valor con forma de credencial o campo con nombre de secreto se rechaza en el servidor.
 * Archivo sin dependencias de Nest para poder probarlo con tsx.
 */

/** Nombres de campo que indican un secreto (coincidencia exacta, sin distinguir mayúsculas ni - / _). */
const CLAVES = new Set([
  'token', 'secret', 'secreto', 'password', 'passwd', 'pwd', 'pass', 'clave', 'contrasena', 'contraseña',
  'apikey', 'accesstoken', 'refreshtoken', 'idtoken', 'bearertoken', 'authtoken', 'sessiontoken',
  'clientsecret', 'appsecret', 'authorization', 'cookie', 'privatekey', 'secretkey', 'secretaccesskey',
  'awssecretaccesskey', 'credential', 'credentials', 'credencial', 'credenciales', 'xapikey', 'connectionstring',
]);

/** Valores con forma de credencial real. Se buscan DENTRO del texto, no solo como valor completo. */
const PATRONES: Array<[RegExp, string]> = [
  [/\bEAA[A-Za-z0-9]{40,}/, 'token de Meta'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/, 'token JWT'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/, 'clave de acceso de AWS'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'llave privada'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/, 'token de GitHub'],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/, 'token de GitHub'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'token de Slack'],
  [/\bsk-(proj-|ant-)?[A-Za-z0-9_-]{20,}/, 'clave de API (OpenAI/Anthropic)'],
  [/\bsk_(live|test)_[A-Za-z0-9]{16,}/, 'clave de Stripe'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'clave de Google'],
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/, 'token de bot de Telegram'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i, 'cabecera Authorization con token'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]{3,}@/i, 'usuario y contraseña dentro de una URL'],
];

export interface HallazgoSecreto { ruta: string; motivo: string; }

const normalizar = (k: string) => k.toLowerCase().replace(/[-_\s.]/g, '');

/** Primer secreto encontrado (ruta tipo `nodes[2].data.token`), o null. */
export function buscarSecreto(valor: unknown, ruta = '', profundidad = 0): HallazgoSecreto | null {
  if (profundidad > 12) return null;
  if (typeof valor === 'string') {
    for (const [re, motivo] of PATRONES) if (re.test(valor)) return { ruta, motivo };
    return null;
  }
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i++) {
      const h = buscarSecreto(valor[i], `${ruta}[${i}]`, profundidad + 1);
      if (h) return h;
    }
    return null;
  }
  if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      const r = ruta ? `${ruta}.${k}` : k;
      // Un campo con nombre de secreto solo se rechaza si trae un valor (vacío no expone nada).
      if (CLAVES.has(normalizar(k)) && v !== '' && v !== null && v !== undefined) return { ruta: r, motivo: `campo «${k}»` };
      const h = buscarSecreto(v, r, profundidad + 1);
      if (h) return h;
    }
  }
  return null;
}

/** Mensaje para el usuario: dice dónde está y qué hacer, sin repetir el valor. */
export function mensajeSecreto(h: HallazgoSecreto, nodos?: unknown[]): string {
  let donde = h.ruta.startsWith('casos') ? 'un caso de prueba guardado' : h.ruta;
  const m = /^\[(\d+)\]/.exec(h.ruta) ?? /^nodes\[(\d+)\]/.exec(h.ruta);
  if (m && nodos) {
    const n = nodos[Number(m[1])] as { id?: string; data?: { etiqueta?: string } } | undefined;
    if (n) donde = `nodo «${n.data?.etiqueta || n.id}»`;
  }
  return `Se detectó un secreto (${h.motivo}) en ${donde}. Los secretos no se guardan en el flujo: ` +
    'guarda solo el nombre de la variable de entorno (por ejemplo META_TOKEN_JEFE_IA) y configura el valor en el servidor o en Conexiones.';
}
