/**
 * Configuración de Valeri. Se lee una sola vez de process.env
 * (cargado con `node --env-file=.env`) y se valida al arrancar.
 */

function requerida(nombre: string): string {
  const valor = process.env[nombre]?.trim()
  if (!valor) {
    throw new Error(`Falta la variable de entorno ${nombre}. Revisa el archivo .env (ver .env.example).`)
  }
  return valor
}

export type ModoValidacion = 'bd' | 'abierta' | 'etl' | 'otp'

function leerModoValidacion(): ModoValidacion {
  // Método oficial: Autenticador OTP (APIs). Por defecto se usa si su configuración está completa;
  // "bd", "abierta" y "etl" quedan solo como respaldo explícito.
  const otpListo = Boolean(process.env.OTP_API_BASE?.trim() && process.env.OTP_BOT_TOKEN?.trim())
  const valor = process.env.VALERI_VALIDACION?.trim().toLowerCase() || (otpListo ? 'otp' : 'bd')
  if (valor !== 'bd' && valor !== 'abierta' && valor !== 'etl' && valor !== 'otp') {
    throw new Error(`VALERI_VALIDACION debe ser "bd", "abierta", "etl" u "otp" (llegó "${valor}").`)
  }
  if (valor === 'otp' && !(process.env.OTP_API_BASE?.trim() && process.env.OTP_BOT_TOKEN?.trim())) {
    throw new Error('VALERI_VALIDACION=otp necesita OTP_API_BASE y OTP_BOT_TOKEN en el .env.')
  }
  return valor
}

