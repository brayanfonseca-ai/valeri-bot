/**
 * Genera el flujo completo de Valeri para el editor "Desarrollo" de JAN (solo entorno local de pruebas).
 *
 *   npx tsx database/prisma/build-flujo-valeri.ts
 *
 * Escribe database/flujos/valeri-flujo-completo.json (versionable). Los textos salen de
 * valeri-bot/src/mensajes.ts y menu.ts; la guía guias-usuario/guia-usuario-whatsapp-Valeri.md describe la secuencia.
 * NO contiene ids reales de Meta ni secretos: los ids son marcadores «PENDIENTE» y los tokens son solo NOMBRES de variable.
 * La posición de cada nodo se calcula aquí (columnas por etapa) usando la misma geometría del editor.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FlowConn, FlowDef, FlowNode, NODE_W, NodeData, NodeType, nodeHeight, validate } from '../../apps/frontend/src/app/features/desarrollo/flow-model';

const PITCH = 290; // separación horizontal entre columnas
const X = (col: number) => 60 + col * PITCH;

const nodes: FlowNode[] = [];
const conns: FlowConn[] = [];
const byId = new Map<string, FlowNode>();

function mk(id: string, type: NodeType, col: number, y: number, etiqueta: string, data: NodeData): FlowNode {
  const n: FlowNode = { id, type, x: X(col), y, data: { etiqueta, ...data } };
  nodes.push(n);
  byId.set(id, n);
  return n;
}
function link(from: string, out: string, to: string) {
  if (!byId.has(from) || !byId.has(to)) throw new Error(`Conexión inválida ${from} -> ${to}`);
  conns.push({ id: `c_${from}_${out.replace(':', '_')}`, from, out, to });
}
/** id de opción -> código de habilidad REAL en JAN (copia de HABILIDAD_DE_OPCION de valeri-bot/src/gobernanza.ts). 'menu_agente_prueba' (agente_prueba) no existe en el portal: queda sin vincular. */
const HABILIDAD_DE_OPCION: Record<string, string> = {
  comprobante: 'comprobante_pago', dias_vacaciones: 'saldo_vacaciones', solicitar_vacaciones: 'solicitar_vacaciones', certificado: 'certificado_laboral',
  agente: 'hablar_agente_rrhh', novedades_viales: 'novedades_viales', cierre_jornada: 'cierre_jornada', agente_humano: 'escalar_asesor',
};
const opt = (id: string, title: string, desc?: string, restringida?: boolean) => ({ id, title, ...(desc ? { desc } : {}), ...(restringida ? { restringida } : {}), ...(HABILIDAD_DE_OPCION[id] ? { skillCode: HABILIDAD_DE_OPCION[id] } : {}) });

