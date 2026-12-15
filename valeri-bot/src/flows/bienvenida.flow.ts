import { addKeyword, EVENTS, MemoryDB } from '@builderbot/bot'
import type { MetaProvider } from '@builderbot/provider-meta'
import { enviarFormulario, leerCalendario, leerFormulario } from '../formulario'
import { MSG } from '../mensajes'
import { enviarMenu } from '../menu'
import { atenderCalendario, atenderOtraConsulta, atenderResumen, atenderSeleccion, esSeleccionConocida, leerOtraConsulta } from '../opciones'
import { leerBotonResumen } from '../solicitud'
import { guardarRegistro, obtenerRegistro, revocarRegistro } from '../registros'
import { buscarActivo, validarLinea } from '../autenticador'
import { consumirCierrePorInactividad, enModoManual, estadoAgente, finalizarSesion } from '../sesiones'
import { agenteDisponiblePara, agentePruebaDisponiblePara, agenteVialConfigurado } from '../agente'
import { atenderConAgente, salirModoAgente } from '../modo-agente'
import { esBoton, formatearCedula, formatearTelefono } from '../validadores'
import { confirmacionFlow } from './registro.flow'
import { config } from '../config'
import { atenderAutenticacion } from '../registro-otp'
import { opcionHabilitada, refrescarGobernanza } from '../gobernanza'

/**
 * Punto de entrada: todo mensaje que no responde a una pregunta en curso.
 *
 * Usuario YA autorizado (está en data/registros.json):
 *  - si eligió algo de una lista (menú, año, mes) -> opciones.ts lo atiende; luego menú,
 *    salvo que se haya enviado otra lista (años o meses) que el usuario debe responder;
 *  - si eligió una fecha en el calendario de vacaciones -> se valida y se muestra el resumen;
 *  - si tocó un botón del resumen de vacaciones -> Confirmar / Editar fecha / Cancelar (opciones.ts);
 *  - si tocó un botón de "¿otra consulta?" -> Sí: menú; No, finalizar: despedida y fin
 *    de la sesión (sin menú); Hablar con agente: opción 5 del menú;
 *  - cualquier otro mensaje -> menú principal (sin saludo).
 *
 * Usuario NO autorizado:
 *  - si el mensaje es la respuesta de la ventana -> se validan los datos y se pasa a la confirmación;
 *  - en cualquier otro caso -> mensaje con saludo y botón que abre la ventana.
 */
