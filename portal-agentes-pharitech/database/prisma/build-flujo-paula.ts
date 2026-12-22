/**
 * Genera el flujo completo de Paula para el editor "Desarrollo" de JAN (solo entorno local de pruebas).
 *
 *   npx tsx database/prisma/build-flujo-paula.ts
 *
 * Escribe database/flujos/paula-flujo-completo.json (versionable). Los textos salen de paula-bot/src/app.ts,
 * session-watchdog.ts, router-maps.ts y gobernanza.ts; la guía guias-usuario/guia-usuario-whatsapp-Paula.md
 * describe la secuencia. NO contiene ids reales de Meta ni secretos: los ids son marcadores «PENDIENTE» y los
 * tokens son solo NOMBRES de variable. La posición de cada nodo se calcula aquí (columnas por etapa) con la
 * misma geometría del editor y se comprueba que ningún nodo se pise ni quede dentro de un recuadro ajeno.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FlowConn, FlowDef, FlowNode, NODE_W, NodeData, NodeType, nodeHeight, validate } from '../../apps/frontend/src/app/features/desarrollo/flow-model';

const PITCH = 290; // separación horizontal entre columnas
const GAP = 40; // separación vertical mínima entre nodos de una misma columna
const X = (col: number) => 60 + col * PITCH;

const nodes: FlowNode[] = [];
const conns: FlowConn[] = [];
const byId = new Map<string, FlowNode>();
const colBottom = new Map<number, number>();
let branchIds: string[] = [];

/** Crea un nodo. Si la columna ya tiene un nodo a esa altura, lo baja (siempre quedan separados). */
function mk(id: string, type: NodeType, col: number, y: number, etiqueta: string, data: NodeData): FlowNode {
  if (byId.has(id)) throw new Error(`Id repetido: ${id}`);
  const n: FlowNode = { id, type, x: X(col), y, data: { etiqueta, ...data } };
  n.y = Math.max(y, (colBottom.get(col) ?? -1e9) + GAP);
  colBottom.set(col, n.y + nodeHeight(n));
  nodes.push(n);
  byId.set(id, n);
  branchIds.push(id);
  return n;
}
function link(from: string, out: string, to: string) {
  if (!byId.has(from) || !byId.has(to)) throw new Error(`Conexión inválida ${from} -> ${to}`);
  const id = `c_${from}_${out.replace(':', '_')}`;
  if (conns.some((c) => c.id === id)) throw new Error(`Conexión repetida ${id}`);
  conns.push({ id, from, out, to });
}
/** id de opción -> código de habilidad REAL en JAN (copia de HABILIDAD_DE_OPCION de paula-bot/src/gobernanza.ts). */
const HABILIDAD_DE_OPCION: Record<string, string> = {
  menu_1: 'extracto', rete_ica: 'certificado_ica', rete_fuente: 'certificado_retefuente', menu_3: 'pqr', menu_4: 'agente_ia', agente: 'agente_ia',
  menu_5: 'radicar_factura', menu_6: 'portal_aliados', agente_humano: 'escalar_asesor',
};
const opt = (id: string, title: string, desc?: string) => ({ id, title, ...(desc ? { desc } : {}), ...(HABILIDAD_DE_OPCION[id] ? { skillCode: HABILIDAD_DE_OPCION[id] } : {}) });

