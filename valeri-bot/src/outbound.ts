/**
 * Cola de salida de los mensajes del asesor (atención humana desde JAN).
 *
 * JAN inserta el mensaje en `messages` (role 'advisor', delivery_status 'PENDING') y una fila en
 * `outbound_messages` (status 'PENDING'). Este worker, cada 3 s:
 *   1. Toma filas PENDING (sin next_attempt_at o ya vencido) con FOR UPDATE SKIP LOCKED y las pasa a SENDING.
 *      Una fila SENDING con la reserva vencida (el bot se cayó a mitad del envío) se vuelve a tomar.
 *   2. Envía el texto por la Graph API de Meta, directo (igual que queos.ts). NO pasa por
 *      provider.sendMessageMeta: ese método está envuelto en app.ts (envolverSaliente) y registraría
 *      el mensaje otra vez en `messages`, que JAN ya creó.
 *   3. Éxito: outbound SENT + sent_at; messages.delivery_status = 'SENT' y external_message_id (wamid).
 *      Error: attempts + 1 y reintento con espera creciente; al 5.º intento fallido, FAILED
 *      (y messages.delivery_status = 'FAILED').
 *
 * Un fallo (base, Meta, red) se registra en el log y NUNCA tumba el proceso. Un solo ciclo a la vez
 * por proceso; entre procesos lo garantiza SKIP LOCKED.
 */
import { config } from './config'
import { oculto, prisma } from './db'

const INTERVALO_MS = 3000
const LOTE = 10
const MAX_INTENTOS = 5
/** Reserva de una fila SENDING: si pasa este tiempo sin terminar, se considera abandonada. */
const RESERVA_SEG = 120
/** Espera antes del reintento n (1..4) tras un fallo, en segundos. */
const ESPERA_SEG = [15, 45, 120, 300]
const TIMEOUT_META_MS = 10_000

interface Pendiente {
  id: string
  session_id: string
  wa_id: string
  message_id: string | null
  kind: string
  content: string
  attempts: number
}

let timer: NodeJS.Timeout | undefined
let cicloEnCurso: Promise<void> | undefined

async function tomarLote(): Promise<Pendiente[]> {
  return prisma.$queryRaw<Pendiente[]>`
    UPDATE "outbound_messages" SET "status" = 'SENDING',
      "next_attempt_at" = now() + (${RESERVA_SEG} * interval '1 second')
    WHERE "id" IN (
      SELECT "id" FROM "outbound_messages"
      WHERE ("status" = 'PENDING' AND ("next_attempt_at" IS NULL OR "next_attempt_at" <= now()))
         OR ("status" = 'SENDING' AND "next_attempt_at" IS NOT NULL AND "next_attempt_at" <= now())
      ORDER BY "created_at"
      LIMIT ${LOTE}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "session_id", "wa_id", "message_id", "kind", "content", "attempts"`
}

