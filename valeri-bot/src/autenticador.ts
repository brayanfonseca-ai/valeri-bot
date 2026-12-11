/**
 * Autenticador OTP por WhatsApp (tv-qa-api-autenticador-otp_v2, AWS us-east-2).
 * Se usa solo con VALERI_VALIDACION=otp. Flujo en Valeri:
 *
 *   ventana (cédula + celular) -> "¿Tus datos son correctos?" -> lista "Elige tu empresa"
 *   -> POST /post_indentificar (Athena: cédula + celular + empresa)
 *   -> POST /post_autenticar_otp (la API envía el código por WhatsApp con su plantilla)
 *   -> el empleado escribe el código -> POST /post_validar_otp -> registro + menú.
 *
 * Contrato observado (QA):
 *   POST /Validar_linea {id_celular} -> 200 {"id_telefono": "...", "existe": true|false}
 *   Las otras rutas no tienen ejemplo de respuesta documentado: se interpretan de forma
 *   tolerante (HTTP + id_estado/estado) y se deja en el log SOLO el código HTTP y las llaves.
 *
 * id_celular = `user_id` que Meta envía en contacts[] de cada webhook (formato "CO.xxxxxxxx").
 * El provider no lo expone en ctx, así que app.ts lo captura del webhook crudo (recordarUserId).
 * Nunca se escriben en el log la cédula, el celular, el código ni el bearer.
 */
import type { MetaProvider } from '@builderbot/provider-meta'
import { config } from './config'
import { MSG } from './mensajes'
import { enviarLista } from './menu'

// ── Empresas (company_id que espera el autenticador) ───────────────────────
/** id de fila -> company_id. Dos empresas comparten el 1 (PHARI S.A.S y Transportes Vigía). */
export const EMPRESAS = [
  { id: 'empresa_phari', title: 'PHARI S.A.S', description: 'PHARI S.A.S', companyId: '1' },
  { id: 'empresa_tvigia', title: 'Transportes Vigía', description: 'TRANSPORTES VIGIA', companyId: '1' },
  { id: 'empresa_pharitech', title: 'Phari Tech Services', description: 'PHARI TECH SERVICES S.A.S', companyId: '34' },
  { id: 'empresa_vespecial', title: 'Vigía Servicio Especial', description: 'VIGIA SERVICIO ESPECIAL S.A.S.', companyId: '35' },
  { id: 'empresa_energika', title: 'Energika Solutions', description: 'ENERGIKA SOLUTIONS S.A.S. E.S.P.', companyId: '36' },
  { id: 'empresa_vilogic', title: 'Vilogic', description: 'VILOGIC S.A.S.', companyId: '37' },
] as const

export function empresaPorFila(id: unknown) {
  return EMPRESAS.find((e) => e.id === id)
}

export function enviarEmpresas(provider: MetaProvider, to: string) {
  const e = MSG.otp
  return enviarLista(provider, to, {
    encabezado: e.encabezadoEmpresa,
    cuerpo: e.preguntaEmpresa,
    boton: e.botonEmpresa,
    seccion: e.seccionEmpresa,
    filas: EMPRESAS.map(({ id, title, description }) => ({ id, title, description })),
  })
}

// ── user_id de Meta por wa_id (capturado del webhook) ──────────────────────
const userIds = new Map<string, string>()

/** Guarda wa_id -> user_id de cada contacto del webhook (app.ts, conectarJsonContacts). */
export function recordarUserId(contacts: unknown[]): void {
  for (const c of contacts) {
    const x = c as { wa_id?: unknown; user_id?: unknown }
    if (typeof x?.wa_id === 'string' && typeof x?.user_id === 'string' && x.user_id.trim()) userIds.set(x.wa_id, x.user_id.trim())
  }
}

/** id_celular para el autenticador: el user_id de Meta; si Meta no lo envió, el wa_id. */
export function idCelular(waId: string): string {
  return userIds.get(waId) ?? waId
}

// ── Llamadas a la API ───────────────────────────────────────────────────────
type Cuerpo = Record<string, unknown>
type Respuesta = { http: number; cuerpo: Cuerpo }