// ───────────────────────── Textos (tal cual en app.ts del bot) ─────────────────────────
const T = {
  noAutorizado: '🔒 No encontramos una autorización asociada a este número para ingresar al servicio.\n\nSi crees que es un error, puedo comunicarte con un asesor para ayudarte.',
  sinVincular: '👋 ¡Hola! Aún no tenemos tu usuario de WhatsApp vinculado con tus datos, por eso no puedo validarte automáticamente.\n\nNo te preocupes: puedo comunicarte con un asesor para completar tu registro ahora mismo.',
  variosPerfiles: '👥 Este número está asociado a varios perfiles.\n\nSelecciona con cuál deseas continuar:',
  confirmaPerfil: '🔎 Encontramos un perfil asociado a este número:\n\n*Nombre del perfil*\nNIT: 123456789\n\n¿Deseas continuar con este perfil?',
  noSoyYo: 'Entendido, no hay problema. 🙂\n\nPara validar la información asociada a tu número, te comunicaremos con uno de nuestros asesores.',
  saludo: '¡Hola, {{nombre}}! 👋\nSoy *Paula*, tu asistente. Es un gusto ayudarte.',
  politicaDoc: '📄 Antes de continuar, te compartimos nuestra *Política de Tratamiento de Datos Personales*.',
  politicaPide: 'Para usar nuestros servicios necesitamos tu autorización del tratamiento de datos personales conforme a la política adjunta. ¿La aceptas?',
  politicaOk: '✅ ¡Gracias! Registramos tu autorización. Ya puedes usar nuestros servicios.',
  politicaNo: 'Entendido. Sin la autorización del tratamiento de datos no podemos continuar con el servicio automático. Si tienes dudas, puedes hablar con uno de nuestros asesores.',
  menu: '📋 *Menú principal*\n¿En qué te puedo ayudar hoy? 😊\nElige una opción del menú:',
  mantenimientoAgente: 'Paula está en mantenimiento en este momento. Intenta más tarde.',
  anioExtracto: '📄 *Consulta de extractos*\n\n¿De qué año deseas el extracto?',
  periodo: '📅 Elige el período de {{anio}} que deseas consultar:',
  consultando: '⏳ Estoy consultando los registros del período solicitado.\nEn unos momentos te enviaré tu documento. 🤓',
  sinDocumento: '😕 No pudimos generar el documento.\n\n_(motivo que informa PhariTech, p. ej. «Su nit no se encuentra registrado»)_\n\nSi crees que es un error, comunícate con un asesor.',
  tardando: '⏳ Tu documento está tardando más de lo habitual. Apenas esté listo te lo enviaré.\n\n_(El reporte queda pendiente y se entrega cuando termine, incluso si el bot se reinicia.)_',
  tipoRetencion: '🧾 *Certificados de retención*\n\n¿Cuál deseas consultar?',
  pqr: 'Nuestro interés y compromiso, es mejorar tu experiencia de servicio todos los días. Te invitamos a radicar tu solicitud de manera sencilla a través del siguiente enlace.\n\nhttps://kawak.com.co/transportesvigia/pqrs/pqrs_index.php',
  masAlgo: '¿Deseas hacer algo más?',
  volverOAgente: '¿Deseas volver al menú o hablar con un agente?',
  agenteSaludo: '🤖 Te atiende nuestro *agente* de IA. Cuéntame qué necesitas y te ayudo.\n\nSi en algún momento prefieres que te atienda un *asesor* (una persona de nuestro equipo), escribe *asesor*.',
  agenteSalida: '👋 Listo, cierro el agente. Te dejo de nuevo en el menú.',
  factura: '🖼️ [Imagen: factura.jpeg, información de radicación]\n🧾 Aquí tienes la información para la *radicación de tu factura electrónica*.',
  aliadosLink: '🤝 *Portal de Aliados*\nIngresa al portal para registrarte y generar tu certificado de ingresos. Da clic en el siguiente enlace:\n\nhttps://portal-aliados.phari-tech.co/register',
  aliadosPasos: [
    '📝 *Paso a paso*', '',
    '*1. Formulario de registro*',
    '• *Nombre completo:* ingresa tus nombres y apellidos.',
    '• *Tipo de identificación:* selecciona el tipo de documento.',
    '• *Número de identificación:* ingresa el número de documento.',
    '• *Validar datos:* verifica que la información sea correcta.',
    '• *Teléfono móvil:* registra tu número de celular.',
    '• *Contraseña:* crea una contraseña segura.',
    '• *Términos y condiciones:* léelos y acéptalos.',
    '• *Crear cuenta:* haz clic en el botón para finalizar el registro.', '',
    '*2. Ingreso al portal*', 'Una vez creada la cuenta:',
    '• Ingresa al Portal de Aliados.', '• Digita tu usuario y contraseña.', '• Accede al menú principal.', '',
    '*3. Generación del certificado de ingresos*',
    '• *Seleccionar opción del menú:* haz clic en Certificado de Ingreso.',
    '• *Generar certificado:* selecciona la opción Generar Certificado.',
    '• *Tipo de certificado:* selecciona Certificado de Ingresos.',
    '• *Período de consulta:* selecciona el período que deseas consultar.',
    '• *Trimestre:* elige el trimestre correspondiente.',
    '• *Rango de fechas:* ingresa o selecciona la fecha inicial y final.',
    '• *Descargar certificado:* haz clic en Descargar certificado para obtener el documento.',
  ].join('\n'),
  asesor: '👤 ¡Con gusto! Te estamos comunicando con uno de nuestros asesores.\n\nUn miembro de nuestro equipo retomará tu conversación por este mismo chat tan pronto esté disponible.\n\n🕗 *Horario de atención:* lunes a viernes, de 8:00 a. m. a 5:00 p. m.\n\n*Te informamos cordialmente que los días festivos no se atienden solicitudes con el asesor.*\n\nSi escribes fuera de este horario, no te preocupes: tu mensaje queda registrado y te responderemos apenas iniciemos labores. ¡Gracias por tu paciencia! 🙌',
  asesorFin: 'Hemos finalizado tu atención con el asesor. 🙌\nSi necesitas algo más, escribe *Hola* para volver a hablar con Paula y ver el menú.\n\n_(Texto de ejemplo: el mensaje real lo define el equipo que atiende.)_',
  otra: '¿Deseas realizar otra consulta?',
  despedida: '¡Gracias por usar nuestros servicios! 🙌\nQue tengas un excelente día. 👋',
  salir: '¡Gracias por comunicarte con nosotros! 👋',
  inactividad: 'Tu sesión ha sido finalizada por inactividad. ⏳\nCuando quieras continuar, escríbeme nuevamente y con gusto te ayudo. 👋',
};
const opcionesAsesorSalir = [opt('agente_humano', 'Hablar con un asesor'), opt('salir', 'Salir')];
const opcionesVolverAgente = [opt('volver_menu', 'Volver al menú'), opt('agente', 'Hablar con agente')];

// ───────────────────────── Posiciones base ─────────────────────────
const R0 = 420; // fila principal de Entrada y Verificación
const COL_MENU = 16;
const C0 = 17; // primera columna de Opciones
const COL_CIERRE = 26;

