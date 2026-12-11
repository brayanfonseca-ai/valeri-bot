/**
 * Registro con el Autenticador OTP (VALERI_VALIDACION=otp). Se llama desde bienvenida.flow.ts
 * para un número SIN registro, después de que confirmó sus datos (registro.flow.ts deja
 * otpPaso='empresa' y envía la lista de empresas).
 *
 *   otpPaso 'empresa': espera la fila de la lista -> post_indentificar -> post_autenticar_otp
 *   otpPaso 'codigo':  espera los 6 dígitos      -> post_validar_otp   -> registro + menú
 *
 * Devuelve true si atendió el mensaje (bienvenida no debe hacer nada más).
 * La autenticación vive SOLO en el autenticador (DynamoDB de la API): el código, los intentos y el
 * estado los maneja la API. Valeri no guarda ninguna traza propia del código.
 */
import type { MetaProvider } from '@builderbot/provider-meta'
import { empresaPorFila, enviarEmpresas, enviarOtp, horaCorta, identificar, validarOtp, venceCodigo } from './autenticador'
import { oculto } from './db'
import { MSG } from './mensajes'
import { enviarMenu } from './menu'
import { guardarRegistro } from './registros'
import { finalizarSesion, registrarIntento } from './sesiones'

type Estado = {
  get: <T = unknown>(k: string) => T
  update: (d: Record<string, unknown>) => Promise<void>
}
type Herramientas = { provider: MetaProvider; state: Estado; flowDynamic: (t: string) => Promise<void> }

const LIMPIAR = { cedula: undefined, telefono: undefined, empresa: undefined, otpPaso: undefined }

export async function atenderAutenticacion(ctx: unknown, h: Herramientas): Promise<boolean> {
  const c = ctx as { from?: string; body?: unknown; id_list_reply?: unknown; nfm_reply?: unknown }
  const waId = String(c.from ?? '')
  const paso = h.state.get<string | undefined>('otpPaso')
  if (!paso) return false

  // Volvió a llenar la ventana: se empieza de nuevo con los datos nuevos (lo atiende bienvenida).
  if (c.nfm_reply) {
    await h.state.update({ otpPaso: undefined, empresa: undefined })
    return false
  }

  const cedula = h.state.get<string | undefined>('cedula')
  const telefono = h.state.get<string | undefined>('telefono')
  if (!cedula || !telefono) {
    await h.state.update(LIMPIAR)
    return false
  }

  if (paso === 'empresa') return elegirEmpresa(waId, c.id_list_reply, { cedula, telefono }, h)
  if (paso === 'codigo') return digitarCodigo(waId, String(c.body ?? ''), { cedula, telefono }, h)
  return false
}

async function elegirEmpresa(waId: string, fila: unknown, d: { cedula: string; telefono: string }, h: Herramientas) {
  const empresa = empresaPorFila(fila)
  if (!empresa) {
    await h.flowDynamic(MSG.otp.usaLaLista)
    await enviarEmpresas(h.provider, waId)
    return true
  }
  console.log(`[otp] ${oculto(waId)} eligió empresa ${empresa.companyId}`)

  const id = await identificar(waId, { ...d, empresa: empresa.companyId })
  if (id.estado === 'error') {
    console.error(`[otp] identificar falló para ${oculto(waId)}: ${id.detalle}`)
    void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'ERROR', detalle: `otp identificar: ${id.detalle}`.slice(0, 300) })
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.errorValidacion)
    return true
  }
  if (id.estado === 'no_autorizado') {
    console.log(`[otp] ${oculto(waId)} no autorizado (${id.motivo})`)
    void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'NO_REGISTRADO', detalle: `otp: ${id.motivo} · empresa ${empresa.companyId}` })
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.noAutorizado)
    return true
  }
  if (id.estado === 'bloqueado') {
    void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'NO_REGISTRADO', detalle: 'otp: bloqueado' })
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.otp.bloqueado)
    return true
  }
  // Identificado en Athena ("Validado"): siempre se envía el OTP; solo post_validar_otp lo deja Activo.
  const envio = await enviarOtp(waId, d.telefono)
  if (envio.estado === 'en_curso') {
    // Hay un código vigente (por ejemplo, falló el anterior): se espera a que venza para pedir otro.
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.otp.esperarCodigo(envio.vence ? horaCorta(envio.vence) : undefined))
    void finalizarSesion(waId)
    return true
  }
  if (envio.estado === 'bloqueado') {
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.otp.bloqueado)
    return true
  }
  if (envio.estado === 'error') {
    console.error(`[otp] no se pudo enviar el código a ${oculto(waId)}: ${envio.detalle}`)
    void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'ERROR', detalle: `otp envio: ${envio.detalle}`.slice(0, 300) })
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.otp.errorEnvio)
    return true
  }
  await h.state.update({ otpPaso: 'codigo', empresa: empresa.companyId })
  console.log(`[otp] código enviado a ${oculto(waId)}`)
  await h.flowDynamic(MSG.otp.codigoEnviado)
  return true
}

async function digitarCodigo(waId: string, texto: string, d: { cedula: string; telefono: string }, h: Herramientas) {
  const codigo = texto.replace(/\s+/g, '')
  if (!/^\d{6}$/.test(codigo)) {
    await h.flowDynamic(MSG.otp.codigoFormato)
    return true
  }
  const r = await validarOtp(waId, codigo)
  if (r.estado === 'aprobado') return aprobar(waId, d, h)
  await h.state.update(LIMPIAR)
  if (r.estado === 'incorrecto') {
    // Código incorrecto: se cierra la sesión y debe empezar de nuevo. El nuevo código se puede pedir
    // cuando venza el actual (la API responde OTP_EN_CURSO mientras tanto).
    console.log(`[otp] código incorrecto de ${oculto(waId)}: se cierra la sesión`)
    const vence = venceCodigo(waId)
    await h.flowDynamic(MSG.otp.codigoIncorrecto(vence ? horaCorta(vence) : undefined))
    void finalizarSesion(waId)
    return true
  }
  if (r.estado === 'vencido') {
    await h.flowDynamic(MSG.otp.codigoVencido)
  } else if (r.estado === 'bloqueado') {
    void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'NO_REGISTRADO', detalle: 'otp: bloqueado por intentos' })
    await h.flowDynamic(MSG.otp.bloqueado)
  } else {
    console.error(`[otp] validar código falló para ${oculto(waId)}: ${r.detalle}`)
    await h.flowDynamic(MSG.errorValidacion)
  }
  return true
}

/** Código correcto (o la API ya lo tenía activo): mismo registro que el flujo actual + menú. */
async function aprobar(waId: string, d: { cedula: string; telefono: string }, h: Herramientas) {
  try {
    await guardarRegistro(waId, { cedula: d.cedula, telefono: d.telefono, confirmadoEn: new Date().toISOString() }, 'BUK')
  } catch (error) {
    console.error(`[otp] no se pudo guardar el registro de ${oculto(waId)}:`, error instanceof Error ? error.message : error)
    await h.state.update(LIMPIAR)
    await h.flowDynamic(MSG.errorValidacion)
    return true
  }
  void registrarIntento(waId, { documento: d.cedula, telefono: d.telefono, resultado: 'AUTORIZADO', detalle: 'otp' })
  await h.state.update(LIMPIAR)
  console.log(`[otp] autorizado ${oculto(waId)}`)
  await h.flowDynamic(MSG.autorizado)
  await enviarMenu(h.provider, waId)
  return true
}

