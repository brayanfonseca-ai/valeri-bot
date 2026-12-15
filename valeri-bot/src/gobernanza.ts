import { config } from './config'

/**
 * Gobierno de opciones desde el portal (PhariTech · Portal de gobierno de agentes).
 *
 * Cada opción del menú está ligada a una HABILIDAD del agente en el portal. Si en el portal la
 * habilidad no está ACTIVA (Suspendida = ventana de mantenimiento, Borrador, Inactiva o Archivada),
 * o el agente completo está suspendido, la opción:
 *  - NO aparece en el menú,
 *  - no se puede abrir por ninguna vía (lista vieja, botón "Hablar con agente", calendario,
 *    resumen de vacaciones, herramienta del agente IA): responde "en mantenimiento",
 *  - y si alguien ya estaba dentro (modo agente), sale al menú en su siguiente mensaje.
 *
 * El estado se lee de GET {PORTAL_API_URL}/runtime/agents/{agente}/skills y se guarda en memoria;
 * se refresca cada PORTAL_REFRESCO_SEG. Si el portal no responde se mantiene el ÚLTIMO estado
 * conocido; si nunca respondió, todo queda habilitado (el bot no se cae por el portal).
 * Una opción cuya habilidad no existe en el portal no está gobernada: queda habilitada.
 */

/** Opción del menú (id de fila) -> código de la habilidad en el portal. */
export const HABILIDAD_DE_OPCION = {
  comprobante: 'comprobante_pago',
  dias_vacaciones: 'saldo_vacaciones',
  solicitar_vacaciones: 'solicitar_vacaciones',
  certificado: 'certificado_laboral',
  agente: 'hablar_agente_rrhh',
  novedades_viales: 'novedades_viales',
  menu_agente_prueba: 'agente_prueba',
  cierre_jornada: 'cierre_jornada',
  agente_humano: 'escalar_asesor',
} as const

export type OpcionGobernada = keyof typeof HABILIDAD_DE_OPCION

type Estado = { agenteHabilitado: boolean; habilidades: Map<string, boolean>; leidoEn: number }
let estado: Estado | null = null
let consultando: Promise<void> | null = null
let ultimoError = ''

export const gobernanzaActiva = () => Boolean(config.portal.baseUrl)

async function consultar(): Promise<void> {
  if (!config.portal.baseUrl) return
  const url = `${config.portal.baseUrl}/runtime/agents/${encodeURIComponent(config.portal.agente)}/skills`
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(config.portal.timeoutMs) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const body = (await r.json()) as { data?: { agent?: { enabled?: boolean }; skills?: { code: string; enabled: boolean }[] } }
    const anterior = estado
    estado = {
      agenteHabilitado: body.data?.agent?.enabled !== false,
      habilidades: new Map((body.data?.skills ?? []).map((s) => [s.code, s.enabled === true])),
      leidoEn: Date.now(),
    }
    if (ultimoError) console.log('[gobernanza] el portal volvió a responder')
    ultimoError = ''
    const cambios = describirCambios(anterior, estado)
    if (cambios) console.log(`[gobernanza] ${cambios}`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg !== ultimoError) console.error(`[gobernanza] no se pudo consultar el portal (${msg}); se mantiene el último estado conocido`)
    ultimoError = msg
  }
}

function describirCambios(antes: Estado | null, ahora: Estado): string {
  const partes: string[] = []
  if (!antes || antes.agenteHabilitado !== ahora.agenteHabilitado) partes.push(`agente ${ahora.agenteHabilitado ? 'HABILITADO' : 'DESHABILITADO'}`)
  for (const [op, cod] of Object.entries(HABILIDAD_DE_OPCION)) {
    const a = antes?.habilidades.get(cod)
    const b = ahora.habilidades.get(cod)
    if (!antes || a !== b) partes.push(`${op}=${b === undefined ? 'sin gobierno' : b ? 'on' : 'OFF'}`)
  }
  return partes.join(' · ')
}

/** Refresca si el estado está vencido. Se llama antes de enviar el menú y de atender una opción. */
export async function refrescarGobernanza(): Promise<void> {
  if (!gobernanzaActiva()) return
  if (estado && Date.now() - estado.leidoEn < config.portal.refrescoSeg * 1000) return
  consultando ??= consultar().finally(() => (consultando = null))
  await consultando
}

/** Arranca el refresco periódico (app.ts). */
export function iniciarGobernanza() {
  if (!gobernanzaActiva()) {
    console.log('[gobernanza] sin PORTAL_API_URL: todas las opciones habilitadas')
    return
  }
  console.log(`[gobernanza] opciones gobernadas por el portal: ${config.portal.baseUrl} (agente ${config.portal.agente})`)
  void consultar()
  setInterval(() => void consultar(), Math.max(5, config.portal.refrescoSeg) * 1000).unref()
}

/** ¿La opción del menú está habilitada ahora? (lectura en memoria, sin esperar al portal) */
export function opcionHabilitada(id: string): boolean {
  if (!estado) return true
  if (!estado.agenteHabilitado) return false
  const codigo = HABILIDAD_DE_OPCION[id as OpcionGobernada]
  if (!codigo) return true
  return estado.habilidades.get(codigo) ?? true
}