// ───────────────────────── 1. ENTRADA ─────────────────────────
mk('webhook', 'webhook', 0, R0, 'Webhook de WhatsApp', { path: '/webhook', verifyTokenVar: 'META_VERIFY_TOKEN', evento: 'Mensaje entrante de WhatsApp' });
mk('meta', 'meta', 1, R0, 'WhatsApp de Paula', { nombreNumero: 'Paula (PhariTech)', phoneNumberId: '<PENDIENTE: Phone Number ID de Paula>', wabaId: '<PENDIENTE: WABA ID de Paula>', tokenVar: 'META_JWT_TOKEN' });
mk('cond_asesor', 'condicion', 2, R0, '¿Con asesor humano? (MANUAL)', { campo: 'con_asesor', operador: 'igual', valor: 'si' });
mk('cond_mant', 'condicion', 3, R0, '¿Paula en mantenimiento?', { campo: 'mantenimiento', operador: 'igual', valor: 'si' });
mk('cond_react', 'condicion', 4, R0, '¿Conversación reactivada (≤ 24 h)?', { campo: 'reactivada', operador: 'igual', valor: 'si' });
mk('fin_silencio', 'fin', 3, R0 + 230, 'Paula en silencio', { texto: '🔇 (Paula no responde: la conversación está en modo MANUAL y sigue con un asesor desde JAN. El mensaje queda guardado para el asesor.)' });
mk('fin_mant', 'fin', 4, R0 + 230, 'Mantenimiento general', { texto: T.mantenimientoAgente });
const entradaIds = [...branchIds]; branchIds = [];

// ───────────────────────── 2. VERIFICACIÓN ─────────────────────────
mk('v_cond_id', 'condicion', 5, R0, '¿Usuario con @ (sin teléfono)?', { campo: 'identidad', operador: 'igual', valor: 'bsuid' });
mk('v_dir_bsuid', 'servicio', 6, R0 + 230, 'Directorio: teléfono del @', { servicio: 'Directorio JAN · teléfono vinculado al usuario @ (BSUID)', ruta: 'resolverTelefonoPorIdentidad (sin datos secretos)', variableSalida: 'telefono_vinculado', ejemplo: 'si' });
mk('v_dir_tel', 'servicio', 7, R0, 'Directorio: ¿número autorizado?', { servicio: 'Directorio JAN · ¿teléfono marcado NO AUTORIZADO?', ruta: 'telefonoNoAutorizado (sin datos secretos)', variableSalida: 'autorizado_directorio', ejemplo: 'si' });
mk('v_owner', 'servicio', 8, R0, 'PhariTech: consultar propietario', { servicio: 'PhariTech · consultar propietario por celular', ruta: 'GET PHARITECH_OWNER_URL (cabecera phone). Si falla o no hay datos, devuelve lista vacía', variableSalida: 'perfiles', ejemplo: '1' });
mk('v_cond_n', 'condicion', 9, R0, '¿Un solo perfil?', { campo: 'perfiles', operador: 'igual', valor: '1' });
mk('v_cond_id2', 'condicion', 9, R0 + 300, '¿Es un usuario con @?', { campo: 'identidad', operador: 'igual', valor: 'bsuid' });
mk('v_confirma', 'menu', 10, R0, 'Confirmar perfil', { titulo: T.confirmaPerfil, boton: '', variable: '', options: [opt('continuar', 'Sí, soy yo'), opt('no_soy_yo', 'No soy yo')] });
mk('v_perfiles', 'menu', 10, R0 + 190, 'Elegir perfil', { titulo: T.variosPerfiles, boton: 'Ver perfiles', variable: 'perfil', options: [opt('owner_0', 'Perfil 1', 'NIT: 123456789'), opt('owner_1', 'Perfil 2', 'NIT: 987654321'), opt('owner_2', 'Perfil 3', 'NIT: 555666777')] });
mk('v_noaut', 'menu', 10, R0 + 530, 'Número no autorizado', { titulo: T.noAutorizado, boton: '', variable: '', options: opcionesAsesorSalir });
mk('v_bsuid', 'menu', 10, R0 + 700, '@ sin vincular', { titulo: T.sinVincular, boton: '', variable: '', options: opcionesAsesorSalir });
mk('v_saludo', 'mensaje', 11, R0, 'Saludo de Paula', { texto: T.saludo });
mk('v_nosoyyo', 'menu', 11, R0 + 230, '«No soy yo»', { titulo: T.noSoyYo, boton: '', variable: '', options: opcionesAsesorSalir });
mk('v_cond_pol', 'condicion', 12, R0, '¿Ya aceptó la política?', { campo: 'politica', operador: 'igual', valor: 'si' });
mk('v_pol_doc', 'documento', 13, R0 + 230, 'Enviar política (PDF)', { archivo: 'Politica_Tratamiento_Datos_Vigia.pdf', texto: T.politicaDoc });
mk('v_pol_menu', 'menu', 14, R0 + 230, 'Aceptar política de datos', { titulo: T.politicaPide, boton: '', variable: '', options: [opt('acepto_politica', 'Acepto'), opt('rechazo_politica', 'No acepto')] });
mk('v_pol_ok', 'mensaje', 15, R0 + 230, 'Autorización registrada', { texto: T.politicaOk });
mk('v_pol_no', 'menu', 15, R0 + 420, 'No aceptó la política', { titulo: T.politicaNo, boton: '', variable: '', options: opcionesAsesorSalir });
const verifIds = [...branchIds]; branchIds = [];

