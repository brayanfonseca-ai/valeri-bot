/**
 * QUEOS: cierre de jornada por WhatsApp (REQ 26, 27 y 29) dentro de Valeri.
 *
 * Valeri y QUEOS comparten el número de WhatsApp, y Meta permite UNA sola URL de webhook.
 * Este módulo recibe el webhook ANTES que BuilderBot y decide quién es el dueño de cada mensaje:
 *
 *   - QUEOS (stack AWS `valeri-queos-whatsapp`) envía la plantilla desde la Lambda `notify`, que pasa a
 *     ser SOLO INFORMATIVA. El cierre se inicia desde el menú de Valeri ("Cierre de jornada", ver
 *     iniciarCierreJornada) con la cédula de la autenticación: ya no se pide el documento.
 *     Por transición, un botón "Sí, finalizar" de una plantilla vieja también usa esa cédula.
 *   - Valeri lee esa misma sesión. Si el mensaje pertenece al cierre de jornada, lo atiende
 *     aquí (misma lógica que la Lambda `webhook`) y lo QUITA del webhook: BuilderBot nunca lo ve,
 *     así que no hay registro, menú ni agente de por medio. Todo lo demás sigue a Valeri intacto.
 *
 * Regla de dueño (ver `duenoDe`):
 *   1. Sin sesión de QUEOS para el número           -> Valeri.
 *   2. Botón de plantilla (type "button")            -> QUEOS. Valeri no envía plantillas con botones.
 *   3. Sesión esperando decisión (AWAITING_DECISION) -> todo lo que no sea el botón va a Valeri
 *      (un "hola" o un "no" escrito no se confunde con "No, más tarde").
 *   4. Sesión a mitad del cierre (documento, motivo o captura) -> QUEOS, salvo:
 *        - "menú", "menu", "salir", "cancelar" o "volver": se cancela el cierre y sigue Valeri;
 *        - más de QUEOS_INACTIVIDAD_MIN sin actividad: se cancela el cierre y sigue Valeri.
 *
 * Si DynamoDB no responde, el mensaje sigue a Valeri (nunca se pierde un mensaje de Valeri).
 * Los mensajes de QUEOS se envían directo a la Graph API: no abren sesiones de Valeri.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { DeleteItemCommand, DynamoDBClient, GetItemCommand, PutItemCommand, type AttributeValue } from '@aws-sdk/client-dynamodb'
import { config } from './config'
import { enModoManual } from './sesiones'

// ── Tipos ───────────────────────────────────────────────────────────────────

type Estado = 'AWAITING_DECISION' | 'AWAITING_DOCUMENT' | 'AWAITING_REASON' | 'AWAITING_EVIDENCE'

interface Sesion {
  state: Estado
  updatedAt?: string
  identificationNumber?: string
  queosIdentificationNumber?: string | null
  conversationId?: string
  confirmedAt?: string
  reason?: string
  [k: string]: unknown
}

/** Mensaje tal como lo envía Meta en value.messages[]. */
export interface MensajeMeta {
  id: string
  from: string
  timestamp?: string
  type: string
  text?: { body?: string }
  button?: { text?: string; payload?: string }
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } }
  image?: { id: string; mime_type?: string }
  document?: { id: string; mime_type?: string }
  context?: { id?: string }
}

// ── Textos (idénticos a la Lambda webhook de AWS) ───────────────────────────

const MOTIVOS = [
  { id: 'RUSHED', title: 'Salí de afán' },
  { id: 'FORGOT', title: 'Se me olvidó' },
  { id: 'MARK_ERROR', title: 'Error al marcar' },
]