// ───────────────────────── Textos (tal cual en mensajes.ts del bot) ─────────────────────────
const T = {
  bienvenida: ['¡Hola! Soy Valeri 👋', '', 'Soy la asistente de Transportes Vigía. Te ayudo con tus extractos de pago, vacaciones y certificados laborales.', '', 'Antes de empezar necesito verificar tu identidad. Solo lo haremos esta vez.', 'Toca el botón e ingresa tu cédula y tu número celular.'].join('\n'),
  datosNoValidos: ['No pude reconocer esos datos 🤔', '• La cédula debe tener solo números, entre 5 y 15 dígitos.', '• El celular debe tener 10 dígitos (puedes escribirlo con o sin +57).', 'Vuelve a ingresarlos, por favor.'].join('\n'),
  resumenDatos: ['📋 *Revisa tus datos:*', '', '• Cédula: *{{cedula}}*', '• Celular registrado: *{{celular}}*', '', '¿Estás seguro de que estos son tus datos?'].join('\n'),
  corregir: 'Sin problema, volvamos a ingresarlos ✍️',
  empresa: '¡Gracias! Ahora elige la *empresa* en la que trabajas:',
  codigoEnviado: ['📲 Te enviamos un *código de verificación de 6 dígitos* por WhatsApp al celular registrado.', 'Escríbelo aquí para continuar. Vence en *5 minutos*.'].join('\n'),
  autorizado: '✅ ¡Listo! Verifiqué tu identidad. Desde ahora puedes usar el menú cada vez que me escribas.',
  noAutorizado: ['Lo siento mucho 😔 no encontré un registro con la cédula y el celular que ingresaste, así que por ahora no puedes utilizar los servicios de Valeri.', '', 'Te invitamos a *actualizar tus datos en Buk* y a comunicarte con el área de *Gestión Humana* para que te ayuden a validarlos.', '', 'Cuando estén actualizados, escríbeme de nuevo y con gusto te ayudo. 🙌'].join('\n'),
  errorValidacion: ['Tuve un problema para verificar tu información en este momento 🙏', 'Por favor intenta de nuevo en unos minutos.'].join('\n'),
  codigoIncorrecto: ['❌ El código no es correcto. Por seguridad cerré la sesión.', 'Puedes volver a intentarlo a partir de las *HH:MM* (hora en que vence el código): escríbeme y te enviaré un código nuevo.'].join('\n'),
  codigoVencido: '⌛ El código venció. Escríbeme de nuevo para enviarte uno nuevo.',
  bloqueado: ['🔒 Por seguridad bloqueamos la verificación de este número después de varios intentos fallidos.', 'Comunícate con el área de *Gestión Humana* para desbloquearla.'].join('\n'),
  menu: '📋 *Menú principal*\n¿En qué te puedo ayudar hoy? 😊\nElige una opción del menú:',
  errorConsulta: ['Tuve un problema para consultar tu información en este momento 🙏', 'Por favor intenta de nuevo en unos minutos.'].join('\n'),
  otraConsulta: '¿Deseas realizar otra consulta? 😊',
  despedida: ['¡Gracias por usar Valeri! 👋', 'Cuando necesites algo más, escríbeme y con gusto te ayudo.'].join('\n'),
  sesionCerrada: ['Tu sesión ha sido finalizada por inactividad ⏳', 'Cuando quieras continuar, escríbeme nuevamente y con gusto te ayudo. 👋'].join('\n'),
  agenteSaludo: ['Hola, soy Valeri 🤖', 'Escríbeme con tus palabras lo que necesitas: tus días de vacaciones, tu comprobante de pago o tu certificado laboral.', '', 'Para volver al menú escribe *menú*.', '_Esta conversación queda registrada para mejorar el servicio y atender tus solicitudes._'].join('\n'),
  vialSaludo: ['🛣️ *Novedades viales*', 'Escríbeme tu ruta, por ejemplo *"de Bogotá a Medellín"*, o un lugar, como *"La Línea"* o *"Honda"*.', 'También puedes pedir *"novedades de Colombia"* o de un departamento, como *"novedades en Antioquia"*.', 'Te cuento cierres, pasos restringidos, accidentes y restricciones de carga vigentes en la ruta principal.', '', 'Para volver al menú escribe *menú*.'].join('\n'),
  pruebaSaludo: '🧪 Estás hablando con el agente de prueba. Escribe tu consulta. Para volver al menú escribe *menú*.',
  asesor: ['👤 ¡Con gusto! Te estamos comunicando con uno de nuestros asesores.', '', 'Un miembro de nuestro equipo retomará tu conversación por este mismo chat tan pronto esté disponible.', '', '🕗 *Horario de atención:* lunes a viernes, de 8:00 a. m. a 5:00 p. m.', '', '*Te informamos cordialmente que los días festivos no se atienden solicitudes con el asesor.*', '', 'Si escribes fuera de este horario, no te preocupes: tu mensaje queda registrado y te responderemos apenas iniciemos labores. ¡Gracias por tu paciencia! 🙌'].join('\n'),
};

// ───────────────────────── 4. OPCIONES (se arma primero: define el pasillo central) ─────────────────────────
interface Branch { key: string; titulo: string; texto: string; ids: string[]; }
const branches: Branch[] = [];
const frames: { branch: Branch; col0: number; top: number }[] = [];
let cursor = 110; // las ramas empiezan debajo del título de la etapa
const body = (h: number, y0: number) => y0 + h + 30;
function startBranch(key: string, titulo: string, texto: string, bodyH: number) {
  const top = cursor;
  const y0 = top + 90;
  const b: Branch = { key, titulo, texto, ids: [] };
  branches.push(b);
  frames.push({ branch: b, col0: 14, top });
  cursor = body(bodyH, y0) + 30;
  return y0;
}
const add = (b: Branch, id: string) => { b.ids.push(id); };
const C = (k: number) => 14 + k; // columna k de la etapa Opciones