/** Envía un texto por Meta. Devuelve el wamid (si Meta lo entrega) o lanza un error. */
async function enviarPorMeta(waId: string, texto: string): Promise<string | null> {
  const r = await fetch(`https://graph.facebook.com/${config.meta.version}/${config.meta.numberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.meta.jwtToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: waId,
      type: 'text',
      text: { body: texto },
    }),
    signal: AbortSignal.timeout(TIMEOUT_META_MS),
  })
  const cuerpo = (await r.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { code?: number; message?: string } }
  if (!r.ok) throw new Error(`Meta HTTP ${r.status}${cuerpo.error?.code ? ` código ${cuerpo.error.code}` : ''}: ${cuerpo.error?.message ?? ''}`.trim())
  return cuerpo.messages?.[0]?.id ?? null
}

async function marcarEnviado(p: Pendiente, wamid: string | null): Promise<void> {
  const ops = [
    prisma.$executeRaw`UPDATE "outbound_messages" SET "status" = 'SENT', "sent_at" = now(), "last_error" = NULL, "next_attempt_at" = NULL WHERE "id" = ${p.id}`,
  ]
  if (p.message_id) {
    ops.push(
      prisma.$executeRaw`UPDATE "messages" SET "delivery_status" = 'SENT', "external_message_id" = COALESCE(${wamid}, "external_message_id") WHERE "id" = ${p.message_id}`,
    )
  }
  await prisma.$transaction(ops)
}

async function marcarFallo(p: Pendiente, error: unknown): Promise<void> {
  const intentos = p.attempts + 1
  const detalle = (error instanceof Error ? error.message : String(error)).slice(0, 500)
  if (intentos >= MAX_INTENTOS) {
    const ops = [
      prisma.$executeRaw`UPDATE "outbound_messages" SET "status" = 'FAILED', "attempts" = ${intentos}, "last_error" = ${detalle}, "next_attempt_at" = NULL WHERE "id" = ${p.id}`,
    ]
    if (p.message_id) ops.push(prisma.$executeRaw`UPDATE "messages" SET "delivery_status" = 'FAILED' WHERE "id" = ${p.message_id}`)
    await prisma.$transaction(ops)
    console.error(`[outbound] mensaje a ${oculto(p.wa_id)} FALLÓ definitivamente tras ${intentos} intentos: ${detalle}`)
    return
  }
  const espera = ESPERA_SEG[Math.min(intentos, ESPERA_SEG.length) - 1]
  await prisma.$executeRaw`UPDATE "outbound_messages" SET "status" = 'PENDING', "attempts" = ${intentos}, "last_error" = ${detalle}, "next_attempt_at" = now() + (${espera} * interval '1 second') WHERE "id" = ${p.id}`
  console.warn(`[outbound] envío a ${oculto(p.wa_id)} falló (intento ${intentos}/${MAX_INTENTOS}, reintento en ${espera} s): ${detalle}`)
}

/** Devuelve a PENDING (sin gastar un intento) un mensaje que no se intentó en este ciclo. */
async function liberar(p: Pendiente): Promise<void> {
  await prisma.$executeRaw`UPDATE "outbound_messages" SET "status" = 'PENDING', "next_attempt_at" = NULL WHERE "id" = ${p.id}`
}

async function ciclo(): Promise<void> {
  const lote = await tomarLote()
  // Si un mensaje a una persona falla, los siguientes a la misma persona esperan: así no se invierte el orden.
  const conFallo = new Set<string>()
  for (const p of lote) {
    try {
      if (conFallo.has(p.wa_id)) {
        await liberar(p)
        continue
      }
      let wamid: string | null = null
      try {
        wamid = await enviarPorMeta(p.wa_id, p.content)
      } catch (error) {
        conFallo.add(p.wa_id)
        await marcarFallo(p, error)
        continue
      }
      await marcarEnviado(p, wamid)
      console.log(`[outbound] mensaje del asesor enviado a ${oculto(p.wa_id)}`)
    } catch (error) {
      // Falla de la base después de hablar con Meta: se deja en el log (la reserva vence y se reintenta).
      console.error(`[outbound] error de base de datos con el mensaje ${p.id}:`, error instanceof Error ? error.message : error)
    }
  }
}

/** Arranca el worker (una sola vez por proceso). Devuelve la función que lo detiene y espera el ciclo en curso. */
export function iniciarColaSalientes(): () => Promise<void> {
  if (timer) return detenerColaSalientes
  timer = setInterval(() => {
    if (cicloEnCurso) return // nunca dos ciclos a la vez
    cicloEnCurso = ciclo()
      .catch((error) => console.error('[outbound] error en el ciclo:', error instanceof Error ? error.message : error))
      .finally(() => {
        cicloEnCurso = undefined
      })
  }, INTERVALO_MS)
  console.log(`[outbound] cola de mensajes del asesor: activa (cada ${INTERVALO_MS / 1000} s)`)
  return detenerColaSalientes
}

/** Detiene el worker y espera (sin cortar) al ciclo que esté enviando. */
export async function detenerColaSalientes(): Promise<void> {
  if (timer) clearInterval(timer)
  timer = undefined
  await cicloEnCurso
}
