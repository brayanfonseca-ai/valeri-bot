/**
 * Identificadores unicos para TODA entidad del portal.
 *
 *  - id  : UUID v4 inmutable (clave interna; coincide con los UUID de PostgreSQL en modelo.md).
 *  - ref : codigo legible con prefijo + consecutivo (USR-0001). Nunca se reutiliza, aunque el
 *          registro se suspenda: el contador solo avanza.
 *
 * crypto.randomUUID() solo existe en origenes seguros (https / localhost). La demo en red
 * (http://IP:8090) no lo es, asi que el UUID se arma con crypto.getRandomValues (disponible siempre).
 */

export const PREFIX = {
  user: 'USR',
  company: 'EMP',
  agent: 'AGT',
  skill: 'HAB',
  role: 'ROL',
  permission: 'PER',
  policy: 'POL',
  audit: 'AUD',
  conversation: 'CNV',
  message: 'MSG',
  decision: 'DEC',
  notification: 'NTF',
} as const;

export type EntityKind = keyof typeof PREFIX;

/** Ancho del consecutivo: los eventos (auditoria, decisiones, mensajes) crecen mas rapido. */
const WIDTH: Partial<Record<EntityKind, number>> = { audit: 6, decision: 6, message: 6, notification: 6 };

const counters = new Map<EntityKind, number>();
const issued = new Set<string>();

export interface Ids { id: string; ref: string; }

export function uuid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variante RFC 4122
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Emite un par {id, ref} nuevo y garantiza que ninguno se haya emitido antes. */
export function newIds(kind: EntityKind): Ids {
  const n = (counters.get(kind) ?? 0) + 1;
  counters.set(kind, n);
  const ref = `${PREFIX[kind]}-${String(n).padStart(WIDTH[kind] ?? 4, '0')}`;
  let id = uuid();
  while (issued.has(id)) id = uuid(); // colision practicamente imposible, pero se verifica
  if (issued.has(ref)) throw new Error(`Referencia duplicada ${ref}`);
  issued.add(id);
  issued.add(ref);
  return { id, ref };
}

/** Agrega {id, ref} a un objeto existente (para datos iniciales). */
export function withIds<T extends object>(kind: EntityKind, obj: T): T & Ids {
  return { ...newIds(kind), ...obj };
}