const TXT = {
  later: 'Entendido, te recordaremos más tarde.',
  askDocument: 'Por favor escribe tu número de documento (solo números, sin puntos ni espacios).',
  askDocumentAgain: 'El número de documento debe tener solo números, entre 5 y 15 dígitos. Escríbelo de nuevo.',
  docNotFound: (d: string) => `No encontramos un empleado con el documento ${d} en QUEOS. Verifica el número y escríbelo de nuevo.`,
  askReason: '¿Por qué no marcaste tu salida?',
  askReasonAgain: 'Por favor elige una de las opciones: ¿por qué no marcaste tu salida?',
  askEvidence: 'Si tienes una captura del error, envíala ahora. Si no, escribe NO.',
  askEvidenceAgain: 'Envía la captura como imagen, o escribe NO para continuar sin ella.',
  evidenceFail: 'No pudimos recibir la imagen. Envía otra captura o escribe NO para continuar sin ella.',
  done: (h: string) => `Listo, tu jornada quedó finalizada a las ${h}.`,
  evidenceOk: ' Recibimos tu captura; tu jefe inmediato revisará el caso.',
  alreadyClosed: 'Tu jornada ya se encuentra cerrada. No necesitas hacer nada más.',
  /** La cédula con la que se autenticó en Valeri no existe en QUEOS (ya no se le pide escribirla). */
  docNotInQueos: 'No encontramos tu documento en QUEOS. Por favor marca tu salida directamente en QUEOS o comunícate con tu jefe inmediato.',
  /** Botón de una plantilla vieja ("Sí, finalizar") de alguien que aún no se autentica en Valeri. */
  needsAuth: 'Para finalizar tu jornada escríbeme cualquier mensaje, verifica tu identidad y elige *Cierre de jornada* en el menú.',
  imageInvalid: 'La imagen no es válida o supera 10 MB. Envía otra captura o escribe NO para continuar sin ella.',
  retryLater: 'No pudimos finalizar tu jornada en este momento. Elige de nuevo el motivo para reintentar.',
  failed: 'No pudimos finalizar tu jornada por WhatsApp. Por favor márcala directamente en QUEOS.',
}

const PALABRAS_SALIDA = ['menu', 'salir', 'cancelar', 'volver']
const EN_CURSO: Estado[] = ['AWAITING_DOCUMENT', 'AWAITING_REASON', 'AWAITING_EVIDENCE']

const oculto = (n: string) => '******' + String(n).slice(-4)

// ── Activación ──────────────────────────────────────────────────────────────

export function queosConfigurado(): boolean {
  const q = config.queos
  return Boolean(q.tabla && q.baseUrl && q.apiKey && config.agente.credencial)
}

// ── DynamoDB (misma tabla y formato que el stack de AWS) ───────────────────

let cliente: DynamoDBClient | undefined
const db = () => (cliente ??= new DynamoDBClient({ region: config.queos.region }))
const ttlHoras = (h: number) => Math.floor(Date.now() / 1000) + h * 3600

function aDynamo(v: unknown): AttributeValue | undefined {
  if (v === undefined) return undefined
  if (v === null) return { NULL: true }
  if (typeof v === 'string') return { S: v }
  if (typeof v === 'number') return { N: String(v) }
  if (typeof v === 'boolean') return { BOOL: v }
  if (Array.isArray(v)) return { L: v.map(aDynamo).filter((x): x is AttributeValue => Boolean(x)) }
  if (typeof v === 'object') return { M: marshal(v as Record<string, unknown>) }
  return { S: String(v) }
}

function marshal(o: Record<string, unknown>): Record<string, AttributeValue> {
  const r: Record<string, AttributeValue> = {}
  for (const [k, v] of Object.entries(o)) {
    const a = aDynamo(v)
    if (a) r[k] = a
  }
  return r
}

function deDynamo(a: AttributeValue): unknown {
  if (a.S !== undefined) return a.S
  if (a.N !== undefined) return Number(a.N)
  if (a.BOOL !== undefined) return a.BOOL
  if (a.NULL) return null
  if (a.L) return a.L.map(deDynamo)
  if (a.M) return unmarshal(a.M)
  return undefined
}

function unmarshal(m: Record<string, AttributeValue>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, deDynamo(v)]))
}