// 4.1 Comprobante de pago
{
  const y0 = startBranch('comp', '4.1 Comprobante de pago', 'Año (actual y 2 anteriores) → mes → consulta al ETL → PDF. Si ese mes no está liquidado, lo avisa. Las listas paginan con «Más meses ➡️» y terminan en «🏠 Menú principal».', 234);
  const b = branches[branches.length - 1];
  mk('comp_anio', 'menu', C(0), y0, 'Elegir año', { titulo: '📄 *Comprobante de pago*\n¿De qué año necesitas tu comprobante de pago?', boton: 'Ver años', variable: 'anio', options: [opt('a2026', '2026', 'Comprobantes de este año'), opt('a2025', '2025', 'Comprobantes de este año'), opt('a2024', '2024', 'Comprobantes de este año')] });
  mk('comp_mes', 'menu', C(1), y0, 'Elegir mes', { titulo: 'Elige el mes de *{{anio}}*:', boton: 'Ver meses', variable: 'mes', options: [opt('m3', 'Marzo'), opt('m2', 'Febrero'), opt('m1', 'Enero'), opt('m12', 'Diciembre')] });
  mk('comp_buscando', 'mensaje', C(2), y0, 'Buscando comprobante', { texto: '⏳ Estoy buscando tu comprobante de pago de *{{mes}} {{anio}}*, dame un momento...' });
  mk('comp_etl', 'servicio', C(3), y0, 'ETL: comprobante', { servicio: 'ETL · comprobante de pago', ruta: 'GET /comprobante/{cédula}/{año}/{mes}', variableSalida: 'comprobante', ejemplo: 'Comprobante_de_pago.pdf', apiKeyVar: 'ETL_TOKEN' });
  mk('comp_pdf', 'documento', C(4), y0, 'Enviar PDF', { archivo: 'Comprobante_de_pago_{{anio}}-{{mes}}.pdf', texto: '📄 Tu comprobante de pago de *{{mes}} {{anio}}*.' });
  mk('comp_noenc', 'mensaje', C(4), y0 + 130, 'Comprobante no encontrado', { texto: ['No encontré tu comprobante de pago de *{{mes}} {{anio}}* 🔎', 'Es posible que ese mes aún no esté liquidado. Prueba con otro mes o comunícate con *Recursos Humanos*.'].join('\n') });
  ['comp_anio', 'comp_mes', 'comp_buscando', 'comp_etl', 'comp_pdf', 'comp_noenc'].forEach((i) => add(b, i));
}
// 4.2 Días de vacaciones
{
  const y0 = startBranch('dias', '4.2 Días de vacaciones', 'Consulta el saldo con la cédula verificada. No pide ningún dato al usuario.', 152);
  const b = branches[branches.length - 1];
  mk('dias_buscando', 'mensaje', C(0), y0, 'Consultando días', { texto: '⏳ Estoy consultando tus días de vacaciones...' });
  mk('dias_etl', 'servicio', C(1), y0, 'ETL: días pendientes', { servicio: 'ETL · días de vacaciones', ruta: 'GET /vacaciones/{cédula}', variableSalida: 'dias_vacaciones', ejemplo: '12', apiKeyVar: 'ETL_TOKEN' });
  mk('dias_resultado', 'mensaje', C(2), y0, 'Mostrar días', { texto: '🌴 Tienes *{{dias_vacaciones}} días* de vacaciones pendientes por disfrutar.' });
  ['dias_buscando', 'dias_etl', 'dias_resultado'].forEach((i) => add(b, i));
}
// 4.3 Solicitar vacaciones
{
  const y0 = startBranch('sol', '4.3 Solicitar vacaciones', 'Saldo → cuántos días → fecha de inicio (calendario; domingos y festivos bloqueados) → resumen → Confirmar / Editar fecha / Cancelar. Buk valida y devuelve fin y regreso.', 364);
  const b = branches[branches.length - 1];
  mk('sol_saldo', 'servicio', C(0), y0, 'ETL: saldo de vacaciones', { servicio: 'ETL · saldo de vacaciones', ruta: 'GET /vacaciones/{cédula}', variableSalida: 'saldo', ejemplo: '12', apiKeyVar: 'ETL_TOKEN' });
  mk('sol_cond', 'condicion', C(1), y0, '¿Saldo en cero?', { campo: 'saldo', operador: 'igual', valor: '0' });
  mk('sol_dias', 'menu', C(2), y0, 'Cuántos días', { titulo: '🏖️ *Solicitar vacaciones*\nTienes *{{saldo}} días* disponibles para disfrutar.\n¿Cuántos días quieres solicitar?', boton: 'Ver días', variable: 'dias', options: [opt('d1', '1 día', 'Días hábiles'), opt('d2', '2 días', 'Días hábiles'), opt('d3', '3 días', 'Días hábiles'), opt('d4', '4 días', 'Días hábiles'), opt('d5', '5 días', 'Días hábiles')] });
  mk('sol_sindias', 'mensaje', C(2), y0 + 260, 'Sin días disponibles', { texto: ['Por ahora no tienes días de vacaciones disponibles para solicitar 🌴', 'Si crees que hay un error, comunícate con *Recursos Humanos*.'].join('\n') });
  mk('sol_fecha', 'fecha', C(3), y0, 'Fecha de inicio', { texto: '📅 *Fecha de inicio*\nVas a solicitar *{{dias}}* de vacaciones.\nToca el botón y elige en el calendario el día en que inicias.', boton: 'Elegir fecha', variable: 'fecha_inicio', reglas: 'Desde hoy hasta 1 año adelante; domingos y festivos bloqueados' });
  mk('sol_resumen', 'menu', C(4), y0, 'Revisar solicitud', { titulo: ['📋 *Revisa tu solicitud de vacaciones:*', '', '• Días hábiles a solicitar: *{{dias}}*', '• Fecha de inicio: *{{fecha_inicio}}*', '', '_Los domingos y festivos no se cuentan como días de vacaciones._', '', '¿Confirmas tu solicitud?'].join('\n'), boton: '', options: [opt('confirmar', 'Confirmar'), opt('editar', 'Editar fecha'), opt('cancelar', 'Cancelar')] });
  mk('sol_registrar', 'servicio', C(5), y0, 'ETL → Buk: registrar', { servicio: 'ETL → Buk · registrar vacaciones', ruta: 'POST ETL_SOLICITUD_VACACIONES_RUTA', variableSalida: 'solicitud_vacaciones', ejemplo: 'registrada', apiKeyVar: 'ETL_TOKEN' });
  mk('sol_ok', 'mensaje', C(6), y0, 'Solicitud exitosa', { texto: ['✅ *¡Tu solicitud de vacaciones ha sido exitosa!*', '', '• Días hábiles: *{{dias}}*', '• Inicias: *{{fecha_inicio}}*', '• Días calendario, fecha en que terminas y regreso: los datos que devuelve Buk'].join('\n') });
  mk('sol_rechazo', 'mensaje', C(6), y0 + 130, 'Buk no la aceptó', { texto: ['❌ Buk no aceptó tu solicitud de vacaciones.', '', 'No se registró nada. Puedes intentarlo con otra fecha o comunicarte con *Recursos Humanos*.'].join('\n') });
  mk('sol_cancelada', 'mensaje', C(5), y0 + 190, 'Solicitud cancelada', { texto: 'Listo, cancelé la solicitud. No se envió nada a Recursos Humanos.' });
  ['sol_saldo', 'sol_cond', 'sol_dias', 'sol_sindias', 'sol_fecha', 'sol_resumen', 'sol_registrar', 'sol_ok', 'sol_rechazo', 'sol_cancelada'].forEach((i) => add(b, i));
}
// 4.4 Certificado laboral
{
  const y0 = startBranch('cert', '4.4 Certificado laboral', 'Genera el PDF del certificado (sin salario) con datos de Buk vía ETL. No pide ningún dato.', 234);
  const b = branches[branches.length - 1];
  mk('cert_generando', 'mensaje', C(0), y0, 'Generando certificado', { texto: '⏳ Estoy generando tu certificado laboral, dame un momento...' });
  mk('cert_etl', 'servicio', C(1), y0, 'ETL: certificado', { servicio: 'ETL · certificado laboral', ruta: 'GET /certificado/{cédula}', variableSalida: 'certificado', ejemplo: 'Certificado_laboral.pdf', apiKeyVar: 'ETL_TOKEN' });
  mk('cert_pdf', 'documento', C(2), y0, 'Enviar PDF', { archivo: 'Certificado_laboral.pdf', texto: '📄 Tu certificado laboral de Transportes Vigía.' });
  mk('cert_sindatos', 'mensaje', C(2), y0 + 130, 'Faltan datos en Buk', { texto: ['No pude generar tu certificado laboral: no encontré tu información en Buk o faltan algunos de tus datos (cargo, fecha de ingreso o tipo de contrato) 📋', 'Por favor comunícate con *Recursos Humanos*.'].join('\n') });
  ['cert_generando', 'cert_etl', 'cert_pdf', 'cert_sindatos'].forEach((i) => add(b, i));
}
// Pasillo horizontal libre entre 4.4 y 4.5: por aquí entra el cable de «Menú principal» y sale el «Sí» de varios nodos
const yCorredor = cursor + 40;
cursor += 110;
// 4.5 Hablar con agente
{
  const y0 = startBranch('agente', '4.5 Hablar con agente', 'Chat libre con el agente IA. Solo texto. Escribe «menú», «salir» o «volver» para salir.', 104);
  mk('agente', 'agente_ia', C(0), y0, 'Agente de Valeri (RR. HH.)', { harnessArn: 'arn:aws:bedrock-agentcore:<REGION>:<CUENTA>:runtime/<PENDIENTE_AGENTE_RRHH>', qualifier: '', saludo: T.agenteSaludo, salida: 'Listo, salimos de la conversación con Valeri 👋' });
  add(branches[branches.length - 1], 'agente');
}
// 4.6 Novedades viales
{
  const y0 = startBranch('vial', '4.6 Novedades viales', 'Agente IA de rutas. Pide ruta, lugar o departamento. Solo texto. «menú» para volver.', 104);
  mk('vial', 'agente_ia', C(0), y0, 'Agente de novedades viales', { harnessArn: 'arn:aws:bedrock-agentcore:<REGION>:<CUENTA>:runtime/<PENDIENTE_AGENTE_VIAL>', qualifier: '', saludo: T.vialSaludo, salida: 'Listo, salimos de Novedades viales 👋' });
  add(branches[branches.length - 1], 'vial');
}
// 4.7 Agente de prueba
{
  const y0 = startBranch('prueba', '4.7 Agente de prueba', 'Fila visible SOLO para números autorizados (PRUEBA_AGENTE_NUMEROS) y con ARN configurado.', 104);
  mk('prueba', 'agente_ia', C(0), y0, 'Agente de prueba', { harnessArn: 'arn:aws:bedrock-agentcore:<REGION>:<CUENTA>:runtime/<PENDIENTE_AGENTE_PRUEBA>', qualifier: '', saludo: T.pruebaSaludo, salida: 'Listo, salimos del agente de prueba 👋' });
  add(branches[branches.length - 1], 'prueba');
}
// 4.8 Cierre de jornada
{
  const y0 = startBranch('cierre', '4.8 Cierre de jornada', 'Motivo → (si fue error: captura de pantalla opcional, o escribir NO) → QUEOS cierra la jornada. «menú» o «cancelar» sale; a ~30 min se cancela solo. Usa la cédula verificada.', 404);
  const b = branches[branches.length - 1];
  mk('cj_motivo', 'menu', C(0), y0, '¿Por qué no marcaste?', { titulo: '¿Por qué no marcaste tu salida?', boton: '', variable: 'motivo', options: [opt('afan', 'Salí de afán'), opt('olvido', 'Se me olvidó'), opt('error', 'Error al marcar')] });
  mk('cj_captura', 'pregunta', C(1), y0 + 190, 'Captura del error (o NO)', { texto: 'Si tienes una captura del error, envíala ahora. Si no, escribe NO.', variable: 'captura', formato: '' });
  mk('cj_queos', 'servicio', C(2), y0, 'QUEOS: finalizar jornada', { servicio: 'QUEOS · finalizar jornada', ruta: 'POST /cierre-jornada (cédula, motivo, captura)', variableSalida: 'hora_cierre', ejemplo: '18:42', apiKeyVar: 'QUEOS_API_KEY' });
  mk('cj_ok', 'fin', C(3), y0, 'Jornada finalizada', { texto: 'Listo, tu jornada quedó finalizada a las {{hora_cierre}}.' });
  mk('cj_nodoc', 'fin', C(3), y0 + 150, 'Documento no está en QUEOS', { texto: 'No encontramos tu documento en QUEOS. Por favor marca tu salida directamente en QUEOS o comunícate con tu jefe inmediato.' });
  mk('cj_falla', 'fin', C(3), y0 + 300, 'No se pudo finalizar', { texto: 'No pudimos finalizar tu jornada por WhatsApp. Por favor márcala directamente en QUEOS.' });
  ['cj_motivo', 'cj_captura', 'cj_queos', 'cj_ok', 'cj_nodoc', 'cj_falla'].forEach((i) => add(b, i));
}
// 4.9 Hablar con un asesor
{
  const y0 = startBranch('asesor', '4.9 Hablar con un asesor', 'Desde aquí el bot guarda silencio: una persona atiende por el mismo chat y no hay cierre por inactividad.', 104);
  mk('asesor', 'escalar', C(0), y0, 'Derivar a un asesor', { texto: T.asesor, horario: 'Lunes a viernes, 8:00 a. m. a 5:00 p. m. (sin festivos)' });
  add(branches[branches.length - 1], 'asesor');
}
const opcionesBottom = cursor;

