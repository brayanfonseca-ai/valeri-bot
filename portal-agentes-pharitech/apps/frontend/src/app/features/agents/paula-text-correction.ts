/**
 * Corrección de texto para los mensajes del asesor (sin IA, sin servidor).
 * Port de la capa por reglas del portal de Paula (text-correction.ts). No incluye la capa
 * nspell (la dependencia no está instalada en este portal). Autocorrige solo lo seguro:
 * diccionario mal->bien, reglas mecánicas y respeto de datos sensibles y lista blanca.
 */
const DICCIONARIO: Record<string, string> = {
  autroizado: 'autorizado', autoprizados: 'autorizados', autroizados: 'autorizados', ayduar: 'ayudar',
  extarcto: 'extracto', extarecto: 'extracto', extrato: 'extracto',
  manifietso: 'manifiesto', manfiesto: 'manifiesto', manfiestos: 'manifiestos', manifesto: 'manifiesto', manifestos: 'manifiestos',
  informaicon: 'información', efectinamente: 'efectivamente', nuemro: 'número', numnero: 'número',
  cedua: 'cédula', cedual: 'cédula', ceula: 'cédula', edula: 'cédula',
  contabilida: 'contabilidad', contabildiad: 'contabilidad', docuemnto: 'documento', comunciar: 'comunicar',
  conuslta: 'consulta', decuento: 'descuento', descuanto: 'descuento', fehas: 'fechas',
  buneas: 'buenas', buea: 'buenas', tardews: 'tardes', dirreciono: 'direcciono',
  liqueidacion: 'liquidación', señro: 'señor', señroa: 'señora', radicaicon: 'radicación',
  porfavor: 'por favor', gracas: 'gracias', garcias: 'gracias',
};

/** Palabras válidas del español que solo son error de tipeo tras ciertas palabras previas. */
const CONTEXTUAL: Record<string, { correccion: string; previas: Set<string> }> = {
  disecciono: { correccion: 'direcciono', previas: new Set(['lo', 'la', 'los', 'las', 'ya', 'se']) },
};

const LISTA_BLANCA = new Set([
  'pharitech', 'phari', 'vigia', 'nit', 'pqr', 'ica', 'rete', 'reteica', 'retefuente', 'whatsapp', 'standby',
  'tracto', 'tractocamion', 'yopal', 'hamacas', 'buenaventura', 'bogota', 'cartagena', 'barranquilla',
  'diana', 'paola', 'pardo',
]);

const LETRAS = 'A-Za-zÁÉÍÓÚÜÑáéíóúüñ';

function sinTildes(w: string): string {
  return w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function correccionContextual(clave: string, anterior: string): string | null {
  const regla = CONTEXTUAL[clave];
  if (!regla) return null;
  const m = anterior.match(new RegExp(`([${LETRAS}]+)\\s+$`));
  if (!m) return regla.correccion;
  return regla.previas.has(sinTildes(m[1])) ? regla.correccion : null;
}

/** Placas, NIT, cédulas, montos y códigos alfanuméricos no se tocan. */
function esDatoSensible(token: string): boolean {
  if (/^[A-Za-z]{3}[-\s]?\d{3}$/.test(token)) return true;
  if (/\d/.test(token) && /^[\d.,$-]+$/.test(token)) return true;
  if (/\d/.test(token) && /[A-Za-z]/.test(token)) return true;
  return false;
}

function aplicarCaso(original: string, correccion: string): string {
  if (original === original.toUpperCase() && original.length > 1) return correccion.toUpperCase();
  if (original[0] === original[0]?.toUpperCase()) return correccion.charAt(0).toUpperCase() + correccion.slice(1);
  return correccion;
}

function corregirPalabras(texto: string): string {
  return texto.replace(new RegExp(`[${LETRAS}]+`, 'g'), (palabra: string, offset: number) => {
    if (esDatoSensible(palabra)) return palabra;
    const clave = sinTildes(palabra);
    if (LISTA_BLANCA.has(clave)) return palabra;
    const c = DICCIONARIO[clave] ?? correccionContextual(clave, texto.slice(0, offset));
    return c ? aplicarCaso(palabra, c) : palabra;
  });
}

function corregirMecanico(texto: string): string {
  let t = texto;
  t = t.replace(/[ \t]{2,}/g, ' ');
  t = t.replace(/([,;:])(?=[^\s])/g, '$1 ');
  t = t.replace(new RegExp(`\\.(?=[${LETRAS}])`, 'g'), '. ');
  t = t.replace(/\s+([,;:.!?])/g, '$1');
  t = t.split('\n').map((l) => l.replace(/^[ \t]+|[ \t]+$/g, '')).join('\n');
  t = t.replace(/^(\s*)([a-záéíóúüñ])/, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
  t = t.replace(/([.!?]\s+)([a-záéíóúüñ])/g, (_m, p: string, ch: string) => p + ch.toUpperCase());
  return t;
}

/** Corrige un texto completo (diccionario + reglas mecánicas). */
export function corregirTexto(texto: string): string {
  return texto ? corregirMecanico(corregirPalabras(texto)) : texto;
}

export function tieneCorrecciones(texto: string): boolean {
  return corregirTexto(texto) !== texto;
}

/** Autocorrección al escribir: solo la última palabra recién cerrada con espacio o puntuación. */
export function autocorregirAlEscribir(texto: string): string {
  if (!texto || !/[\s.,;:!?]/.test(texto[texto.length - 1])) return texto;
  const m = texto.match(new RegExp(`([${LETRAS}]+)([\\s.,;:!?]+)$`));
  if (!m) return texto;
  const [, palabra, cola] = m;
  if (esDatoSensible(palabra)) return texto;
  const clave = sinTildes(palabra);
  if (LISTA_BLANCA.has(clave)) return texto;
  const inicio = texto.slice(0, texto.length - palabra.length - cola.length);
  const c = DICCIONARIO[clave] ?? correccionContextual(clave, inicio);
  return c ? inicio + aplicarCaso(palabra, c) + cola : texto;
}