async function post(ruta: string, datos: Cuerpo): Promise<Respuesta> {
  const { baseUrl, botToken, timeoutMs } = config.otp
  if (!baseUrl || !botToken) throw new Error('autenticador sin configurar (OTP_API_BASE / OTP_BOT_TOKEN)')
  const r = await fetch(`${baseUrl}${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${botToken}` },
    body: JSON.stringify(datos),
    signal: AbortSignal.timeout(timeoutMs),
  })
  let cuerpo: Cuerpo = {}
  try {
    const j = (await r.json()) as unknown
    if (j && typeof j === 'object' && !Array.isArray(j)) cuerpo = j as Cuerpo
  } catch {
    /* respuesta sin JSON */
  }
  // HTTP, nombres de campos y SOLO los valores que no son datos personales (estado, mensaje, error).
  const seguros = ['estado', 'id_estado', 'existe', 'mensaje', 'message', 'error', 'codigo', 'code', 'intentos', 'valido', 'ok', 'estado_autenticado', 'otp_enviado']
  const resumen = Object.entries(cuerpo)
    .map(([k, v]) => (seguros.includes(k) && typeof v !== 'object' ? `${k}=${String(v).slice(0, 80)}` : k))
    .join(', ')
  console.log(`[otp] ${ruta} -> HTTP ${r.status} ${resumen || '(sin cuerpo)'}`)
  return { http: r.status, cuerpo }
}


/** id_estado de la respuesta (1 Activo, 2 Teléfono no coincide, 3 Cédula no válida, 4 Validando OTP, 5 Bloqueado). */
function estadoDe(c: Cuerpo): number | undefined {
  const anidado = (c.data && typeof c.data === 'object' ? (c.data as Cuerpo) : undefined) ?? (c.item && typeof c.item === 'object' ? (c.item as Cuerpo) : undefined)
  for (const fuente of [c, anidado]) {
    if (!fuente) continue
    // El texto manda sobre el número: "Validado" también trae id_estado 1 pero NO es Activo.
    const e = String(fuente.estado ?? '').toLowerCase()
    if (e === 'validado') return 0
    if (e === 'activo') return 1
    if (e.includes('telefono') || e.includes('teléfono')) return 2
    if (e.includes('cedula') || e.includes('cédula')) return 3
    if (e.includes('validando')) return 4
    if (e.includes('bloque')) return 5
    const n = Number(fuente.id_estado ?? fuente.idEstado)
    if (Number.isInteger(n) && n >= 1 && n <= 5) return n
  }
  return undefined
}

function intentosDe(c: Cuerpo): number | undefined {
  const v = c.intentos_restantes ?? c.intentosRestantes ?? c.restantes
  if (v !== undefined && Number.isFinite(Number(v))) return Number(v)
  const usados = Number(c.intentos)
  return Number.isFinite(usados) ? Math.max(0, 3 - usados) : undefined
}

/**
 * ¿La API sigue reconociendo a este número? Se consulta Validar_linea como máximo una vez cada
 * VALERI_SESION_TIMEOUT_MIN (una vez por sesión) para no llamar a la API en cada mensaje.
 * true/false = respuesta de la API; undefined = la API no respondió (se deja seguir, y se reintenta).
 */
const confirmaciones = new Map<string, { existe: boolean; hasta: number }>()
export async function lineaConfirmada(waId: string): Promise<boolean | undefined> {
  const c = confirmaciones.get(waId)
  if (c && c.hasta > Date.now()) return c.existe
  const existe = await validarLinea(waId)
  if (existe !== undefined) confirmaciones.set(waId, { existe, hasta: Date.now() + config.sesion.timeoutMin * 60_000 })
  return existe
}

/**
 * ¿Este número ya está "Activo" (OTP validado) en el autenticador? Busca su registro con GET /data
 * (bearer administrativo, solo en el servidor) por id_celular o wa_id. Devuelve cédula y celular para
 * registrarlo en Valeri sin pedirle el código otra vez. Solo "Activo" cuenta: Validado, Validando OTP o
 * Bloqueado NO entran. Sin OTP_ADMIN_TOKEN, o si la API falla, devuelve undefined (se pide autenticarse).
 * Nunca escribe en el log la cédula ni el celular.
 */