// ───────────────────────── Posiciones del resto (alineadas con el pasillo) ─────────────────────────
const Yc = yCorredor; // y del pasillo: entrada de «Menú principal» y salida «Sí» de varios nodos
const yE = Yc - 86; // fila de Entrada (la salida «Sí» del primer puerto queda justo en el pasillo)
const yA = Yc + 170; // fila principal de Autenticación

// 1. ENTRADA
mk('webhook', 'webhook', 0, yE, 'Webhook de WhatsApp', { path: '/webhook', verifyTokenVar: 'META_VERIFY_TOKEN', evento: 'Mensaje entrante de WhatsApp' });
mk('meta', 'meta', 1, yE, 'WhatsApp de Valeri', { nombreNumero: 'Valeri (Transportes Vigía)', phoneNumberId: '<PENDIENTE: Phone Number ID de Valeri>', wabaId: '<PENDIENTE: WABA ID de Valeri>', tokenVar: 'META_JWT_TOKEN' });
mk('cond_asesor', 'condicion', 2, yE, '¿Con asesor humano?', { campo: 'con_asesor', operador: 'igual', valor: 'si' });
mk('fin_silencio', 'fin', 3, yE + 200, 'Bot en silencio', { texto: '🔇 (Valeri no responde: la conversación sigue con un asesor desde JAN.)' });
mk('validar_linea', 'servicio', 3, yE, 'Autenticador: validar línea', { servicio: 'Autenticador OTP · Validar_linea', ruta: 'GET /validar-linea (user_id de Meta)', variableSalida: 'autenticado', ejemplo: 'no', apiKeyVar: 'OTP_BOT_TOKEN' });
mk('cond_aut', 'condicion', 4, yE, '¿Ya autenticado?', { campo: 'autenticado', operador: 'igual', valor: 'si' });