async function leerSesion(telefono: string): Promise<Sesion | undefined> {
  const r = await db().send(
    new GetItemCommand({ TableName: config.queos.tabla, Key: { pk: { S: `s#${telefono}` } }, ConsistentRead: true }),
  )
  if (!r.Item) return undefined
  const s = unmarshal(r.Item) as Sesion
  // DynamoDB borra por TTL con retraso: una sesión vencida se trata como inexistente.
  if (typeof s.ttl === 'number' && s.ttl < Date.now() / 1000) return undefined
  return s
}

async function guardarSesion(telefono: string, datos: Sesion): Promise<void> {
  const { pk: _pk, phone: _phone, updatedAt: _u, ttl: _t, ...resto } = datos
  await db().send(
    new PutItemCommand({
      TableName: config.queos.tabla,
      Item: marshal({ ...resto, pk: `s#${telefono}`, phone: telefono, updatedAt: new Date().toISOString(), ttl: ttlHoras(24) }),
    }),
  )
}

async function borrarSesion(telefono: string): Promise<void> {
  await db().send(new DeleteItemCommand({ TableName: config.queos.tabla, Key: { pk: { S: `s#${telefono}` } } }))
}

/** true la primera vez que se ve un id de mensaje (Meta reenvía webhooks). Misma clave que la Lambda. */
async function primeraVez(idMensaje: string): Promise<boolean> {
  try {
    await db().send(
      new PutItemCommand({
        TableName: config.queos.tabla,
        Item: marshal({ pk: `m#${idMensaje}`, ttl: ttlHoras(48) }),
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    )
    return true
  } catch (error) {
    if ((error as { name?: string }).name === 'ConditionalCheckFailedException') return false
    throw error
  }
}

/** Cancela el cierre en curso y deja la sesión esperando el próximo aviso (como "No, más tarde"). */
function cancelarCierre(telefono: string, s: Sesion): Promise<void> {
  return guardarSesion(telefono, {
    ...s,
    state: 'AWAITING_DECISION',
    reason: undefined,
    identificationNumber: undefined,
    conversationId: undefined,
    confirmedAt: undefined,
  })
}

// ── Lectura del mensaje ─────────────────────────────────────────────────────

const norm = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

function textoVisible(m: MensajeMeta): string {
  if (m.type === 'button') return m.button?.text || m.button?.payload || ''
  if (m.type === 'interactive') return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || ''
  if (m.type === 'text') return m.text?.body || ''
  return ''
}

/** "Sí, finalizar" -> YES, "No, más tarde" -> NO */
function decision(m: MensajeMeta): 'YES' | 'NO' | null {
  const t = norm(textoVisible(m))
  if (/^si\b/.test(t)) return 'YES'
  if (/^no\b/.test(t)) return 'NO'
  return null
}

function motivoDe(m: MensajeMeta): string | null {
  const id = m.interactive?.button_reply?.id
  if (id && MOTIVOS.some((r) => r.id === id)) return id
  const t = norm(textoVisible(m))
  if (t === '1' || t.includes('afan')) return 'RUSHED'
  if (t === '2' || t.includes('olvid')) return 'FORGOT'
  if (t === '3' || t.includes('error')) return 'MARK_ERROR'
  return null
}

function documentoDe(m: MensajeMeta): string | null {
  if (m.type !== 'text') return null
  const crudo = String(m.text?.body ?? '').trim()
  if (!/^[\d.\s-]+$/.test(crudo)) return null
  const d = crudo.replace(/\D/g, '')
  return d.length >= 5 && d.length <= 15 ? d : null
}

function imagenDe(m: MensajeMeta): { id: string } | null {
  if (m.type === 'image' && m.image) return m.image
  if (m.type === 'document' && m.document && /^image\//.test(m.document.mime_type || '')) return m.document
  return null
}

const esBotonDePlantilla = (m: MensajeMeta) => m.type === 'button' && decision(m) !== null

// ── Regla de dueño ──────────────────────────────────────────────────────────

/**
 * ¿Este mensaje es del cierre de jornada? Si la sesión quedó abandonada o el empleado pide el menú,
 * se cancela el cierre (la sesión vuelve a AWAITING_DECISION) y el mensaje sigue a Valeri.
 */
async function duenoDe(m: MensajeMeta): Promise<'queos' | 'valeri'> {
  // Conversación con un asesor humano (JAN): nada de QUEOS. El mensaje sigue a Valeri, que lo registra y calla.
  if (m?.from && (await enModoManual(m.from))) return 'valeri'
  // Valeri no envía plantillas con botones: un botón de plantilla siempre es de QUEOS, incluso
  // si la sesión ya venció (aviso viejo). En ese caso se ignora, como lo hacía la Lambda.
  if (esBotonDePlantilla(m)) return 'queos'
  const s = await leerSesion(m.from)
  if (!s) return 'valeri'
  if (!EN_CURSO.includes(s.state)) return 'valeri'

  const minutos = s.updatedAt ? (Date.now() - Date.parse(s.updatedAt)) / 60000 : 0
  if (minutos > config.queos.inactividadMin) {
    console.log(`[queos] cierre abandonado (${Math.round(minutos)} min) de ${oculto(m.from)}: sigue Valeri`)
    await cancelarCierre(m.from, s)
    return 'valeri'
  }
  if (m.type === 'text' && PALABRAS_SALIDA.includes(norm(m.text?.body))) {
    console.log(`[queos] ${oculto(m.from)} pidió el menú: se cancela el cierre en curso`)
    await cancelarCierre(m.from, s)
    return 'valeri'
  }
  return 'queos'
}

/** El número está a mitad de un cierre de jornada (para no enviarle el aviso de sesión cerrada de Valeri). */
export async function queosEnCurso(telefono: string): Promise<boolean> {
  if (!queosConfigurado()) return false
  try {
    const s = await leerSesion(telefono)
    return Boolean(s && EN_CURSO.includes(s.state))
  } catch {
    return false
  }
}

// ── WhatsApp (Graph API directo: no pasa por BuilderBot ni abre sesiones de Valeri) ──

const graph = () => `https://graph.facebook.com/${config.meta.version}`

async function enviar(to: string, contenido: Record<string, unknown>): Promise<void> {
  const r = await fetch(`${graph()}/${config.meta.numberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.meta.jwtToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...contenido }),
    signal: AbortSignal.timeout(10000),
  })
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => ({}))) as { error?: { message?: string } }
    throw new Error(`Meta HTTP ${r.status}: ${cuerpo.error?.message ?? ''}`.trim())
  }
}

const enviarTexto = (to: string, body: string) => enviar(to, { type: 'text', text: { body } })

const enviarMotivos = (to: string, body: string) =>
  enviar(to, {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: body },
      action: { buttons: MOTIVOS.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
    },
  })

async function descargarImagen(mediaId: string): Promise<{ base64: string; contentType: string }> {
  const auth = { Authorization: `Bearer ${config.meta.jwtToken}` }
  const info = (await (await fetch(`${graph()}/${mediaId}`, { headers: auth, signal: AbortSignal.timeout(8000) })).json()) as {
    url?: string
    mime_type?: string
  }
  if (!info?.url) throw new Error('Meta no devolvió la URL del archivo')
  const r = await fetch(info.url, { headers: auth, signal: AbortSignal.timeout(10000) })
  if (!r.ok) throw new Error(`descarga del archivo HTTP ${r.status}`)
  const buf = Buffer.from(await r.arrayBuffer())
  return { base64: buf.toString('base64'), contentType: info.mime_type || r.headers.get('content-type') || 'image/jpeg' }
}

// ── Fechas ──────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')

function minutosZona(off: string): number {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(off)
  if (!m) return -300
  const v = Number(m[2]) * 60 + Number(m[3])
  return m[1] === '-' ? -v : v
}

/** ISO-8601 local con zona, ej. 2026-12-02T19:42:00-05:00 */
function isoLocal(epochMs: number, off: string): string {
  const d = new Date(epochMs + minutosZona(off) * 60000)
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${off}`
  )
}

function hhmm(v: unknown): string | null {
  const m = /(\d{1,2}):(\d{2})/.exec(String(v ?? ''))
  return m ? `${pad(Number(m[1]))}:${m[2]}` : null
}

// ── REQ 27: cierre en QUEOS ────────────────────────────────────────────────

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** POST {QUEOS}/api/queo/attendance/valeri/close. 3 intentos solo en 5xx o red, mismo conversationId. */
async function cerrarEnQueos(body: Record<string, unknown>): Promise<{ status: number; data: any }> {
  const url = `${config.queos.baseUrl}/api/queo/attendance/valeri/close`
  let ultimo: { status: number; data: any } = { status: 0, data: {} }
  for (let intento = 0; intento < 3; intento++) {
    if (intento > 0) await esperar(intento === 1 ? 500 : 1500)
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': config.queos.apiKey ?? '' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(6000),
      })
      const data = await r.json().catch(() => ({}))
      if (r.status < 500) return { status: r.status, data }
      ultimo = { status: r.status, data }
    } catch (error) {
      ultimo = { status: 0, data: { errorCode: 'NETWORK', message: error instanceof Error ? error.message : String(error) } }
    }
  }
  return ultimo
}

