/**
 * Lógica pura del canal WhatsApp genérico (sin Nest, sin red): firma, token de verificación, enrutamiento,
 * sesión, partición de texto, límite por teléfono y deduplicación. La cubre scripts/canal-whatsapp.check.ts.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_TEXTO_WA = 4096;
export const LIMITE_MENSAJES = 20;
export const VENTANA_LIMITE_MS = 60_000;
export const TTL_DEDUPE_MS = 10 * 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Comparación en tiempo constante (compara los hash, así no depende de la longitud). */
export function igualesSeguro(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** GET de verificación de Meta: modo subscribe y token igual al guardado (no vacío). */
export function verificarToken(mode: unknown, token: unknown, esperado: string): boolean {
  if (mode !== 'subscribe' || typeof token !== 'string' || !esperado) return false;
  return igualesSeguro(token, esperado);
}

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(cuerpo crudo, appSecret). */
export function firmaValida(raw: Buffer | undefined, cabecera: unknown, appSecret: string): boolean {
  if (!raw || !appSecret || typeof cabecera !== 'string' || !cabecera.startsWith('sha256=')) return false;
  const recibida = cabecera.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recibida)) return false;
  const esperada = createHmac('sha256', appSecret).update(raw).digest('hex');
  return timingSafeEqual(Buffer.from(recibida, 'hex'), Buffer.from(esperada, 'hex'));
}

export interface MensajeEntrante { id: string; from: string; tipo: string; texto: string }