// ───────────────────────── 3. MENÚ PRINCIPAL ─────────────────────────
mk('menu', 'menu', COL_MENU, R0, 'Menú principal', {
  titulo: T.menu, boton: 'Ver opciones', variable: '',
  options: [
    opt('menu_1', 'Consultar extracto', 'Descarga tu extracto en PDF'),
    opt('menu_2', 'Certif. retenciones', 'Rete ICA o Rete Fuente'),
    opt('menu_3', 'Realizar PQR', 'Peticiones, quejas y reclamos'),
    opt('menu_4', 'Hablar con agente', 'Te atiende nuestro agente de IA'),
    opt('menu_5', 'Radicar factura', 'Factura electronica y cuentas de cobro'),
    opt('menu_6', 'Portal Aliados', 'Registro y certificado de ingresos'),
  ],
});
const menuIds = [...branchIds]; branchIds = [];

// ───────────────────────── 4. OPCIONES ─────────────────────────
interface Branch { key: string; titulo: string; texto: string; ids: string[]; }
const branches: Branch[] = [];
let cursor = 110;
const startBranch = (key: string, titulo: string, texto: string) => {
  branchIds = [];
  branches.push({ key, titulo, texto, ids: branchIds });
  return cursor + 90;
};
const endBranch = () => {
  const bottom = Math.max(...branchIds.map((i) => byId.get(i)!.y + nodeHeight(byId.get(i)!)));
  cursor = bottom + 80;
  return bottom;
};
const C = (k: number) => C0 + k;
const bottomOf = () => Math.max(...branchIds.map((i) => byId.get(i)!.y + nodeHeight(byId.get(i)!)));