async function cerrar(tel: string, s: Sesion, evidencia?: { base64: string; contentType: string }): Promise<void> {
  const body: Record<string, unknown> = {
    conversationId: s.conversationId,
    identificationNumber: s.identificationNumber,
    reason: s.reason,
    confirmedAt: s.confirmedAt,
  }
  if (evidencia && s.reason === 'MARK_ERROR') {
    body.evidenceBase64 = evidencia.base64
    body.evidenceContentType = evidencia.contentType
  }

  const r = await cerrarEnQueos(body)
  const codigo = r.data?.errorCode
  console.log(`[queos] cierre ${oculto(tel)}: status ${r.status}${codigo ? ` ${codigo}` : ''} motivo ${s.reason}${evidencia ? ' con captura' : ''}`)

  if (r.status === 200 || r.status === 201) {
    await borrarSesion(tel)
    const d = r.data?.data || {}
    const h = hhmm(d.clockOut) || hhmm(s.confirmedAt) || ''
    await enviarTexto(tel, TXT.done(h) + (d.evidenceReceived ? TXT.evidenceOk : ''))
    return
  }
  switch (codigo) {
    case 'ATT_002':
      await borrarSesion(tel)
      await enviarTexto(tel, TXT.alreadyClosed)
      return
    case 'EMP_002':
      // La cédula viene de la autenticación de Valeri: no se le pide escribirla de nuevo.
      await borrarSesion(tel)
      await enviarTexto(tel, TXT.docNotInQueos)
      return
    case 'VAL_007':
      await guardarSesion(tel, { ...s, state: 'AWAITING_EVIDENCE' })
      await enviarTexto(tel, TXT.imageInvalid)
      return
    default:
      if (r.status === 0 || r.status >= 500) {
        await guardarSesion(tel, { ...s, state: 'AWAITING_REASON' })
        await enviarMotivos(tel, TXT.retryLater)
        return
      }
      console.error(`[queos] error de integración: status ${r.status} ${codigo ?? ''} ${String(r.data?.message ?? '').slice(0, 200)}`)
      await borrarSesion(tel)
      await enviarTexto(tel, TXT.failed)
  }
}