// 2. AUTENTICACIÓN
mk('aut_bienvenida', 'menu', 5, yA, 'Bienvenida + botón', { titulo: T.bienvenida, boton: '', variable: '', options: [opt('ingresar', 'Ingresar mis datos')] });
mk('aut_cedula', 'pregunta', 6, yA, 'Ventana: cédula', { texto: '🔐 *Verifica tu identidad*\nNúmero de cédula (solo números, sin puntos ni espacios).', variable: 'cedula', formato: 'cedula' });
mk('aut_celular', 'pregunta', 7, yA, 'Ventana: celular', { texto: 'Número celular registrado en la empresa (10 dígitos, con o sin +57). Ejemplo: 3001234567.', variable: 'celular', formato: 'celular' });
mk('aut_confirma', 'menu', 8, yA, 'Confirmar datos', { titulo: T.resumenDatos, boton: '', variable: '', options: [opt('si', 'Sí, correctos'), opt('no', 'No, corregir')] });
mk('aut_invalido', 'mensaje', 8, yA + 250, 'Datos no válidos', { texto: T.datosNoValidos });
mk('aut_corregir', 'mensaje', 9, yA + 300, 'Corregir datos', { texto: T.corregir });
mk('aut_empresa', 'menu', 9, yA, 'Elegir empresa', { titulo: T.empresa, boton: 'Elegir empresa', variable: 'empresa', options: ['PHARI S.A.S', 'Transportes Vigía', 'Phari Tech Services', 'Vigía Servicio Especial', 'Energika Solutions', 'Vilogic'].map((t, i) => opt('emp' + (i + 1), t)) });
mk('aut_identificar', 'servicio', 10, yA, 'Autenticador: identificar', { servicio: 'Autenticador OTP · identificar empleado', ruta: 'POST /identificar (cédula, celular, empresa)', variableSalida: 'empleado', ejemplo: 'registrado', apiKeyVar: 'OTP_BOT_TOKEN' });
mk('aut_noreg', 'fin', 11, yA + 250, 'No registrado → Gestión Humana', { texto: T.noAutorizado });
mk('aut_errval', 'fin', 11, yA + 400, 'Falla al verificar', { texto: T.errorValidacion });
mk('aut_otp', 'otp', 11, yA, 'Código OTP de 6 dígitos', { texto: T.codigoEnviado, digitos: '6', vencimientoMin: '5', maxIntentos: '3', servicioVar: 'OTP_BOT_TOKEN' });
mk('aut_ok', 'mensaje', 12, yA, 'Identidad verificada', { texto: T.autorizado });
mk('aut_incorrecto', 'fin', 12, yA + 150, 'Código incorrecto', { texto: T.codigoIncorrecto });
mk('aut_vencido', 'fin', 12, yA + 300, 'Código vencido', { texto: T.codigoVencido });
mk('aut_bloqueado', 'fin', 12, yA + 450, 'Verificación bloqueada', { texto: T.bloqueado });