// 4.1 Consultar extracto
{
  const y0 = startBranch('ext', '4.1 Consultar extracto', 'Año (actual o anterior) → período (todo el año o un mes; la lista pagina con «Ver más meses», y en el año en curso solo muestra hasta el mes actual) → PhariTech crea el reporte y se espera el PDF. Habilidad del portal: extracto.');
  mk('ext_anio', 'menu', C(0), y0, 'Elegir año', { titulo: T.anioExtracto, boton: '', variable: 'anio', options: [opt('anio_2026', '2026'), opt('anio_2025', '2025'), opt('volver_menu', 'Volver al menú')] });
  const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  mk('ext_m1', 'menu', C(1), y0, 'Elegir período (pág. 1)', { titulo: T.periodo, boton: 'Ver meses', variable: 'periodo', options: [opt('mes_0', 'Todo el año'), ...meses.slice(0, 7).map((m, i) => opt('mes_' + (i + 1), `${i + 1}. ${m}`)), opt('mas_meses', 'Ver más meses'), opt('volver_menu', 'Volver al menú')] });
  mk('ext_m2', 'menu', C(1), y0 + 380, 'Elegir período (pág. 2)', { titulo: T.periodo, boton: 'Ver meses', variable: 'periodo', options: [...meses.slice(7).map((m, i) => opt('mes_' + (i + 8), `${i + 8}. ${m}`)), opt('volver_menu', 'Volver al menú')] });
  mk('ext_consult', 'mensaje', C(2), y0, 'Consultando período', { texto: T.consultando });
  mk('ext_crear', 'servicio', C(3), y0, 'PhariTech: crear reporte', { servicio: 'PhariTech · crear reporte de extracto', ruta: 'GET PHARITECH_EXTRACT_API (nit, year, month, company, applicant)', variableSalida: 'reporte_id', ejemplo: 'rep-0001' });
  mk('ext_esperar', 'servicio', C(4), y0, 'PhariTech: esperar el PDF', { servicio: 'PhariTech · esperar el PDF del reporte', ruta: 'GET PHARITECH_STATUS_API (consulta cada pocos segundos hasta que esté listo)', variableSalida: 'pdf_url', ejemplo: 'Extracto.pdf' });
  mk('ext_pdf', 'documento', C(5), y0, 'Enviar Extracto.pdf', { archivo: 'Extracto.pdf', texto: '📄 Aquí tienes tu extracto.' });
  mk('ext_listo', 'mensaje', C(6), y0, 'Extracto generado', { texto: '✅ ¡Listo! Tu extracto se generó correctamente.' });
  mk('ext_errcrear', 'mensaje', C(4), y0 + 180, 'No se pudo crear el reporte', { texto: '😕 No pudimos generar el documento para el período seleccionado.' });
  mk('ext_sindoc', 'mensaje', C(5), y0 + 180, 'Sin documento', { texto: T.sinDocumento });
  mk('ext_timeout', 'mensaje', C(5), y0 + 320, 'Documento tardando', { texto: T.tardando });
  endBranch();
}
// 4.2 Certificados de retención (Rete ICA y Rete Fuente)
{
  const y0 = startBranch('ret', '4.2 Certif. retenciones (Rete ICA / Rete Fuente)', 'Tipo (Rete ICA o Rete Fuente) → año (actual o anterior; el certificado cubre enero a diciembre) → PhariTech crea el reporte y se espera el PDF. Habilidades del portal: certificado_ica y certificado_retefuente (la opción del menú se oculta solo si ambas están apagadas).');
  mk('ret_tipo', 'menu', C(0), y0, 'Elegir certificado', { titulo: T.tipoRetencion, boton: '', variable: '', options: [opt('rete_ica', 'Rete ICA'), opt('rete_fuente', 'Rete Fuente'), opt('volver_menu', 'Volver al menú')] });
  const fila = (p: 'ica' | 'fuente', y: number) => {
    const ica = p === 'ica';
    const nombre = ica ? 'Rete ICA' : 'Retención en la Fuente';
    const doc = ica ? 'Certificado_Rete_ICA.pdf' : 'Certificado_Rete_Fuente.pdf';
    mk(`${p}_anio`, 'menu', C(1), y, `${ica ? 'Rete ICA' : 'Rete Fuente'}: año`, { titulo: `🧾 *${ica ? 'Rete ICA' : 'Rete Fuente'}*\n\n¿De qué año deseas el certificado?`, boton: '', variable: 'anio', options: [opt('ret_anio_2026', '2026'), opt('ret_anio_2025', '2025'), opt('volver_menu', 'Volver al menú')] });
    mk(`${p}_gen`, 'mensaje', C(2), y, `Generando ${ica ? 'Rete ICA' : 'Rete Fuente'}`, { texto: `⏳ Estoy generando tu certificado de *${nombre}*.\nEn unos momentos te enviaré el documento. 📄` });
    mk(`${p}_crear`, 'servicio', C(3), y, 'PhariTech: crear reporte', { servicio: `PhariTech · crear certificado ${ica ? 'Rete ICA' : 'Rete Fuente'}`, ruta: `GET ${ica ? 'PHARITECH_ICA_API' : 'PHARITECH_FUENTE_API'} (cType=${ica ? 'C' : 'R'}, tCode=NIT, year, iMonth=1, eMonth=12)`, variableSalida: 'reporte_id', ejemplo: 'rep-0001' });
    mk(`${p}_esperar`, 'servicio', C(4), y, 'PhariTech: esperar el PDF', { servicio: 'PhariTech · esperar el PDF del reporte', ruta: 'GET PHARITECH_STATUS_API (consulta cada pocos segundos hasta que esté listo)', variableSalida: 'pdf_url', ejemplo: doc });
    mk(`${p}_pdf`, 'documento', C(5), y, `Enviar ${doc}`, { archivo: doc, texto: `📄 Aquí tienes tu certificado de ${nombre}.` });
    mk(`${p}_listo`, 'mensaje', C(6), y, 'Certificado generado', { texto: `✅ ¡Listo! Tu certificado de ${nombre} se generó correctamente.` });
    mk(`${p}_errcrear`, 'mensaje', C(4), y + 180, 'No se pudo crear el reporte', { texto: `😕 No pudimos generar tu certificado de ${nombre}.` });
    mk(`${p}_sindoc`, 'mensaje', C(5), y + 180, 'Sin documento', { texto: T.sinDocumento });
    mk(`${p}_timeout`, 'mensaje', C(5), y + 320, 'Documento tardando', { texto: T.tardando });
  };
  fila('ica', y0);
  fila('fuente', bottomOf() + GAP);
  endBranch();
}
// 4.3 Realizar PQR
{
  const y0 = startBranch('pqr', '4.3 Realizar PQR', 'Solo envía el enlace de radicación (no pide datos ni genera radicado dentro de WhatsApp). Habilidad del portal: pqr.');
  mk('pqr_msg', 'mensaje', C(0), y0, 'Enlace de PQR', { texto: T.pqr });
  mk('pqr_mas', 'menu', C(1), y0, '¿Algo más?', { titulo: T.masAlgo, boton: '', variable: '', options: opcionesVolverAgente });
  endBranch();
}
// 4.4 Hablar con agente
{
  const y0 = startBranch('agente', '4.4 Hablar con agente (IA)', 'Chat libre con el agente de IA (Bedrock vía la API orquestadora). Tras cada respuesta aparecen los botones «Necesito un asesor» y «Volver al menú». Si el agente falla, avisa y mantiene al cliente en el agente. Habilidad del portal: agente_ia.');
  mk('agente', 'agente_ia', C(0), y0, 'Agente de IA de Paula', { harnessArn: '<PENDIENTE: agente de IA de Paula (API orquestadora AGENT_API_URL hacia Bedrock)>', qualifier: '', saludo: T.agenteSaludo, salida: T.agenteSalida, salidaAsesor: 'si' });
  endBranch();
}
// 4.5 Radicar factura
{
  const y0 = startBranch('fac', '4.5 Radicar factura', 'Envía una imagen con las instrucciones de radicación. No recibe la factura por el chat. Habilidad del portal: radicar_factura.');
  mk('fac_img', 'mensaje', C(0), y0, 'Imagen de radicación', { texto: T.factura });
  mk('fac_mas', 'menu', C(1), y0, '¿Volver o agente?', { titulo: T.volverOAgente, boton: '', variable: '', options: opcionesVolverAgente });
  endBranch();
}
// 4.6 Portal Aliados
{
  const y0 = startBranch('ali', '4.6 Portal Aliados', 'Dos mensajes de texto: el enlace de registro y el paso a paso (registro, ingreso y certificado de ingresos). Habilidad del portal: portal_aliados.');
  mk('ali_link', 'mensaje', C(0), y0, 'Enlace del portal', { texto: T.aliadosLink });
  mk('ali_pasos', 'mensaje', C(1), y0, 'Paso a paso', { texto: T.aliadosPasos });
  mk('ali_mas', 'menu', C(2), y0, '¿Volver o agente?', { titulo: T.volverOAgente, boton: '', variable: '', options: opcionesVolverAgente });
  endBranch();
}
// 4.7 Hablar con un asesor
{
  const y0 = startBranch('asesor', '4.7 Hablar con un asesor', 'Se llega desde «Hablar con un asesor» (número no autorizado, «No soy yo», política rechazada), desde «Necesito un asesor» o escribiendo «asesor» con el agente. La sesión pasa a MANUAL: Paula calla, no hay cierre por inactividad y el mensaje queda para el asesor. Habilidad del portal: escalar_asesor.');
  mk('asesor', 'escalar', C(0), y0, 'Derivar a un asesor', { texto: T.asesor, horario: 'Lunes a viernes, 8:00 a. m. a 5:00 p. m. (sin festivos)' });
  mk('asesor_fin_msg', 'mensaje', C(1), y0, 'Fin de la atención', { texto: T.asesorFin });
  mk('asesor_fin', 'fin', C(2), y0, 'Esperando «Hola»', { texto: '(Conversación en espera: cuando el cliente escriba «Hola», Paula vuelve a verificar el número y muestra el menú.)' });
  endBranch();
}
const opcionesBottom = cursor - 80;
branchIds = [];