// ── Flujo conversacional (igual que lib/flow.mjs de la Lambda) ─────────────

async function atender(m: MensajeMeta): Promise<void> {
  const tel = m.from
  const s = await leerSesion(tel)
  if (!s) return

  // "No, más tarde" en cualquier punto cancela el cierre en curso.
  if (s.state !== 'AWAITING_DECISION' && m.type === 'button' && decision(m) === 'NO') {
    await cancelarCierre(tel, s)
    await enviarTexto(tel, TXT.later)
    return
  }

  switch (s.state) {
    case 'AWAITING_DECISION': {
      // Transición: plantilla vieja con botones. La plantilla nueva es solo informativa y el cierre
      // se inicia desde el menú de Valeri ("Cierre de jornada"). En ambos casos se usa la cédula
      // con la que el empleado se autenticó; nunca se le pide escribirla.
      const d = decision(m)
      if (d === 'NO') return enviarTexto(tel, TXT.later)
      if (d !== 'YES') return
      const cedula = await cedulaAutenticada?.(tel)
      if (!cedula) return enviarTexto(tel, TXT.needsAuth)
      const ts = Number(m.timestamp) * 1000
      await guardarSesion(tel, {
        ...s,
        state: 'AWAITING_REASON',
        identificationNumber: cedula,
        confirmedAt: isoLocal(Number.isFinite(ts) && ts > 0 ? ts : Date.now(), config.queos.zona),
        conversationId: `wa-${m.id}`.slice(0, 100),
      })
      return enviarMotivos(tel, TXT.askReason)
    }
    case 'AWAITING_DOCUMENT': {
      const doc = documentoDe(m)
      if (!doc) return enviarTexto(tel, TXT.askDocumentAgain)
      if (s.queosIdentificationNumber && s.queosIdentificationNumber !== doc) {
        console.warn(`[queos] documento escrito distinto al enviado por QUEOS (${oculto(tel)})`)
      }
      await guardarSesion(tel, { ...s, state: 'AWAITING_REASON', identificationNumber: doc })
      return enviarMotivos(tel, TXT.askReason)
    }
    case 'AWAITING_REASON': {
      const motivo = motivoDe(m)
      if (!motivo) return enviarMotivos(tel, TXT.askReasonAgain)
      if (motivo === 'MARK_ERROR') {
        await guardarSesion(tel, { ...s, state: 'AWAITING_EVIDENCE', reason: motivo })
        return enviarTexto(tel, TXT.askEvidence)
      }
      return cerrar(tel, { ...s, reason: motivo })
    }
    case 'AWAITING_EVIDENCE': {
      const media = imagenDe(m)
      if (media) {
        let evidencia
        try {
          evidencia = await descargarImagen(media.id)
        } catch (error) {
          console.error('[queos] no se pudo descargar la captura:', error instanceof Error ? error.message : error)
          return enviarTexto(tel, TXT.evidenceFail)
        }
        return cerrar(tel, { ...s, reason: 'MARK_ERROR' }, evidencia)
      }
      if (m.type === 'text' && /^no\b/.test(norm(m.text?.body))) return cerrar(tel, { ...s, reason: 'MARK_ERROR' })
      return enviarTexto(tel, TXT.askEvidenceAgain)
    }
  }
}