// 3. MENÚ PRINCIPAL
mk('menu', 'menu', 13, Yc - 20, 'Menú principal', {
  titulo: T.menu, boton: 'Ver opciones', variable: '',
  options: [
    opt('comprobante', 'Comprobante de pago', 'Descarga tu comprobante de nómina en PDF'),
    opt('dias_vacaciones', 'Días de vacaciones', 'Consulta tus días pendientes por disfrutar'),
    opt('solicitar_vacaciones', 'Solicitar vacaciones', 'Pide tus días de descanso'),
    opt('certificado', 'Certificado laboral', 'Descarga tu certificado en PDF'),
    opt('agente', 'Hablar con agente', 'Pregúntale al agente lo que necesites en tus palabras'),
    opt('novedades_viales', 'Novedades viales', 'Cierres, accidentes y restricciones en tu ruta'),
    opt('menu_agente_prueba', 'Agente de prueba', 'Conversa con el agente de prueba', true),
    opt('cierre_jornada', 'Cierre de jornada', 'Finaliza tu jornada si no marcaste la salida'),
    opt('agente_humano', 'Hablar con un asesor', 'Te comunicamos con una persona de nuestro equipo'),
  ],
});

// 5. CIERRE
const xC = 22;
mk('err_consulta', 'mensaje', xC, yE - 260, 'Error de consulta', { texto: T.errorConsulta });
mk('otra', 'menu', xC + 1, yE, '¿Otra consulta?', { titulo: T.otraConsulta, boton: '', variable: '', options: [opt('si', 'Sí, gracias'), opt('fin', 'No, finalizar'), opt('agente', 'Hablar con agente')] });
mk('despedida', 'fin', xC + 2, yE, 'Despedida', { texto: T.despedida });
const yT = yE + 360;
mk('timer', 'temporizador', xC, yT, 'Inactividad (10 min)', { minutos: '10' });
mk('inact_aviso', 'mensaje', xC + 1, yT, 'Aviso de cierre', { texto: T.sesionCerrada });
mk('inact_fin', 'fin', xC + 2, yT, 'Sesión cerrada', { texto: 'Conversación cerrada por inactividad. Lo que quedó a medias se descarta; al volver a escribir, si ya estás verificado, vas directo al menú (sin código).' });

// ───────────────────────── Conexiones ─────────────────────────
link('webhook', 'out', 'meta'); link('meta', 'out', 'cond_asesor');
link('cond_asesor', 'si', 'fin_silencio'); link('cond_asesor', 'no', 'validar_linea');
link('validar_linea', 'ok', 'cond_aut'); link('validar_linea', 'sin_datos', 'cond_aut'); link('validar_linea', 'error', 'cond_aut');
link('cond_aut', 'si', 'menu'); link('cond_aut', 'no', 'aut_bienvenida');