// ───────────────────────── 5. CIERRE ─────────────────────────
const yOtra = Math.round(opcionesBottom / 2) - 260;
mk('otra', 'menu', COL_CIERRE, yOtra, '¿Otra consulta?', { titulo: T.otra, boton: '', variable: '', options: [opt('otra_si', 'Sí, gracias'), opt('otra_no', 'No, finalizar'), opt('agente', 'Hablar con agente')] });
mk('despedida', 'fin', COL_CIERRE + 1, yOtra, 'Despedida', { texto: T.despedida });
mk('fin_salir', 'fin', COL_CIERRE + 1, yOtra + 190, 'Salir', { texto: T.salir });
const yT = yOtra + 480;
mk('timer', 'temporizador', COL_CIERRE, yT, 'Inactividad (10 min)', { minutos: '10' });
mk('inact_aviso', 'mensaje', COL_CIERRE + 1, yT, 'Aviso de cierre', { texto: T.inactividad });
mk('inact_fin', 'fin', COL_CIERRE + 2, yT, 'Sesión cerrada', { texto: 'Conversación cerrada por inactividad. Si el cliente vuelve a escribir dentro de 24 h se reactiva la MISMA conversación (con su historial y su perfil) y Paula no repite el saludo inicial; pasadas 24 h empieza una conversación nueva y se verifica el número otra vez.' });
const cierreIds = ['otra', 'despedida', 'fin_salir', 'timer', 'inact_aviso', 'inact_fin'];

// ───────────────────────── Conexiones ─────────────────────────
// Entrada
link('webhook', 'out', 'meta'); link('meta', 'out', 'cond_asesor');
link('cond_asesor', 'si', 'fin_silencio'); link('cond_asesor', 'no', 'cond_mant');
link('cond_mant', 'si', 'fin_mant'); link('cond_mant', 'no', 'cond_react');
link('cond_react', 'si', 'menu'); link('cond_react', 'no', 'v_cond_id');
// Verificación
link('v_cond_id', 'si', 'v_dir_bsuid'); link('v_cond_id', 'no', 'v_dir_tel');
link('v_dir_bsuid', 'ok', 'v_dir_tel'); link('v_dir_bsuid', 'sin_datos', 'v_bsuid'); link('v_dir_bsuid', 'error', 'v_bsuid');
link('v_dir_tel', 'ok', 'v_owner'); link('v_dir_tel', 'sin_datos', 'v_cond_id2'); link('v_dir_tel', 'error', 'v_cond_id2');
link('v_owner', 'ok', 'v_cond_n'); link('v_owner', 'sin_datos', 'v_cond_id2'); link('v_owner', 'error', 'v_cond_id2');
link('v_cond_n', 'si', 'v_confirma'); link('v_cond_n', 'no', 'v_perfiles');
link('v_cond_id2', 'si', 'v_bsuid'); link('v_cond_id2', 'no', 'v_noaut');
for (let i = 0; i < 3; i++) link('v_perfiles', 'opt:owner_' + i, 'v_confirma');
link('v_confirma', 'opt:continuar', 'v_saludo'); link('v_confirma', 'opt:no_soy_yo', 'v_nosoyyo');
for (const m of ['v_noaut', 'v_bsuid', 'v_nosoyyo', 'v_pol_no']) { link(m, 'opt:agente_humano', 'asesor'); link(m, 'opt:salir', 'fin_salir'); }
link('v_saludo', 'out', 'v_cond_pol');
link('v_cond_pol', 'si', 'menu'); link('v_cond_pol', 'no', 'v_pol_doc');
link('v_pol_doc', 'out', 'v_pol_menu');
link('v_pol_menu', 'opt:acepto_politica', 'v_pol_ok'); link('v_pol_menu', 'opt:rechazo_politica', 'v_pol_no');
link('v_pol_ok', 'out', 'menu');
// Menú
link('menu', 'opt:menu_1', 'ext_anio'); link('menu', 'opt:menu_2', 'ret_tipo'); link('menu', 'opt:menu_3', 'pqr_msg');
link('menu', 'opt:menu_4', 'agente'); link('menu', 'opt:menu_5', 'fac_img'); link('menu', 'opt:menu_6', 'ali_link');
// Extracto
link('ext_anio', 'opt:anio_2026', 'ext_m1'); link('ext_anio', 'opt:anio_2025', 'ext_m1'); link('ext_anio', 'opt:volver_menu', 'menu');
for (let m = 0; m <= 7; m++) link('ext_m1', 'opt:mes_' + m, 'ext_consult');
link('ext_m1', 'opt:mas_meses', 'ext_m2'); link('ext_m1', 'opt:volver_menu', 'menu');
for (let m = 8; m <= 12; m++) link('ext_m2', 'opt:mes_' + m, 'ext_consult');
link('ext_m2', 'opt:volver_menu', 'menu');
link('ext_consult', 'out', 'ext_crear');
link('ext_crear', 'ok', 'ext_esperar'); link('ext_crear', 'sin_datos', 'ext_errcrear'); link('ext_crear', 'error', 'ext_errcrear');
link('ext_esperar', 'ok', 'ext_pdf'); link('ext_esperar', 'sin_datos', 'ext_sindoc'); link('ext_esperar', 'error', 'ext_timeout');
link('ext_pdf', 'out', 'ext_listo');
for (const i of ['ext_listo', 'ext_errcrear', 'ext_sindoc', 'ext_timeout']) link(i, 'out', 'otra');
// Retenciones
link('ret_tipo', 'opt:rete_ica', 'ica_anio'); link('ret_tipo', 'opt:rete_fuente', 'fuente_anio'); link('ret_tipo', 'opt:volver_menu', 'menu');
for (const p of ['ica', 'fuente']) {
  link(`${p}_anio`, 'opt:ret_anio_2026', `${p}_gen`); link(`${p}_anio`, 'opt:ret_anio_2025', `${p}_gen`); link(`${p}_anio`, 'opt:volver_menu', 'menu');
  link(`${p}_gen`, 'out', `${p}_crear`);
  link(`${p}_crear`, 'ok', `${p}_esperar`); link(`${p}_crear`, 'sin_datos', `${p}_errcrear`); link(`${p}_crear`, 'error', `${p}_errcrear`);
  link(`${p}_esperar`, 'ok', `${p}_pdf`); link(`${p}_esperar`, 'sin_datos', `${p}_sindoc`); link(`${p}_esperar`, 'error', `${p}_timeout`);
  link(`${p}_pdf`, 'out', `${p}_listo`);
  for (const s of ['listo', 'errcrear', 'sindoc', 'timeout']) link(`${p}_${s}`, 'out', 'otra');
}
// PQR, agente, factura, portal
link('pqr_msg', 'out', 'pqr_mas');
for (const m of ['pqr_mas', 'fac_mas', 'ali_mas']) { link(m, 'opt:volver_menu', 'menu'); link(m, 'opt:agente', 'agente'); }
link('agente', 'out', 'menu'); link('agente', 'asesor', 'asesor');
link('fac_img', 'out', 'fac_mas');
link('ali_link', 'out', 'ali_pasos'); link('ali_pasos', 'out', 'ali_mas');
link('asesor', 'out', 'asesor_fin_msg'); link('asesor_fin_msg', 'out', 'asesor_fin');
// Cierre
link('otra', 'opt:otra_si', 'menu'); link('otra', 'opt:otra_no', 'despedida'); link('otra', 'opt:agente', 'agente');
link('timer', 'vencio', 'inact_aviso'); link('inact_aviso', 'out', 'inact_fin');