// ── Cierre de jornada desde el menú de Valeri ──────────────────────────────

/**
 * Cómo obtener la cédula del empleado autenticado (la registra app.ts con obtenerRegistro).
 * Se inyecta para no crear una dependencia circular queos -> registros -> ...
 */
let cedulaAutenticada: ((waId: string) => Promise<string | undefined>) | undefined
export function usarCedulaAutenticada(fn: (waId: string) => Promise<string | undefined>): void {
  cedulaAutenticada = fn
}

export type InicioCierre = 'iniciado' | 'no_configurado' | 'error'

/**
 * Opción "Cierre de jornada" del menú (empleado YA autenticado). Crea o reemplaza la sesión de QUEOS
 * directamente en "motivo" con la cédula de la autenticación, la hora de ahora como confirmedAt,
 * y envía los botones de motivo. Desde aquí el enrutador del webhook atiende el resto del cierre.
 */
export async function iniciarCierreJornada(waId: string, cedula: string): Promise<InicioCierre> {
  if (!queosConfigurado()) return 'no_configurado'
  try {
    const previa = await leerSesion(waId)
    await guardarSesion(waId, {
      ...(previa ?? {}),
      state: 'AWAITING_REASON',
      identificationNumber: cedula,
      reason: undefined,
      confirmedAt: isoLocal(Date.now(), config.queos.zona),
      conversationId: `wa-menu-${waId.slice(-4)}-${Date.now()}`.slice(0, 100),
    })
    if (previa?.queosIdentificationNumber && previa.queosIdentificationNumber !== cedula) {
      console.warn(`[queos] la cédula autenticada no coincide con la del aviso de QUEOS (${oculto(waId)})`)
    }
    await enviarMotivos(waId, TXT.askReason)
    console.log(`[queos] cierre de jornada iniciado desde el menú por ${oculto(waId)}`)
    return 'iniciado'
  } catch (error) {
    console.error(`[queos] no se pudo iniciar el cierre de ${oculto(waId)}:`, error instanceof Error ? error.message : error)
    return 'error'
  }
}