link('aut_bienvenida', 'opt:ingresar', 'aut_cedula');
link('aut_cedula', 'out', 'aut_celular'); link('aut_cedula', 'invalido', 'aut_invalido');
link('aut_celular', 'out', 'aut_confirma'); link('aut_celular', 'invalido', 'aut_invalido');
link('aut_invalido', 'out', 'aut_cedula');
link('aut_confirma', 'opt:si', 'aut_empresa'); link('aut_confirma', 'opt:no', 'aut_corregir');
link('aut_corregir', 'out', 'aut_cedula');
for (let i = 1; i <= 6; i++) link('aut_empresa', 'opt:emp' + i, 'aut_identificar');
link('aut_identificar', 'ok', 'aut_otp'); link('aut_identificar', 'sin_datos', 'aut_noreg'); link('aut_identificar', 'error', 'aut_errval');
link('aut_otp', 'ok', 'aut_ok'); link('aut_otp', 'incorrecto', 'aut_incorrecto'); link('aut_otp', 'vencido', 'aut_vencido'); link('aut_otp', 'bloqueado', 'aut_bloqueado');
link('aut_ok', 'out', 'menu');

link('menu', 'opt:comprobante', 'comp_anio'); link('menu', 'opt:dias_vacaciones', 'dias_buscando'); link('menu', 'opt:solicitar_vacaciones', 'sol_saldo');
link('menu', 'opt:certificado', 'cert_generando'); link('menu', 'opt:agente', 'agente'); link('menu', 'opt:novedades_viales', 'vial');
link('menu', 'opt:menu_agente_prueba', 'prueba'); link('menu', 'opt:cierre_jornada', 'cj_motivo'); link('menu', 'opt:agente_humano', 'asesor');

for (const a of ['a2026', 'a2025', 'a2024']) link('comp_anio', 'opt:' + a, 'comp_mes');
for (const m of ['m3', 'm2', 'm1', 'm12']) link('comp_mes', 'opt:' + m, 'comp_buscando');
link('comp_buscando', 'out', 'comp_etl'); link('comp_etl', 'ok', 'comp_pdf'); link('comp_etl', 'sin_datos', 'comp_noenc'); link('comp_etl', 'error', 'err_consulta');
link('comp_pdf', 'out', 'otra'); link('comp_noenc', 'out', 'otra');

link('dias_buscando', 'out', 'dias_etl'); link('dias_etl', 'ok', 'dias_resultado'); link('dias_etl', 'sin_datos', 'err_consulta'); link('dias_etl', 'error', 'err_consulta');
link('dias_resultado', 'out', 'otra');

link('sol_saldo', 'ok', 'sol_cond'); link('sol_saldo', 'sin_datos', 'sol_sindias'); link('sol_saldo', 'error', 'err_consulta');
link('sol_cond', 'si', 'sol_sindias'); link('sol_cond', 'no', 'sol_dias');
for (let d = 1; d <= 5; d++) link('sol_dias', 'opt:d' + d, 'sol_fecha');
link('sol_fecha', 'out', 'sol_resumen');
link('sol_resumen', 'opt:confirmar', 'sol_registrar'); link('sol_resumen', 'opt:editar', 'sol_fecha'); link('sol_resumen', 'opt:cancelar', 'sol_cancelada');
link('sol_registrar', 'ok', 'sol_ok'); link('sol_registrar', 'sin_datos', 'sol_rechazo'); link('sol_registrar', 'error', 'err_consulta');
for (const i of ['sol_sindias', 'sol_ok', 'sol_rechazo', 'sol_cancelada']) link(i, 'out', 'otra');

link('cert_generando', 'out', 'cert_etl'); link('cert_etl', 'ok', 'cert_pdf'); link('cert_etl', 'sin_datos', 'cert_sindatos'); link('cert_etl', 'error', 'err_consulta');
link('cert_pdf', 'out', 'otra'); link('cert_sindatos', 'out', 'otra');

for (const a of ['agente', 'vial', 'prueba', 'asesor']) link(a, 'out', 'menu');

link('cj_motivo', 'opt:afan', 'cj_queos'); link('cj_motivo', 'opt:olvido', 'cj_queos'); link('cj_motivo', 'opt:error', 'cj_captura');
link('cj_captura', 'out', 'cj_queos');
link('cj_queos', 'ok', 'cj_ok'); link('cj_queos', 'sin_datos', 'cj_nodoc'); link('cj_queos', 'error', 'cj_falla');

link('err_consulta', 'out', 'otra');
link('otra', 'opt:si', 'menu'); link('otra', 'opt:fin', 'despedida'); link('otra', 'opt:agente', 'agente');
link('timer', 'vencio', 'inact_aviso'); link('inact_aviso', 'out', 'inact_fin');