// ───────────────────────── Notas / grupos (recuadros) ─────────────────────────
const box = (ids: string[], padTop: number, padSide: number, padBottom: number) => {
  const ns = ids.map((i) => byId.get(i)!);
  const x1 = Math.min(...ns.map((n) => n.x)) - padSide, x2 = Math.max(...ns.map((n) => n.x + NODE_W)) + padSide;
  const y1 = Math.min(...ns.map((n) => n.y)) - padTop, y2 = Math.max(...ns.map((n) => n.y + nodeHeight(n))) + padBottom;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};
type Rect = { x: number; y: number; w: number; h: number };
const notas: FlowNode[] = [];
const noteBoxes: { id: string; r: Rect; members: string[] | null }[] = [];
const nota = (id: string, r: Rect, titulo: string, texto: string, color: string, members: string[] | null) => {
  notas.push({ id, type: 'nota', x: r.x, y: r.y, data: { titulo, texto, color, ancho: String(Math.round(r.w)), alto: String(Math.round(r.h)) } });
  noteBoxes.push({ id, r, members });
};
const stage = (id: string, ids: string[], titulo: string, texto: string, color: string) => nota(id, box(ids, 150, 24, 40), titulo, texto, color, null);
const group = (id: string, ids: string[], titulo: string, texto: string, color: string, padTop = 110) => nota(id, box(ids, padTop, 20, 30), titulo, texto, color, ids);

