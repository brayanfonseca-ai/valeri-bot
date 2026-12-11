import { BadGatewayException, Controller, Get, GatewayTimeoutException, Logger } from '@nestjs/common';

/**
 * Usuarios autenticados por WhatsApp (los que hablan con los bots), distintos de los usuarios
 * del portal. Solo lectura: vienen del Autenticador OTP (tv-qa-api-autenticador-otp_v2),
 * metodo administrativo GET /v1/data (Scan paginado de DynamoDB, 50 por defecto, maximo 100,
 * cursor firmado que vence en 1 h).
 *
 * El backend hace de proxy: la URL y el bearer administrativo no llegan al navegador, se
 * recorren todas las paginas y los datos personales (cedula, celular, wa_id, id_celular)
 * se ENMASCARAN aqui antes de responder. Configuracion en .env:
 *   WA_USERS_API_URL            URL completa del GET, ej. https://xxxx.execute-api.us-east-2.amazonaws.com/qa/v1/data
 *   WA_USERS_API_TOKEN          bearer administrativo (se envia como "Authorization: Bearer <token>")
 *   WA_USERS_API_CURSOR_PARAM   opcional, nombre del parametro del cursor (por defecto "cursor")
 *   WA_USERS_API_LIMIT_PARAM    opcional, nombre del parametro de tamano de pagina (por defecto "limit")
 */
@Controller('admin/whatsapp-users')
export class WhatsappUsersController {
  private readonly logger = new Logger(WhatsappUsersController.name);

  @Get()
  async list() {
    const url = process.env.WA_USERS_API_URL?.trim();
    const fetchedAt = new Date().toISOString();
    if (!url) return { configured: false, fetchedAt, pages: 0, data: [] as unknown[] };

    const cursorParam = process.env.WA_USERS_API_CURSOR_PARAM?.trim() || 'cursor';
    const limitParam = process.env.WA_USERS_API_LIMIT_PARAM?.trim() || 'limit';
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = process.env.WA_USERS_API_TOKEN?.trim();
    if (token) headers.Authorization = /^bearer /i.test(token) ? token : `Bearer ${token}`;

    const rows: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    let pages = 0;
    const seen = new Set<string>();
    do {
      const u = new URL(url);
      u.searchParams.set(limitParam, '100');
      if (cursor) u.searchParams.set(cursorParam, cursor);
      const body = await this.fetchPage(u.toString(), headers);
      rows.push(...extractList(body));
      pages++;
      cursor = extractCursor(body);
      // Corta si la API repite el cursor (evita bucles) o si se pasa de 50 paginas (5.000 registros).
      if (cursor && (seen.has(cursor) || pages >= 50)) break;
      if (cursor) seen.add(cursor);
    } while (cursor);

    // Quien no terminó la autenticación y ya tiene el código vencido no se muestra en la plataforma.
    const now = Date.now();
    const visibles = rows.filter((r) => !pendingAndExpired(r, now));
    return { configured: true, fetchedAt, pages, hidden: rows.length - visibles.length, data: visibles.map(protect) };
  }

  private async fetchPage(url: string, headers: Record<string, string>): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(25_000) });
    } catch (err) {
      const e = err as Error & { cause?: { code?: string; message?: string } };
      this.logger.warn(`Autenticador OTP no responde: ${e.message} ${e.cause?.code ?? ''}`);
      if (e.name === 'TimeoutError') throw new GatewayTimeoutException('El autenticador no respondió en 25 s.');
      throw new BadGatewayException(`No se pudo conectar con el autenticador (${e.cause?.code ?? e.message}).`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new BadGatewayException(`El autenticador rechazó la credencial (${res.status}). Revisa WA_USERS_API_TOKEN.`);
    }
    if (res.status === 429) throw new BadGatewayException('El autenticador limitó las consultas (429). Espera un momento y vuelve a actualizar.');
    if (!res.ok) {
      this.logger.warn(`Autenticador OTP respondió ${res.status}`);
      throw new BadGatewayException(`El autenticador respondió con error ${res.status}.`);
    }
    try {
      return await res.json();
    } catch {
      throw new BadGatewayException('El autenticador no devolvió JSON válido.');
    }
  }
}