// ───────────────────────── Notas / grupos (recuadros) ─────────────────────────
const box = (ids: string[], padTop: number, padSide: number, padBottom: number) => {
  const ns = ids.map((i) => byId.get(i)!);
  const x1 = Math.min(...ns.map((n) => n.x)) - padSide, x2 = Math.max(...ns.map((n) => n.x + NODE_W)) + padSide;
  const y1 = Math.min(...ns.map((n) => n.y)) - padTop, y2 = Math.max(...ns.map((n) => n.y + nodeHeight(n))) + padBottom;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};
const notas: FlowNode[] = [];
const nota = (id: string, r: { x: number; y: number; w: number; h: number }, titulo: string, texto: string, color: string) => {
  notas.push({ id, type: 'nota', x: r.x, y: r.y, data: { titulo, texto, color, ancho: String(Math.round(r.w)), alto: String(Math.round(r.h)) } });
};
const idsOf = (pred: (n: FlowNode) => boolean) => nodes.filter(pred).map((n) => n.id);
const colOf = (n: FlowNode) => Math.round((n.x - 60) / PITCH);
const inCols = (a: number, b: number) => idsOf((n) => colOf(n) >= a && colOf(n) <= b && !branches.some((br) => br.ids.includes(n.id)));

// Etapas: columnas de ancho completo (la de Opciones abarca todas las ramas)
const stage = (id: string, ids: string[], titulo: string, texto: string, color: string, top?: number, bottom?: number) => {
  const r = box(ids, 150, 30, 40);
  if (top !== undefined) { r.h += r.y - top; r.y = top; }
  if (bottom !== undefined) r.h = bottom - r.y;
  nota(id, r, titulo, texto, color);
};
const eIds = inCols(0, 4), aIds = inCols(5, 12), mIds = inCols(13, 13), cIds = inCols(22, 24);
stage('stage_entrada', eIds, '1 · ENTRADA', 'Meta avisa por el webhook cada vez que alguien escribe. Si la conversación está con un asesor, el bot no responde; si no, se consulta si el número ya fue verificado.', 'violeta');
stage('stage_auth', aIds, '2 · AUTENTICACIÓN', 'Solo la primera vez: cédula + celular → confirmar → empresa → código de 6 dígitos (vence en 5 min). Si falla varias veces se bloquea y ayuda Gestión Humana. Una cédula = un número de WhatsApp.', 'turquesa');
stage('stage_menu', mIds, '3 · MENÚ', 'Lista de opciones habilitadas en el portal. Cualquier texto suelto vuelve a mostrarlo.', 'ambar');
stage('stage_cierre', cIds, '5 · CIERRE', '«¿Otra consulta?», despedida e inactividad.', 'rojo');
{
  const all = branches.flatMap((b) => b.ids);
  const r = box(all, 0, 40, 0);
  r.y = 0; r.h = opcionesBottom + 10;
  nota('stage_opciones', r, '4 · OPCIONES', 'Una rama por opción del menú. Casi todas terminan en «¿Deseas realizar otra consulta?».', 'azul');
}
for (const b of branches) nota('grp_' + b.key, box(b.ids, 90, 20, 30), b.titulo, b.texto, 'verde');
nota('grp_otra', box(['otra', 'despedida', 'err_consulta'], 110, 20, 30), '¿Otra consulta?', 'Sí → menú · No → despedida · Hablar con agente → agente. Los errores de consulta también llegan aquí.', 'gris');
nota('grp_inact', box(['timer', 'inact_aviso', 'inact_fin'], 110, 20, 30), 'Inactividad', 'Si pasan ~10 min sin escribir (desde cualquier espera, menos con asesor), avisa y cierra. La verificación se conserva.', 'gris');

// Las notas van primero (quedan detrás): etapas, luego grupos
const ordered = [...notas.filter((n) => n.id.startsWith('stage_')), ...notas.filter((n) => !n.id.startsWith('stage_')), ...nodes];
const def: FlowDef = { nodes: ordered, connections: conns, view: { x: 10, y: 40 - (yE - 150) * 0.6, zoom: 0.6 } };

// ───────────────────────── Validación y salida ─────────────────────────
const issues = validate(def);
const errs = issues.filter((i) => i.level === 'error');
const json = JSON.stringify({ nombre: 'Valeri · flujo completo', estado: 'LISTO', definicion: def }, null, 2);
const bytes = Buffer.byteLength(json, 'utf8');
const out = join(dirname(__filename), '..', 'flujos', 'valeri-flujo-completo.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, json + '\n', 'utf8');
console.log(`Nodos: ${ordered.length} (${nodes.length} pasos + ${notas.length} notas) · Conexiones: ${conns.length} · ${(bytes / 1024).toFixed(1)} KB`);
console.log(`Validación: ${errs.length} error(es), ${issues.length - errs.length} aviso(s)`);
for (const i of issues) console.log(`  [${i.level}] ${i.text}`);
console.log('Escrito:', out);
if (errs.length || ordered.length > 200 || bytes > 512 * 1024) process.exit(1);