export const config = {
  port: Number(process.env.PORT ?? 3010),
  meta: {
    jwtToken: requerida('META_JWT_TOKEN'),
    numberId: requerida('META_NUMBER_ID'),
    verifyToken: requerida('META_VERIFY_TOKEN'),
    version: process.env.META_VERSION?.trim() || 'v26.0',
    /** Si se define, el provider rechaza (401) webhooks sin firma X-Hub-Signature-256 válida. */
    appSecret: process.env.META_APP_SECRET?.trim() || undefined,
  },
  validacion: {
    /**
     * "bd" (tabla users de valeri_bot: documento Y teléfono deben coincidir),
     * "abierta" (pruebas: todos autorizados) o "etl" (consulta el endpoint de ETL).
     */
    modo: leerModoValidacion(),
    etlUrl: process.env.ETL_VALIDACION_URL?.trim() || undefined,
  },
  /**
   * Agente de IA de AWS (Bedrock AgentCore) para "Hablar con agente". Ver docs/guia-integracion-app.md.
   * La credencial (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY) la lee el SDK directamente del entorno.
   */
  agente: {
    arn: process.env.AGENTE_ARN?.trim() || undefined,
    region: process.env.AGENTE_REGION?.trim() || 'us-east-2',
    /**
     * Punto de conexión (endpoint) del harness que se invoca. Por defecto "produccion": así los cambios
     * que se hacen en el agente (DEFAULT) no llegan a WhatsApp hasta que se mueve "produccion" a la nueva versión.
     * Vacío explícito (AGENTE_QUALIFIER=) = DEFAULT.
     */
    qualifier: process.env.AGENTE_QUALIFIER === undefined ? 'produccion' : process.env.AGENTE_QUALIFIER.trim() || undefined,
    /** Tabla DynamoDB del control de identidad. Vacía = sin control (ver `abiertoSinControl`). */
    tablaSesiones: process.env.AGENTE_TABLA_SESIONES?.trim() || undefined,
    timeoutMs: Number(process.env.AGENTE_TIMEOUT_MS ?? 90000),
    /** Sin tabla, solo se abre a todos con esta bandera explícita (NO recomendado: permite suplantación). */
    abiertoSinControl: process.env.AGENTE_PERMITIR_SIN_CONTROL?.trim() === 'true',
    /** wa_id que pueden usar el agente aunque esté cerrado (pruebas). */
    numerosPrueba: (process.env.AGENTE_NUMEROS_PRUEBA ?? '')
      .split(',')
      .map((n) => n.replace(/\D/g, ''))
      .filter(Boolean),
    credencial: Boolean(process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim()),
  },
  /**
   * Agente de novedades viales (opción "Novedades viales" del menú). Es OTRO agente de AgentCore, independiente
   * del de RR. HH.: no recibe cédula ni datos personales, solo la fecha/hora y el texto del colaborador.
   * Vacío = la opción sigue "en desarrollo". Ver docs/NOVEDADES_VIALES.md y aws/novedades-viales/.
   */
  vial: {
    arn: process.env.VIAL_AGENTE_ARN?.trim() || undefined,
    qualifier: process.env.VIAL_AGENTE_QUALIFIER === undefined ? 'produccion' : process.env.VIAL_AGENTE_QUALIFIER.trim() || undefined,
  },
  /**
   * Agente de prueba (opción "Agente de prueba" del menú). Tercer agente de AgentCore, igual que el vial:
   * no recibe cédula ni datos personales. Solo lo ven los wa_id de PRUEBA_AGENTE_NUMEROS (57XXXXXXXXXX, separados
   * por coma). Sin PRUEBA_AGENTE_ARN o sin números, la opción no aparece. Misma credencial AWS y región que los otros.
   */
  prueba: {
    arn: process.env.PRUEBA_AGENTE_ARN?.trim() || undefined,
    qualifier: process.env.PRUEBA_AGENTE_QUALIFIER === undefined ? 'produccion' : process.env.PRUEBA_AGENTE_QUALIFIER.trim() || undefined,
    numeros: (process.env.PRUEBA_AGENTE_NUMEROS ?? '')
      .split(',')
      .map((n) => n.replace(/\D/g, ''))
      .filter(Boolean),
  },
  /**
   * QUEOS: cierre de jornada por WhatsApp (src/queos.ts). Las plantillas las sigue enviando el stack de
   * AWS `valeri-queos-whatsapp`; Valeri atiende las respuestas. Vacío QUEOS_TABLA = apagado (todo va a Valeri).
   * Usa la misma credencial de AWS del agente.
   */
  queos: {
    tabla: process.env.QUEOS_TABLA?.trim() || undefined,
    region: process.env.QUEOS_REGION?.trim() || process.env.AGENTE_REGION?.trim() || 'us-east-2',
    baseUrl: (process.env.QUEOS_BASE_URL?.trim() || '').replace(/\/+$/, '') || undefined,
    /** API key que QUEOS entregó a Valeri para POST /api/queo/attendance/valeri/close (header x-api-key). */
    apiKey: process.env.QUEOS_API_KEY?.trim() || undefined,
    /** Zona de confirmedAt. */
    zona: process.env.QUEOS_ZONA?.trim() || '-05:00',
    /** Minutos sin actividad tras los cuales un cierre a medias se cancela y el chat vuelve a Valeri. */
    inactividadMin: Number(process.env.QUEOS_INACTIVIDAD_MIN ?? 30),
  },
  /**
   * Autenticador OTP (tv-qa-api-autenticador-otp_v2). Solo se usa con VALERI_VALIDACION=otp.
   * Ver src/autenticador.ts. Las rutas POST usan el bearer del bot (<bot_id>.<credencial>).
   */
  otp: {
    /** Base de las rutas, sin "/" final. Ej. https://xxxx.execute-api.us-east-2.amazonaws.com/qa/v1 */
    baseUrl: (process.env.OTP_API_BASE?.trim() || '').replace(/\/+$/, '') || undefined,
    botToken: process.env.OTP_BOT_TOKEN?.trim() || undefined,
    /** bot_id: la parte antes del primer "." del bearer, salvo que se defina OTP_BOT_ID. */
    botId: process.env.OTP_BOT_ID?.trim() || process.env.OTP_BOT_TOKEN?.trim().split('.')[0] || undefined,
    timeoutMs: Number(process.env.OTP_TIMEOUT_MS ?? 30000),
    /**
     * Bearer administrativo de GET /data (opcional). Con él, quien ya está "Activo" en el autenticador
     * entra directo al menú aunque Valeri no lo tenga registrado (Validar_linea no devuelve estado ni cédula).
     */
    adminToken: process.env.OTP_ADMIN_TOKEN?.trim() || undefined,
  },
  /** Control de sesiones (base valeri_bot). */
  sesion: {
    /** Minutos sin actividad para cerrar una sesión (TIMEOUT) y avisar al empleado. Igual que Paula: 10. */
    timeoutMin: Number(process.env.VALERI_SESION_TIMEOUT_MIN ?? 10),
  },
  /** API de ETL hacia Buk (API Gateway). Autenticación: cabecera x-api-key. */
  etl: {
    baseUrl: (process.env.ETL_BASE_URL?.trim() || '').replace(/\/+$/, '') || undefined,
    apiKey: process.env.ETL_TOKEN?.trim() || undefined,
    /** El extracto puede tardar: ETL retrocede hasta 12 meses y sube el PDF a S3. */
    timeoutMs: Number(process.env.ETL_TIMEOUT_MS ?? 60000),
    /**
     * Solicitud de vacaciones (POST). Ruta relativa a ETL_BASE_URL, por ejemplo "/vacaciones".
     * VACÍA = ETL aún no la publica: el bot arma la solicitud pero NO la envía.
     */
    rutaSolicitudVacaciones: process.env.ETL_SOLICITUD_VACACIONES_RUTA?.trim() || undefined,
  },
  /** Valores fijos del cuerpo de la solicitud de vacaciones (modelo de Buk POST /vacations). */
  solicitudVacaciones: {
    /** Tipo de vacaciones. Siempre "legales" por ahora. */
    tipo: process.env.VACACIONES_TIPO?.trim() || 'legales',
    /**
     * percent_day de Buk: porcentaje de la jornada (100 = día completo, 50 = medio día).
     * NO es la cantidad de días: los días salen de start_date y end_date.
     */
    porcentajeDia: Number(process.env.VACACIONES_PERCENT_DAY ?? 100),
    /** workday_stage de Buk: "full_working_day" = jornada completa. */
    jornada: process.env.VACACIONES_WORKDAY_STAGE?.trim() || 'full_working_day',
  },
  /**
   * Calendario para elegir la fecha de inicio de vacaciones (meta/calendario.flow.json).
   * Opcional: si no está definido o Meta rechaza el envío, se usan las listas año -> mes -> día.
   */
  flowCalendario: {
    id: process.env.META_FLOW_CALENDARIO_ID?.trim() || undefined,
    pantalla: 'FECHA_INICIO',
  },
  /**
   * Portal de gobierno de agentes: decide qué opciones del menú están habilitadas.
   * Sin PORTAL_API_URL el bot funciona como antes (todas las opciones). Ver src/gobernanza.ts.
   */
  portal: {
    baseUrl: (process.env.PORTAL_API_URL?.trim() || '').replace(/\/+$/, '') || undefined,
    agente: process.env.PORTAL_AGENTE_CODE?.trim() || 'valeri',
    /** Cada cuánto se refresca el estado de las habilidades (segundos). */
    refrescoSeg: Number(process.env.PORTAL_REFRESCO_SEG ?? 20),
    timeoutMs: Number(process.env.PORTAL_TIMEOUT_MS ?? 5000),
  },
  flowRegistro: {
    id: requerida('META_FLOW_ID'),
    /** Mientras el flow esté en borrador se envía con mode: 'draft'. */
    borrador: process.env.META_FLOW_DRAFT?.trim() !== 'false',
    pantalla: 'REGISTRO',
  },
} as const