stage('stage_entrada', entradaIds, '1 · ENTRADA', 'Meta avisa por el webhook cada vez que alguien escribe. Si la conversación está con un asesor (MANUAL) Paula no responde; si todo Paula está en mantenimiento (portal) avisa y termina; si la conversación se reactiva (≤ 24 h) y ya se conoce el perfil, va directo al menú. En «Probar flujo» use las variables con_asesor=si, mantenimiento=si o reactivada=si.', 'violeta');
stage('stage_verif', verifIds, '2 · VERIFICACIÓN', 'Se identifica el número (o el usuario @) en el directorio y en el servicio de propietarios de PhariTech, se confirma el perfil y, la primera vez, se acepta la política de datos. Sin autorización o sin vincular, la persona solo puede hablar con un asesor o salir.', 'turquesa');
stage('stage_menu', menuIds, '3 · MENÚ', 'Lista de 6 opciones. Cada una depende de una habilidad del portal: si está en mantenimiento, no aparece o responde «Esta opción está en mantenimiento por ahora 🛠️. Te muestro el menú.». Un texto que no es una opción: «No reconocí esa opción. Te muestro el menú para continuar. 👇».', 'ambar');
stage('stage_cierre', cierreIds, '5 · CIERRE', '«¿Deseas realizar otra consulta?», despedida, salir e inactividad (10 min).', 'rojo');
{
  const all = branches.flatMap((b) => b.ids);
  const r = box(all, 0, 24, 0);
  r.y = 0; r.h = opcionesBottom + 40;
  nota('stage_opciones', r, '4 · OPCIONES', 'Una rama por opción del menú, más «Hablar con un asesor». Las consultas de documentos terminan en «¿Deseas realizar otra consulta?».', 'azul', null);
}
group('grp_num', ['v_cond_id', 'v_dir_bsuid', 'v_dir_tel', 'v_owner', 'v_cond_n', 'v_cond_id2'], 'Número y propietario', 'Usuario con @: se busca el teléfono vinculado. Luego se revisa que el número no esté marcado NO AUTORIZADO y se consultan los perfiles (propietarios) del número. Las fallas del servicio cuentan como «sin autorización». En «Probar flujo»: identidad=bsuid y perfiles=2.', 'verde');
group('grp_perfil', ['v_confirma', 'v_perfiles', 'v_saludo', 'v_nosoyyo'], 'Perfil', 'Un perfil: «Sí, soy yo» / «No soy yo». Varios: lista «Ver perfiles» y luego confirmación. «No soy yo» nunca llega al agente de IA: va a un asesor.', 'verde');
group('grp_noaut', ['v_noaut', 'v_bsuid'], 'Sin autorización o sin vincular', 'Teléfono sin autorización o usuario @ sin teléfono en el directorio. Salidas: «Hablar con un asesor» (modo MANUAL) o «Salir».', 'verde');
group('grp_pol', ['v_cond_pol', 'v_pol_doc', 'v_pol_menu', 'v_pol_ok', 'v_pol_no'], 'Política de tratamiento de datos', 'Solo la primera vez (se guarda por contacto y versión). En «Probar flujo» use politica=si para simular que ya la aceptó. Si el PDF no se pudo subir a Meta, el bot omite este paso y va al menú.', 'verde');
for (const b of branches) group('grp_' + b.key, b.ids, b.titulo, b.texto, 'verde', 90);
group('grp_otra', ['otra', 'despedida', 'fin_salir'], '¿Otra consulta? / Salir', 'Sí, gracias → menú · No, finalizar → despedida (cierra la conversación) · Hablar con agente → agente de IA. «Salir» cierra con «¡Gracias por comunicarte con nosotros! 👋».', 'gris');
group('grp_inact', ['timer', 'inact_aviso', 'inact_fin'], 'Inactividad', 'Pasados ~10 min sin escribir (desde cualquier espera, menos con asesor), avisa y cierra. Dentro de 24 h la misma conversación se reactiva. En «Probar flujo»: «Dejar pasar el tiempo» y luego «Reiniciar».', 'gris');

// Las notas van primero (quedan detrás): etapas, luego grupos
const ordered = [...notas.filter((n) => n.id.startsWith('stage_')), ...notas.filter((n) => !n.id.startsWith('stage_')), ...nodes];
const def: FlowDef = { nodes: ordered, connections: conns, view: { x: 10, y: 40 - (R0 - 150) * 0.6, zoom: 0.6 } };

// ───────────────────────── Comprobaciones de maquetación ─────────────────────────
const problemas: string[] = [];
const rect = (n: FlowNode): Rect => ({ x: n.x, y: n.y, w: NODE_W, h: nodeHeight(n) });
const cruza = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (cruza(rect(nodes[i]), rect(nodes[j]))) problemas.push(`Nodos que se pisan: ${nodes[i].id} y ${nodes[j].id}`);
for (const g of noteBoxes) {
  if (!g.members) continue;
  for (const n of nodes) if (!g.members.includes(n.id) && cruza(rect(n), g.r)) problemas.push(`El recuadro ${g.id} contiene al nodo ajeno ${n.id}`);
}
for (let i = 0; i < noteBoxes.length; i++) for (let j = i + 1; j < noteBoxes.length; j++) {
  const a = noteBoxes[i], b = noteBoxes[j];
  if (a.members && b.members && cruza(a.r, b.r)) problemas.push(`Recuadros de grupo que se pisan: ${a.id} y ${b.id}`);
}

// ───────────────────────── Validación y salida ─────────────────────────
const issues = validate(def);
const errs = issues.filter((i) => i.level === 'error');
const json = JSON.stringify({ nombre: 'Paula · flujo completo', estado: 'LISTO', definicion: def }, null, 2);
const bytes = Buffer.byteLength(json, 'utf8');
const out = join(dirname(__filename), '..', 'flujos', 'paula-flujo-completo.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, json + '\n', 'utf8');
console.log(`Nodos: ${ordered.length} (${nodes.length} pasos + ${notas.length} notas) · Conexiones: ${conns.length} · ${(bytes / 1024).toFixed(1)} KB`);
console.log(`Validación: ${errs.length} error(es), ${issues.length - errs.length} aviso(s)`);
for (const i of issues) console.log(`  [${i.level}] ${i.text}`);
console.log(`Maquetación: ${problemas.length} problema(s)`);
for (const p of problemas) console.log('  ·', p);
console.log('Escrito:', out);
if (errs.length || problemas.length || ordered.length > 200 || bytes > 512 * 1024) process.exit(1);
