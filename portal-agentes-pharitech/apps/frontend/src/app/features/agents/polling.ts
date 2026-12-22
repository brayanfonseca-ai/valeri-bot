/**
 * Utilidades de sondeo (H-009) compartidas por las consolas y las alertas de Paula y Valeri.
 * - Consola activa: 8 s. Sin actividad del usuario (IDLE_AFTER_MS) baja a 30 s. Pestaña oculta: en pausa.
 * - Alertas / campana: 30 s (y en pausa con la pestaña oculta).
 * - Una sola petición en vuelo por recurso (`once`).
 */
export const POLL_ACTIVE_MS = 8000;
export const POLL_IDLE_MS = 30000;
export const ALERTS_POLL_MS = 30000;
/** Tamaño de la lista de atención que usa la campana (antes 200). */
export const ATTENTION_LIMIT = 50;
const IDLE_AFTER_MS = 60000;

let lastActivity = Date.now();
let tracking = false;

/** Registra la actividad del usuario (una sola vez por pestaña). */
function trackActivity() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  const mark = () => { lastActivity = Date.now(); };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, mark, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) mark(); });
}

/** Intervalo de sondeo de la consola según haya actividad reciente o no. */
export function consolePollDelay(): number {
  trackActivity();
  return Date.now() - lastActivity > IDLE_AFTER_MS ? POLL_IDLE_MS : POLL_ACTIVE_MS;
}

/**
 * Bucle de sondeo con retardo variable: ejecuta `fn` (si la pestaña está visible) y reprograma.
 * Devuelve la función que lo detiene.
 */
export function startPolling(fn: () => void | Promise<void>, delay: () => number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const loop = () => {
    if (stopped) return;
    timer = setTimeout(async () => {
      if (!document.hidden) { try { await fn(); } catch { /* el siguiente ciclo reintenta */ } }
      loop();
    }, delay());
  };
  loop();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

const inflight = new Map<string, Promise<unknown>>();
/** Si ya hay una petición en vuelo con la misma clave, devuelve esa misma promesa (no lanza otra). */
export function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const cur = inflight.get(key) as Promise<T> | undefined;
  if (cur) return cur;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