export const bienvenidaFlow = addKeyword<MetaProvider, MemoryDB>(EVENTS.WELCOME).addAction(
  async (ctx, { provider, state, flowDynamic, gotoFlow }) => {
    console.log(`[bienvenida] mensaje entrante de ******${(ctx.from ?? '').slice(-4)}`)

    // Conversación con un asesor humano (JAN): el bot ya registró el mensaje y NO responde nada
    // (ni menú, ni autenticación, ni agente de IA). La atiende el asesor desde JAN.
    if (await enModoManual(ctx.from)) {
      console.log(`[bienvenida] ******${(ctx.from ?? '').slice(-4)} está con un asesor: el bot no responde`)
      return
    }

    // La sesión anterior se cerró por inactividad: se empieza de cero. El registro
    // (contacts/users) es permanente, así que un empleado ya validado va directo al menú.
    if (consumirCierrePorInactividad(ctx.from)) await state.clear()

    // ── Puerta de entrada con el autenticador OTP (CADA mensaje, cualquier persona) ──
    // Con el CO (user_id de Meta) se consulta Validar_linea:
    //   false -> va directo al autenticador (se borra cualquier registro local);
    //   true  -> sigue al menú sin autenticarse. Si Valeri aún no lo tiene registrado, se confirma
    //            que esté "Activo" (Validar_linea también responde true a quien solo se identificó sin
    //            validar el código) y se toma de ahí su cédula para el menú.
    // No aplica mientras está a mitad de la autenticación (formulario, empresa o código).
    let registro = await obtenerRegistro(ctx.from)
    const enAutenticacion = Boolean(state.get('otpPaso')) || Boolean((ctx as { nfm_reply?: unknown }).nfm_reply)
    if (config.validacion.modo === 'otp' && !enAutenticacion) {
      const existe = await validarLinea(ctx.from)
      if (existe === false && registro) {
        console.log(`[otp] Validar_linea=false: ******${(ctx.from ?? '').slice(-4)} va al autenticador`)
        await revocarRegistro(ctx.from).catch(() => undefined)
        registro = undefined
      }
      const activo = existe === true && !registro ? await buscarActivo(ctx.from) : undefined
      if (activo) {
        try {
          await guardarRegistro(ctx.from, { cedula: activo.cedula, telefono: activo.telefono, confirmadoEn: new Date().toISOString() }, 'BUK')
          registro = await obtenerRegistro(ctx.from)
          console.log(`[otp] ******${(ctx.from ?? '').slice(-4)} ya estaba Activo en el autenticador: entra sin código`)
        } catch (error) {
          console.error('[otp] no se pudo registrar al usuario activo:', error instanceof Error ? error.message : error)
        }
      }
    }

    // ── Usuario autorizado: menú ───────────────────────────────────────────
    if (registro) {
      // ── Modo agente de IA ("Hablar con agente") ──────────────────────────
      const estado = await estadoAgente(ctx.from)
      if (estado?.agentMode) {
        const c = ctx as unknown as { id_list_reply?: string; title_button_reply?: string; nfm_reply?: unknown; body?: string }
        const interactivo = Boolean(c.id_list_reply || c.title_button_reply || c.nfm_reply)
        const texto = String(c.body ?? '').trim()
        const pideMenu = !interactivo && ['menú', 'menu', 'salir', 'volver'].some((p) => esBoton(texto, p))
        const esVial = estado.tipoAgente === 'vial'
        const esPrueba = estado.tipoAgente === 'prueba'
        // Si en el portal se deshabilitó la habilidad (mantenimiento), quien ya estaba dentro sale al menú.
        await refrescarGobernanza()
        const habilitada = opcionHabilitada(esPrueba ? 'menu_agente_prueba' : esVial ? 'novedades_viales' : 'agente')
        const disponible =
          habilitada && (esPrueba ? agentePruebaDisponiblePara(ctx.from) : esVial ? agenteVialConfigurado() : agenteDisponiblePara(ctx.from))
        const nombreOpcion = esPrueba ? 'Agente de prueba' : esVial ? 'Novedades viales' : 'Hablar con agente'
        if (!habilitada && !pideMenu) await flowDynamic(MSG.opcionEnMantenimiento(nombreOpcion))
        if (pideMenu || !disponible) {
          await salirModoAgente(ctx.from, pideMenu ? 'usuario' : 'agente_no_disponible')
          if (pideMenu) await flowDynamic(esPrueba ? MSG.prueba.salida : esVial ? MSG.vial.salida : MSG.agente.salida)
          await enviarMenu(provider, ctx.from)
          return
        }
        if (interactivo) {
          // Eligió algo de una lista, un botón o una ventana: sale del agente y se atiende como siempre.
          await salirModoAgente(ctx.from, 'interaccion')
        } else if (!texto || texto.startsWith('_event_')) {
          await flowDynamic(MSG.agente.soloTexto)
          return
        } else {
          // Sin await: la cola propia del agente mantiene el orden y el flujo no queda bloqueado.
          void atenderConAgente(ctx.from, texto, provider)
          return
        }
      }

      // Respuesta del calendario de fecha de inicio de vacaciones (ventana).
      const calendario = leerCalendario(ctx)
      if (calendario !== undefined) {
        await atenderCalendario(calendario, ctx.from, provider, async (texto) => {
          await flowDynamic(texto)
        })
        return
      }

      const tituloBoton = (ctx as unknown as { title_button_reply?: string }).title_button_reply

      // Botones del resumen de la solicitud de vacaciones: [Confirmar] [Editar fecha] [Cancelar].
      const resumen = leerBotonResumen(tituloBoton)
      if (resumen) {
        console.log(`[solicitud] botón "${resumen}" de ******${(ctx.from ?? '').slice(-4)}`)
        await atenderResumen(resumen, ctx.from, provider, async (texto) => {
          await flowDynamic(texto)
        })
        return
      }

      // Botones de "¿Deseas realizar otra consulta?" (llegan por título, no por id).
      const otra = leerOtraConsulta(tituloBoton)
      if (otra) {
        console.log(`[otra-consulta] "${otra}" de ******${(ctx.from ?? '').slice(-4)}`)
        const siguiente = await atenderOtraConsulta(otra, ctx.from, provider, async (texto) => {
          await flowDynamic(texto)
        })
        if (siguiente === 'fin') {
          // "No, finalizar": se cierra la sesión (estado en memoria). El registro se conserva:
          // el próximo mensaje muestra el menú sin pedir datos otra vez.
          await state.clear()
          void finalizarSesion(ctx.from)
          return
        }
        if (siguiente === 'nada') return
        await enviarMenu(provider, ctx.from)
        return
      }

      const seleccion = (ctx as unknown as { id_list_reply?: string }).id_list_reply
      if (esSeleccionConocida(seleccion)) {
        console.log(`[menu] selección "${seleccion}" de ******${(ctx.from ?? '').slice(-4)}`)
        const siguiente = await atenderSeleccion(seleccion, ctx.from, provider, async (texto) => {
          await flowDynamic(texto)
        })
        // "nada": ya se envió otra lista (años o meses) que el usuario debe responder.
        if (siguiente === 'nada') return
      }
      await enviarMenu(provider, ctx.from)
      return
    }

    // ── Usuario sin registrar con el autenticador OTP: empresa y código ────
    if (config.validacion.modo === 'otp' && (await atenderAutenticacion(ctx, { provider, state, flowDynamic: (t) => flowDynamic(t) }))) {
      return
    }

    // ── Usuario sin registrar: ventana de datos ────────────────────────────
    const datos = leerFormulario(ctx)

    if (datos === null) {
      await flowDynamic(MSG.datosNoValidos)
      await enviarFormulario(provider, ctx.from)
      return
    }

    if (datos) {
      await state.update({ cedula: datos.cedula, telefono: datos.telefono })
      await flowDynamic(MSG.resumenDatos(formatearCedula(datos.cedula), formatearTelefono(datos.telefono)))
      return gotoFlow(confirmacionFlow)
    }

    // El saludo va dentro del mensaje de la ventana (un solo mensaje).
    await enviarFormulario(provider, ctx.from)
  },
)
