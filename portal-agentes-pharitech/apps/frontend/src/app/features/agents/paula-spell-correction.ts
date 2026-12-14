/**
 * Autocorrección ortográfica del asesor con el diccionario completo del español (nspell + Hunspell es.aff/es.dic).
 * Port del módulo spell-correction del portal de Paula:
 *  - Carga perezosa: nspell y los diccionarios (~850 KB) se piden la primera vez, desde /dict/.
 *  - Nunca toca placas, NIT, cédulas, montos ni códigos, ni la lista blanca del negocio.
 *  - Conservador: autocorrige solo palabras largas (>= 7) con un typo evidente; para el resto ofrece sugerencias (chips).
 *  - Si el diccionario no carga, degrada a la capa por reglas (paula-text-correction).
 */
import { corregirTexto as corregirManual } from './paula-text-correction';

interface NSpell { correct(word: string): boolean; suggest(word: string): string[]; }

let spellPromise: Promise<NSpell | null> | null = null;
let spellReady: NSpell | null = null;

function cargarSpell(): Promise<NSpell | null> {
  if (spellPromise) return spellPromise;
  spellPromise = (async () => {
    try {
      const [{ default: nspell }, aff, dic] = await Promise.all([
        import('nspell'),
        fetch('dict/es.aff').then((r) => { if (!r.ok) throw new Error('aff'); return r.arrayBuffer(); }),
        fetch('dict/es.dic').then((r) => { if (!r.ok) throw new Error('dic'); return r.arrayBuffer(); }),
      ]);
      const dec = new TextDecoder('utf-8');
      const s = nspell({ aff: dec.decode(new Uint8Array(aff)), dic: dec.decode(new Uint8Array(dic)) }) as NSpell;
      spellReady = s;
      return s;
    } catch {
      return null;
    }
  })();
  return spellPromise;
}

/** Dispara la carga del diccionario (llamar al abrir la consola). */
export function precargarDiccionario(): void { void cargarSpell(); }

/** ¿El diccionario ya terminó de cargar? */
export function diccionarioListo(): boolean { return spellReady !== null; }

function sinTildes(w: string): string {
  return w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const LISTA_BLANCA = new Set(
  [
    'pharitech', 'phari', 'vigia', 'vigía', 'nit', 'pqr', 'ica', 'rete', 'reteica', 'retefuente', 'whatsapp', 'standby',
    'tracto', 'tractocamion', 'tractocamión', 'yopal', 'hamacas', 'buenaventura', 'bogota', 'bogotá', 'cartagena',
    'barranquilla', 'diana', 'paola', 'pardo', 'paula',
    // "direccionar" no viene en el diccionario Hunspell: sin esto nspell cambiaba "direcciono" por "disecciono".
    'direccionar', 'direcciono', 'direccionó', 'direcciona', 'direccionas', 'direccionamos', 'direccionan', 'direccione',
    'direccioné', 'direccionen', 'direccionado', 'direccionada', 'direccionados', 'direccionadas', 'direccionando',
    'direccionarlo', 'direccionarla', 'direccionarle', 'direccionaré', 'direccionaremos', 'direccionaba', 'direccionamiento',
  ].map(sinTildes),
);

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

/** Distancia de edición (Levenshtein) acotada. */
function distancia(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)] as number[]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

const umbral = (len: number) => (len <= 8 ? 1 : 2);

function corregirPalabraSpell(speller: NSpell, palabra: string): string {
  if (palabra.length < 7) return palabra;
  if (esDatoSensible(palabra)) return palabra;
  const clave = sinTildes(palabra);
  if (LISTA_BLANCA.has(clave)) return palabra;
  if (speller.correct(palabra)) return palabra;
  const sugerencias = speller.suggest(palabra);
  if (!sugerencias || sugerencias.length === 0) return palabra;
  const soloTilde = sugerencias.find((s) => sinTildes(s) === clave);
  if (soloTilde) return aplicarCaso(palabra, soloTilde);
  const mejor = sugerencias[0];
  const dMejor = distancia(clave, sinTildes(mejor));
  if (sinTildes(mejor)[0] !== clave[0]) return palabra;
  if (dMejor > umbral(palabra.length)) return palabra;
  if (sugerencias.length > 1 && distancia(clave, sinTildes(sugerencias[1])) <= dMejor) return palabra;
  return aplicarCaso(palabra, mejor);
}

/** Corrige un texto completo: reglas + diccionario curado y luego nspell palabra por palabra (si está cargado). */
export async function corregirTextoSpell(texto: string): Promise<string> {
  if (!texto) return texto;
  const base = corregirManual(texto);
  const speller = await cargarSpell();
  if (!speller) return base;
  return base.replace(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g, (p) => corregirPalabraSpell(speller, p));
}

/** Variante síncrona "al escribir": corrige la última palabra cerrada si el diccionario ya cargó. */
export function corregirUltimaPalabraSiCargado(texto: string): string {
  if (!texto) return texto;
  if (!/[\s.,;:!?]/.test(texto[texto.length - 1])) return texto;
  if (!spellReady) return texto;
  const m = texto.match(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)([\s.,;:!?]+)$/);
  if (!m) return texto;
  const corregida = corregirPalabraSpell(spellReady, m[1]);
  if (corregida === m[1]) return texto;
  return texto.slice(0, texto.length - m[1].length - m[2].length) + corregida + m[2];
}

export interface SugerenciaPalabra { palabra: string; inicio: number; sugerencias: string[]; }

/** Hasta 3 sugerencias del diccionario para la palabra que se está escribiendo (chips estilo WhatsApp). */
export function sugerenciasUltimaPalabra(texto: string): SugerenciaPalabra | null {
  if (!texto || !spellReady) return null;
  const m = texto.match(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,})$/);
  if (!m) return null;
  const palabra = m[1];
  const inicio = texto.length - palabra.length;
  if (esDatoSensible(palabra)) return null;
  const clave = sinTildes(palabra);
  if (LISTA_BLANCA.has(clave)) return null;
  if (spellReady.correct(palabra)) return null;
  const crudas = spellReady.suggest(palabra) ?? [];
  if (!crudas.length) return null;
  const ordenadas = crudas
    .filter((s) => sinTildes(s) !== clave || s !== palabra)
    .map((s) => ({ s, mismaInicial: sinTildes(s)[0] === clave[0] ? 0 : 1, d: distancia(clave, sinTildes(s)) }))
    .sort((a, b) => a.mismaInicial - b.mismaInicial || a.d - b.d)
    .map((x) => x.s);
  const vistas = new Set<string>();
  const top: string[] = [];
  for (const s of ordenadas) {
    const k = s.toLowerCase();
    if (vistas.has(k)) continue;
    vistas.add(k);
    top.push(aplicarCaso(palabra, s));
    if (top.length >= 3) break;
  }
  return top.length ? { palabra, inicio, sugerencias: top } : null;
}

/** Reemplaza la palabra en curso por la sugerencia elegida y deja un espacio para seguir escribiendo. */
export function aplicarSugerencia(texto: string, info: SugerenciaPalabra, elegida: string): string {
  const antes = texto.slice(0, info.inicio);
  const despues = texto.slice(info.inicio + info.palabra.length);
  return antes + elegida + (despues.length === 0 ? ' ' : despues);
}