// ── Cola por número: los mensajes de un mismo empleado se atienden en orden ─

const colas = new Map<string, Promise<void>>()

function enCola(tel: string, tarea: () => Promise<void>): void {
  const actual = (colas.get(tel) ?? Promise.resolve())
    .then(tarea)
    .catch((error) => console.error(`[queos] error atendiendo a ${oculto(tel)}:`, error instanceof Error ? error.message : error))
  colas.set(tel, actual)
  void actual.finally(() => {
    if (colas.get(tel) === actual) colas.delete(tel)
  })
}

// ── Enrutador del webhook ───────────────────────────────────────────────────

function firmaValida(req: IncomingMessage & { body?: unknown; rawBody?: unknown }, secreto: string): boolean {
  const h = req.headers['x-hub-signature-256']
  const firma = Array.isArray(h) ? h[0] : h
  if (!firma) return false
  const crudo = typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody) ? req.rawBody : JSON.stringify(req.body)
  const esperada = 'sha256=' + createHmac('sha256', secreto).update(crudo).digest('hex')
  const a = Buffer.from(firma)
  const b = Buffer.from(esperada)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Separa los mensajes de QUEOS de un webhook de Meta ya parseado. Quita del cuerpo los de QUEOS
 * (para que BuilderBot no los vea) y los devuelve. Exportada para las pruebas.
 */
export async function separarMensajesQueos(body: any): Promise<MensajeMeta[]> {
  const deQueos: MensajeMeta[] = []
  for (const entrada of body?.entry ?? []) {
    for (const cambio of entrada?.changes ?? []) {
      const valor = cambio?.value
      if (!Array.isArray(valor?.messages) || !valor.messages.length) continue
      const quedan: MensajeMeta[] = []
      for (const m of valor.messages as MensajeMeta[]) {
        let dueno: 'queos' | 'valeri' = 'valeri'
        try {
          if (m?.from && m?.id) dueno = await duenoDe(m)
        } catch (error) {
          console.error('[queos] no se pudo leer la sesión, sigue Valeri:', error instanceof Error ? error.message : error)
        }
        if (dueno === 'queos') deQueos.push(m)
        else quedan.push(m)
      }
      valor.messages = quedan
    }
  }
  return deQueos
}

type Siguiente = () => void
type Middleware = (req: IncomingMessage & { body?: any }, res: ServerResponse, next: Siguiente) => void

/**
 * Middleware para el servidor del provider de Meta. Se registra después de createBot (el body ya
 * viene parseado) y ANTES de los demás middlewares de app.ts.
 */
export function enrutadorQueos(): Middleware {
  return (req, _res, next) => {
    if (req.method !== 'POST' || !(req.url ?? '').startsWith('/webhook') || !req.body || typeof req.body !== 'object') return next()
    // Con App Secret, un webhook con firma inválida no se toca: el provider lo rechaza con 401.
    if (config.meta.appSecret && !firmaValida(req, config.meta.appSecret)) return next()

    separarMensajesQueos(req.body)
      .then((mensajes) => {
        for (const m of mensajes) {
          console.log(`[queos] mensaje ${m.type} de ${oculto(m.from)} -> cierre de jornada`)
          enCola(m.from, async () => {
            if (await primeraVez(m.id)) await atender(m)
          })
        }
      })
      .catch((error) => console.error('[queos] error en el enrutador:', error instanceof Error ? error.message : error))
      .finally(next)
  }
}