/** Mensajes de un evento de Meta. Ignora `statuses` y cualquier entrada sin id/from. */
export function extraerMensajes(body: unknown): MensajeEntrante[] {
  const out: MensajeEntrante[] = [];
  const entries = (body as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    const changes = (e as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes) {
      const msgs = (c as { value?: { messages?: unknown[] } })?.value?.messages;
      if (!Array.isArray(msgs)) continue;
      for (const m of msgs as Record<string, unknown>[]) {
        const id = typeof m?.['id'] === 'string' ? m['id'] : '';
        const from = typeof m?.['from'] === 'string' ? m['from'] : '';
        if (!id || !from) continue;
        const tipo = typeof m['type'] === 'string' ? m['type'] : 'unknown';
        const texto = tipo === 'text' ? String((m['text'] as { body?: unknown })?.body ?? '') : '';
        out.push({ id, from, tipo, texto });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- Enrutamiento

export interface FlujoGuardado { agentId: string; agentRef?: string; status: string; definicion: unknown }
export interface RutaCanal { agentId: string; agentRef?: string; agenteIa: Record<string, unknown> }
type Nodo = { id?: string; type?: string; data?: Record<string, unknown> };

const tipoCanal = (t?: string) => t === 'canal' || t === 'meta' || t === 'meta_whatsapp';
const s = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

/**
 * Agente cuyo flujo guardado tiene un nodo `canal` con tokenVar «CONEXION:<ref>» (o el mismo phoneNumberId)
 * y un nodo `agente_ia`. Solo agentes ACTIVE. Si hay varios, el primero por orden recibido.
 */
export function elegirRuta(flujos: FlujoGuardado[], ref: string, phoneNumberId: string): RutaCanal | null {
  const token = `CONEXION:${ref}`.toLowerCase();
  const phone = s(phoneNumberId);
  // Primero el flujo vinculado explícitamente a ESTA conexión; solo si no hay ninguno, el que comparta el número.
  // (Dos conexiones pueden usar el mismo número: el vínculo explícito siempre gana.)
  const buscar = (coincide: (n: Nodo) => boolean): RutaCanal | null => {
    for (const f of flujos) {
      if (f.status !== 'ACTIVE') continue;
      const def = (f.definicion ?? {}) as { nodes?: unknown; connections?: unknown };
      const nodos = (def.nodes ?? []) as Nodo[];
      if (!Array.isArray(nodos)) continue;
      const canales = nodos.filter((n) => tipoCanal(n?.type) && coincide(n));
      if (!canales.length) continue;
      // El Agente IA que sigue al Canal por las flechas del flujo; si no hay ninguno conectado, el primero del flujo.
      const conns = (Array.isArray(def.connections) ? def.connections : []) as { from?: string; to?: string }[];
      const porId = new Map(nodos.map((n) => [s(n?.id), n]));
      const vistos = new Set<string>();
      const cola = canales.map((n) => s(n.id));
      let ia: Nodo | undefined;
      while (cola.length && !ia) {
        const id = cola.shift()!;
        if (vistos.has(id)) continue;
        vistos.add(id);
        for (const c of conns) if (s(c?.from) === id) {
          const sig = porId.get(s(c.to));
          if (sig?.type === 'agente_ia') { ia = sig; break; }
          if (sig) cola.push(s(sig.id));
        }
      }
      ia ??= nodos.find((n) => n?.type === 'agente_ia');
      if (ia) return { agentId: f.agentId, agentRef: f.agentRef, agenteIa: { ...(ia.data ?? {}) } };
    }
    return null;
  };
  return buscar((n) => s(n.data?.['tokenVar']).toLowerCase() === token)
    ?? (phone ? buscar((n) => s(n.data?.['phoneNumberId']) === phone) : null);
}

// ---------------------------------------------------------------- Sesión

/** 'wa-' + sha256(agentId:phone[:epoch]) en hex; relleno a ≥33 caracteres (AgentCore lo exige). */
export function sessionIdWa(agentId: string, phone: string, epoch = 0): string {
  const id = 'wa-' + sha256(`${agentId}:${phone}${epoch ? `:${epoch}` : ''}`);
  return id.length >= 33 ? id : id.padEnd(33, '0');
}

/** Seudónimo del teléfono: nunca el número. */
export function userIdWa(phone: string): string {
  return 'wa-' + sha256(`wa-user:${phone}`).slice(0, 32);
}

export const maskPhone = (p: string) => `****${p.slice(-4)}`;
export const esReinicio = (t: string) => /^(men[uú])$/i.test(t.trim());

// ---------------------------------------------------------------- Texto

/** Parte un texto en trozos de ≤max, cortando en salto de línea o espacio cuando se puede. */
export function dividirTexto(texto: string, max = MAX_TEXTO_WA): string[] {
  const t = texto.trim();
  if (!t) return [];
  const out: string[] = [];
  let resto = t;
  while (resto.length > max) {
    let corte = resto.lastIndexOf('\n', max);
    if (corte < max * 0.5) corte = resto.lastIndexOf(' ', max);
    if (corte < max * 0.5) corte = max;
    out.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) out.push(resto);
  return out.filter(Boolean);
}

// ---------------------------------------------------------------- Límite y deduplicación

/** Ventana deslizante por clave. `intentar` devuelve 'ok', 'aviso' (primer exceso de la ventana) o 'ignorar'. */
export class LimitadorVentana {
  private readonly hits = new Map<string, { ts: number[]; avisado: boolean }>();
  constructor(private readonly max = LIMITE_MENSAJES, private readonly ventanaMs = VENTANA_LIMITE_MS) {}

  intentar(clave: string, ahora = Date.now()): 'ok' | 'aviso' | 'ignorar' {
    const h = this.hits.get(clave) ?? { ts: [], avisado: false };
    h.ts = h.ts.filter((t) => ahora - t < this.ventanaMs);
    if (h.ts.length < this.max) {
      h.ts.push(ahora);
      h.avisado = false;
      this.hits.set(clave, h);
      this.limpiar(ahora);
      return 'ok';
    }
    this.hits.set(clave, h);
    if (!h.avisado) { h.avisado = true; return 'aviso'; }
    return 'ignorar';
  }

  private limpiar(ahora: number) {
    if (this.hits.size < 5000) return;
    for (const [k, h] of this.hits) if (!h.ts.some((t) => ahora - t < this.ventanaMs)) this.hits.delete(k);
  }
}

/** Ids ya vistos durante `ttlMs`, con tope de tamaño (LRU simple por orden de inserción). */
export class Deduplicador {
  private readonly vistos = new Map<string, number>();
  constructor(private readonly ttlMs = TTL_DEDUPE_MS, private readonly tope = 10_000) {}

  /** true si el id ya se había visto (duplicado); si no, lo registra. */
  repetido(id: string, ahora = Date.now()): boolean {
    const t = this.vistos.get(id);
    if (t !== undefined && ahora - t < this.ttlMs) {
      this.vistos.delete(id); this.vistos.set(id, ahora); // refresca posición
      return true;
    }
    this.vistos.delete(id);
    this.vistos.set(id, ahora);
    while (this.vistos.size > this.tope) this.vistos.delete(this.vistos.keys().next().value as string);
    for (const [k, v] of this.vistos) { if (ahora - v >= this.ttlMs) this.vistos.delete(k); else break; }
    return false;
  }
}