export async function buscarActivo(waId: string): Promise<{ cedula: string; telefono: string } | undefined> {
  const { baseUrl, adminToken, timeoutMs } = config.otp
  if (!baseUrl || !adminToken) return undefined
  const id = idCelular(waId)
  try {
    let token: string | undefined
    for (let pagina = 0; pagina < 50; pagina++) {
      const u = new URL(`${baseUrl}/data`)
      u.searchParams.set('limit', '100')
      if (token) u.searchParams.set('next_token', token)
      const r = await fetch(u, { headers: { Authorization: `Bearer ${adminToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) })
      if (!r.ok) {
        console.warn(`[otp] GET /data -> HTTP ${r.status}: no se pudo consultar si ya está activo`)
        return undefined
      }
      const cuerpo = (await r.json()) as { items?: Cuerpo[]; next_token?: string | null }
      const it = (cuerpo.items ?? []).find((x) => x.id_celular === id || x.wa_id === waId)
      if (it) {
        const activo = String(it.estado ?? '').toLowerCase() === 'activo'
        console.log(`[otp] GET /data: ******${waId.slice(-4)} está "${String(it.estado ?? '?')}" en el autenticador`)
        if (!activo || !it.cedula || !it.celular) return undefined
        return { cedula: String(it.cedula).replace(/\D/g, ''), telefono: String(it.celular).replace(/\D/g, '').slice(-10) }
      }
      token = typeof cuerpo.next_token === 'string' && cuerpo.next_token ? cuerpo.next_token : undefined
      if (!token) return undefined
    }
  } catch (error) {
    console.error('[otp] GET /data falló:', error instanceof Error ? error.message : error)
  }
  return undefined
}

export async function validarLinea(waId: string): Promise<boolean | undefined> {
  try {
    const r = await post('/Validar_linea', { id_celular: idCelular(waId) })
    return r.http === 200 && typeof r.cuerpo.existe === 'boolean' ? r.cuerpo.existe : undefined
  } catch (error) {
    console.error('[otp] Validar_linea falló:', error instanceof Error ? error.message : error)
    return undefined
  }
}

export type ResultadoIdentificar =
  | { estado: 'listo' }
  | { estado: 'no_autorizado'; motivo: 'telefono_no_coincide' | 'cedula_no_valida' | 'rechazado' }
  | { estado: 'bloqueado' }
  | { estado: 'error'; detalle: string }

/** Cédula + celular + empresa contra Athena. */
export async function identificar(waId: string, datos: { cedula: string; telefono: string; empresa: string }): Promise<ResultadoIdentificar> {
  try {
    const r = await post('/post_indentificar', {
      id_celular: idCelular(waId),
      wa_id: waId,
      celular: datos.telefono,
      cedula: datos.cedula,
      empresa: datos.empresa,
      bot_id: config.otp.botId,
    })
    const est = estadoDe(r.cuerpo)
    const codigo = String(r.cuerpo.codigo ?? r.cuerpo.code ?? '').toUpperCase()
    // Ya hay un OTP pendiente o vencido (ej. 409 OTP_EXPIRADO_REQUIERE_VALIDACION): la identidad ya
    // está identificada, solo falta un código nuevo -> se sigue con post_autenticar_otp.
    if (codigo.includes('OTP') && !codigo.includes('BLOQUE')) return { estado: 'listo' }
    if (codigo.includes('BLOQUE') || est === 5) return { estado: 'bloqueado' }
    if (est === 2) return { estado: 'no_autorizado', motivo: 'telefono_no_coincide' }
    if (est === 3) return { estado: 'no_autorizado', motivo: 'cedula_no_valida' }
    // Identificado ("Validado"): SIEMPRE sigue el OTP. Solo post_validar_otp deja la identidad "Activo".
    if (r.http >= 200 && r.http < 300) return { estado: 'listo' }
    if ([400, 404, 409, 422].includes(r.http)) return { estado: 'no_autorizado', motivo: 'rechazado' }
    return { estado: 'error', detalle: `HTTP ${r.http}` }
  } catch (error) {
    return { estado: 'error', detalle: error instanceof Error ? error.message : String(error) }
  }
}

export type ResultadoEnvio =
  | { estado: 'enviado'; vence?: Date }
  /** Ya hay un código vigente (HTTP 429 OTP_EN_CURSO): no se puede pedir otro hasta `vence`. */
  | { estado: 'en_curso'; vence?: Date }
  | { estado: 'bloqueado' }
  | { estado: 'error'; detalle: string }

/** Hora en que vence el último código enviado a cada número (la API no la repite en el 429). */
const vencimientos = new Map<string, Date>()

/** Cuándo vence el código vigente del número (si se conoce y no ha pasado). */
export function venceCodigo(waId: string): Date | undefined {
  const v = vencimientos.get(waId)
  return v && v.getTime() > Date.now() ? v : undefined
}

/** "12:31 p. m." en hora de Colombia, sin segundos. */
export function horaCorta(d: Date): string {
  return d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Bogota' })
}

/** La API genera el código y lo envía por WhatsApp (plantilla tv_auth_otp). */
export async function enviarOtp(waId: string, telefono: string): Promise<ResultadoEnvio> {
  try {
    const r = await post('/post_autenticar_otp', { id_celular: idCelular(waId), celular: telefono })
    const codigo = String(r.cuerpo.codigo ?? r.cuerpo.code ?? '').toUpperCase()
    if (estadoDe(r.cuerpo) === 5 || codigo.includes('BLOQUE')) return { estado: 'bloqueado' }
    if (codigo.includes('EN_CURSO') || r.http === 429) return { estado: 'en_curso', vence: venceCodigo(waId) }
    if (r.http >= 200 && r.http < 300 && r.cuerpo.otp_enviado !== false) {
      const vence = new Date(String(r.cuerpo.otp_expiration ?? ''))
      const v = Number.isNaN(vence.getTime()) ? new Date(Date.now() + 5 * 60_000) : vence
      vencimientos.set(waId, v)
      return { estado: 'enviado', vence: v }
    }
    return { estado: 'error', detalle: `HTTP ${r.http}` }
  } catch (error) {
    return { estado: 'error', detalle: error instanceof Error ? error.message : String(error) }
  }
}

export type ResultadoCodigo =
  | { estado: 'aprobado' }
  | { estado: 'incorrecto'; restantes?: number }
  | { estado: 'vencido' }
  | { estado: 'bloqueado' }
  | { estado: 'error'; detalle: string }

/** true SOLO si la API lo dice explícitamente (booleano true o texto "true"). Cualquier otra cosa = no. */
function esVerdadero(v: unknown): boolean {
  return v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true')
}

/**
 * Valida el código contra la API. REGLA DE SEGURIDAD: solo se aprueba si la API responde
 * `estado_autenticado: true`. La API responde HTTP 200 TANTO para el código correcto como para el
 * incorrecto (la diferencia está en `estado_autenticado` e `intentos`), así que el HTTP nunca basta.
 * Ante cualquier respuesta dudosa se niega el acceso.
 */
export async function validarOtp(waId: string, codigo: string): Promise<ResultadoCodigo> {
  try {
    const r = await post('/post_validar_otp', { id_celular: idCelular(waId), codigo_otp: codigo })
    const c = r.cuerpo
    const codigoApi = String(c.codigo ?? c.code ?? '').toUpperCase()
    if (esVerdadero(c.estado_autenticado)) return { estado: 'aprobado' }
    if (estadoDe(c) === 5 || codigoApi.includes('BLOQUE')) return { estado: 'bloqueado' }
    if (codigoApi.includes('EXPIR') || codigoApi.includes('VENC')) return { estado: 'vencido' }
    if (r.http >= 500) return { estado: 'error', detalle: `HTTP ${r.http}` }
    return { estado: 'incorrecto', restantes: intentosDe(c) }
  } catch (error) {
    return { estado: 'error', detalle: error instanceof Error ? error.message : String(error) }
  }
}