type Obj = Record<string, unknown>;
const LIST_KEYS = ['data', 'items', 'Items', 'users', 'results', 'registros'];
const CURSOR_KEYS = ['next_cursor', 'nextCursor', 'cursor', 'next', 'next_page', 'nextPage', 'next_token', 'nextToken'];

/** Acepta un arreglo directo o envuelto en { data | items | Items | users | results }. */
function extractList(body: unknown): Obj[] {
  const pick = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : null);
  const direct = pick(body);
  if (direct) return direct;
  if (body && typeof body === 'object') {
    for (const k of LIST_KEYS) {
      const v = (body as Obj)[k];
      const list = pick(v) ?? (v && typeof v === 'object' ? pick((v as Obj).items ?? (v as Obj).Items) : null);
      if (list) return list;
    }
  }
  throw new BadGatewayException('La respuesta del autenticador no contiene una lista de usuarios.');
}

/** Cursor de la siguiente pagina, en la raiz o dentro de { pagination | page | meta }. */
function extractCursor(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const scopes = [body as Obj, ...['pagination', 'page', 'meta', 'paging'].map((k) => (body as Obj)[k]).filter((v): v is Obj => !!v && typeof v === 'object')];
  for (const s of scopes) {
    for (const k of CURSOR_KEYS) {
      const v = s[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
  }
  return null;
}

/** otp_expiration en ISO ("2026-12-09T17:12:22Z") o epoch en segundos/milisegundos -> ms. */
function toMillis(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : NaN;
  const ms = Number.isNaN(n) ? Date.parse(String(v)) : n < 1e12 ? n * 1000 : n;
  return Number.isNaN(ms) ? null : ms;
}

/**
 * true = no se muestra. Se muestra SOLO:
 *   - "Activo" (OTP validado), siempre;
 *   - quien está verificándose, SOLO mientras su código siga vigente (los 5 minutos del OTP).
 * Bloqueados, códigos vencidos e intentos fallidos (teléfono/cédula no válidos) no se muestran.
 */
function pendingAndExpired(r: Obj, now: number): boolean {
  const estado = String(r.estado ?? '').toLowerCase();
  const id = Number(r.id_estado ?? r.idEstado);
  if (estado === 'activo' || (!estado && id === 1)) return false;
  if (estado.includes('bloque') || id === 5) return true;
  const vence = toMillis(r.otp_expiration);
  return vence === null || vence <= now;
}

const ESTADOS: Record<string, string> = {
  '1': 'Activo', '2': 'Teléfono no coincide', '3': 'Cédula no válida', '4': 'Validando OTP', '5': 'Bloqueado',
};
/** Textos de estado de la API -> nombre que muestra el portal (mismos que usan los colores del front). */
const TEXTOS: Record<string, string> = {
  activo: 'Activo', validado: 'Validado (sin OTP)', validandootp: 'Validando OTP',
  telefono_no_coincide: 'Teléfono no coincide', cedula_no_valida: 'Cédula no válida', bloqueado: 'Bloqueado',
};
/** Nunca deben salir hacia el navegador (la API ya los excluye; se filtran por si acaso). */
const SECRET_KEYS = /^(codigo_otp|otp_hash|otp_salt|salt|hash|sal)$/i;
const MASK_KEYS = /^(cedula|documento|celular|telefono|phone|wa_id|id_celular|user_id)$/i;

/** "1032456789" -> "••••••6789". */
function mask(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return v;
  const s = String(v);
  return s.length <= 4 ? '••••' : '•'.repeat(Math.min(s.length - 4, 6)) + s.slice(-4);
}

function protect(r: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(r)) {
    if (SECRET_KEYS.test(k)) continue;
    out[k] = MASK_KEYS.test(k) ? mask(v) : v;
  }
  // Estado legible a partir de id_estado (si la API solo trae el numero).
  // Estado legible. El texto de la API manda sobre el número: "Validado" y "Activo" comparten
  // id_estado 1, y "Validado" (identificado, sin OTP) NO es Activo.
  const texto = String(r.estado ?? '').trim();
  const id = r.id_estado ?? r.idEstado;
  if (texto) out.estado = TEXTOS[texto.toLowerCase()] ?? texto.replace(/_/g, ' ');
  else if (id !== undefined && id !== null) out.estado = ESTADOS[String(id)] ?? String(id);
  return out;
}
