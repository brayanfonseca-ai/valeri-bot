"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CAMPOS_VINCULADOS = exports.PORT_H = exports.BODY_H = exports.HEAD_H = exports.NODE_W = exports.PALETTE_GROUPS = exports.NODE_SPECS = exports.CODIGO_HABILIDAD = exports.CANAL_TIPOS = exports.FORMATOS_PREGUNTA = exports.NOTE_COLORS = exports.MAX_NODOS = exports.MAX_OPCIONES_MENU = exports.OPERADORES = void 0;
exports.slugCodigo = slugCodigo;
exports.fieldVisible = fieldVisible;
exports.normalizeFlow = normalizeFlow;
exports.nodeTitle = nodeTitle;
exports.cumpleFormato = cumpleFormato;
exports.outputsOf = outputsOf;
exports.nodeWidth = nodeWidth;
exports.nodeHeight = nodeHeight;
exports.inPortPos = inPortPos;
exports.outPortPos = outPortPos;
exports.uid = uid;
exports.newNode = newNode;
exports.flujoInicial = flujoInicial;
exports.esSoloAgente = esSoloAgente;
exports.flujoSoloAgente = flujoSoloAgente;
exports.sampleFlow = sampleFlow;
exports.webhookPathDe = webhookPathDe;
exports.datosWebhookDeConexion = datosWebhookDeConexion;
exports.datosAwsDeConexion = datosAwsDeConexion;
exports.nodoParaConexion = nodoParaConexion;
exports.datosDeConexion = datosDeConexion;
exports.refrescarConexiones = refrescarConexiones;
exports.validate = validate;
exports.extraerCapacidades = extraerCapacidades;
exports.interpolate = interpolate;
exports.evalCondition = evalCondition;
exports.OPERADORES = [
    { value: 'igual', label: 'es igual a' },
    { value: 'distinto', label: 'es distinto de' },
    { value: 'contiene', label: 'contiene' },
    { value: 'empieza', label: 'empieza por' },
    { value: 'vacio', label: 'está vacío' },
    { value: 'no_vacio', label: 'no está vacío' },
];
const SIN_VALOR = new Set(['vacio', 'no_vacio']);
exports.MAX_OPCIONES_MENU = 10;
exports.MAX_NODOS = 200;
exports.NOTE_COLORS = {
    gris: '#64748b', azul: '#2563eb', verde: '#15803d', ambar: '#b45309', rojo: '#dc2626', violeta: '#7c3aed', turquesa: '#0f766e',
};
exports.FORMATOS_PREGUNTA = [
    { value: '', label: 'Cualquier texto' },
    { value: 'cedula', label: 'Cédula (5 a 15 dígitos)' },
    { value: 'celular', label: 'Celular (10 dígitos, con o sin +57)' },
    { value: 'codigo6', label: 'Código de 6 dígitos' },
];
exports.CANAL_TIPOS = [
    { value: 'whatsapp', label: 'WhatsApp (Meta Cloud API)' },
    { value: 'telegram', label: 'Telegram' },
    { value: 'teams', label: 'Microsoft Teams' },
    { value: 'web', label: 'Web / API REST' },
    { value: 'agentcore', label: 'Solo agente (AgentCore, sin canal)' },
];
function slugCodigo(s) {
    const base = (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    return base.length >= 2 ? base : '';
}
exports.CODIGO_HABILIDAD = /^[a-z0-9_]{2,60}$/;
function fieldVisible(f, data) {
    if (!f.showWhen)
        return true;
    const cur = ((data[f.showWhen.key] ?? '').toString().trim()) || f.showWhen.dflt || '';
    return f.showWhen.in.includes(cur);
}
function normalizeFlow(def) {
    return {
        ...def,
        nodes: def.nodes.map((n) => {
            const t = n.type;
            if (t === 'meta' || t === 'meta_whatsapp')
                return { ...n, type: 'canal', data: { ...n.data, canalTipo: n.data['canalTipo'] || 'whatsapp' } };
            if (t === 'webhook' && !n.data['entradaTipo'])
                return { ...n, data: { ...n.data, entradaTipo: 'webhook' } };
            return n;
        }),
    };
}
exports.NODE_SPECS = {
    webhook: {
        type: 'webhook', label: 'Inicio de la conversación', group: 'Conexión', icon: 'webhook', color: '#7c3aed', hasInput: false,
        help: 'Aquí empieza todo: se activa cuando alguien le escribe al agente. Nébula lo creó y lo configuró solo al registrar el agente, así que no tienes que llenar nada. Une su punto de salida con el primer paso (por ejemplo, un Mensaje de bienvenida).',
        fields: [
            {
                key: 'entradaTipo', label: 'Tipo de entrada', kind: 'select', avanzado: true,
                options: [{ value: 'webhook', label: 'Webhook entrante' }, { value: 'mensaje', label: 'Mensaje de canal' }],
                help: 'Webhook entrante: otro sistema llama a una ruta. Mensaje de canal: arranca cuando la persona escribe en el canal elegido.',
            },
            { key: 'path', label: 'Ruta o identificador', kind: 'text', required: true, avanzado: true, placeholder: '/webhook/mi_agente', help: 'Dirección que se registra en el sistema que envía los mensajes.', showWhen: { key: 'entradaTipo', in: ['webhook'], dflt: 'webhook' } },
            { key: 'verifyTokenVar', label: 'Token de verificación (nombre de la variable secreta)', kind: 'secretVar', required: true, avanzado: true, placeholder: 'META_VERIFY_JEFE_IA', showWhen: { key: 'entradaTipo', in: ['webhook'], dflt: 'webhook' } },
            { key: 'evento', label: 'Evento que lo dispara', kind: 'text', avanzado: true, placeholder: 'Mensaje entrante' },
        ],
        defaults: () => ({ entradaTipo: 'webhook', path: '/webhook/agente', verifyTokenVar: '', evento: 'Mensaje entrante' }),
    },
    meta: {
        type: 'meta', label: 'Canal · WhatsApp', group: 'Conexión', icon: 'phone', color: '#16a34a', hasInput: true, hidden: true,
        help: 'Tipo antiguo «Meta WhatsApp»: se muestra como Canal de tipo WhatsApp.',
        fields: [],
        defaults: () => ({ canalTipo: 'whatsapp', nombreNumero: '', phoneNumberId: '', wabaId: '', tokenVar: '' }),
    },
    canal: {
        type: 'canal', label: 'Canal', group: 'Conexión', icon: 'phone', color: '#16a34a', hasInput: true,
        help: 'Indica por dónde conversa el agente: WhatsApp, Telegram, Teams, Web/API o solo el agente (AgentCore, sin canal). Cada tipo pide solo sus datos. Aquí van nombres de variables, nunca secretos.',
        fields: [
            { key: 'canalTipo', label: 'Tipo de canal', kind: 'select', options: exports.CANAL_TIPOS, help: 'Cambia los campos que se piden abajo.' },
            { key: 'nombreNumero', label: 'Nombre del número', kind: 'text', required: true, placeholder: 'Pruebas Pharitech', help: 'WhatsApp (Meta Cloud API): Meta Business > WhatsApp > Configuración de la API.', showWhen: { key: 'canalTipo', in: ['whatsapp'], dflt: 'whatsapp' } },
            { key: 'phoneNumberId', label: 'Phone Number ID', kind: 'text', required: true, placeholder: '123456789012345', showWhen: { key: 'canalTipo', in: ['whatsapp'], dflt: 'whatsapp' } },
            { key: 'wabaId', label: 'WABA ID', kind: 'text', required: true, placeholder: '987654321098765', showWhen: { key: 'canalTipo', in: ['whatsapp'], dflt: 'whatsapp' } },
            { key: 'tokenVar', label: 'Token de acceso (nombre de la variable secreta)', kind: 'secretVar', required: true, placeholder: 'META_TOKEN_JEFE_IA', showWhen: { key: 'canalTipo', in: ['whatsapp'], dflt: 'whatsapp' } },
            { key: 'botNombre', label: 'Nombre del bot de Telegram', kind: 'text', required: true, placeholder: 'mi_agente_bot', help: 'Telegram: se crea con @BotFather.', showWhen: { key: 'canalTipo', in: ['telegram'] } },
            { key: 'telegramTokenVar', label: 'Token del bot (nombre de la variable secreta)', kind: 'secretVar', required: true, placeholder: 'TELEGRAM_TOKEN_MI_AGENTE', showWhen: { key: 'canalTipo', in: ['telegram'] } },
            { key: 'appId', label: 'App ID (Microsoft Teams)', kind: 'text', required: true, placeholder: '00000000-0000-0000-0000-000000000000', help: 'Teams: ID de la aplicación registrada en Azure (Bot Framework).', showWhen: { key: 'canalTipo', in: ['teams'] } },
            { key: 'teamsSecretVar', label: 'Secreto de la app (nombre de la variable secreta)', kind: 'secretVar', required: true, placeholder: 'TEAMS_SECRET_MI_AGENTE', showWhen: { key: 'canalTipo', in: ['teams'] } },
            { key: 'ruta', label: 'Ruta del endpoint', kind: 'text', required: true, placeholder: '/api/v1/chat/mi_agente', help: 'Web / API REST: ruta que llamará la página o el sistema cliente.', showWhen: { key: 'canalTipo', in: ['web'] } },
            { key: 'claveVar', label: 'Clave de la API (nombre de la variable secreta)', kind: 'secretVar', required: true, placeholder: 'API_KEY_MI_AGENTE', showWhen: { key: 'canalTipo', in: ['web'] } },
        ],
        defaults: () => ({ canalTipo: 'whatsapp', nombreNumero: '', phoneNumberId: '', wabaId: '', tokenVar: '' }),
    },
    mensaje: {
        type: 'mensaje', label: 'Mensaje', group: 'Conversación', icon: 'chat', color: '#0b5cad', hasInput: true,
        help: 'Envía un texto al cliente y sigue al siguiente paso. Puedes usar variables como {{nombre}}.',
        fields: [{ key: 'texto', label: 'Texto', kind: 'textarea', required: true, placeholder: 'Hola {{nombre}}, ¿en qué te ayudo?' }],
        defaults: () => ({ texto: 'Hola {{nombre}} 👋' }),
    },
    menu: {
        type: 'menu', label: 'Menú', group: 'Conversación', icon: 'menu', color: '#c08a00', hasInput: true,
        help: 'Muestra opciones para que el cliente elija. Cada opción tiene su propia salida. Hasta 3 se ven como botones; más de 3, como lista.',
        fields: [
            { key: 'titulo', label: 'Título', kind: 'textarea', required: true, placeholder: '¿Qué necesitas?' },
            { key: 'boton', label: 'Texto del botón (lista)', kind: 'text', placeholder: 'Ver opciones' },
            { key: 'variable', label: 'Guardar la opción elegida en la variable (opcional)', kind: 'text', placeholder: 'anio' },
            {
                key: 'habilidades', label: '¿Cada opción es una habilidad del agente?', kind: 'select',
                options: [{ value: 'si', label: 'Sí: cada opción se vincula a una habilidad' }, { value: '', label: 'No: es un submenú o una pregunta' }],
                help: 'Úsalo en el menú principal. Al Publicar, las habilidades que no existan se crean en el portal.',
            },
        ],
        defaults: () => ({ titulo: '¿Qué necesitas?', boton: 'Ver opciones', habilidades: 'si', options: [{ id: 'op1', title: 'Opción 1', skillCode: 'opcion_1' }] }),
    },
    pregunta: {
        type: 'pregunta', label: 'Pregunta', group: 'Conversación', icon: 'help', color: '#0e7490', hasInput: true,
        help: 'Hace una pregunta, espera la respuesta del cliente y la guarda en una variable para usarla después ({{variable}}).',
        fields: [
            { key: 'texto', label: 'Pregunta', kind: 'textarea', required: true, placeholder: '¿Cuál es tu número de pedido?' },
            { key: 'variable', label: 'Guardar la respuesta en la variable', kind: 'text', required: true, placeholder: 'pedido' },
            { key: 'formato', label: 'Formato esperado (opcional)', kind: 'select', options: exports.FORMATOS_PREGUNTA, help: 'Si eliges un formato, aparece la salida «Formato inválido» para pedir el dato otra vez.' },
        ],
        defaults: () => ({ texto: '¿Cuál es tu nombre?', variable: 'nombre' }),
    },
    condicion: {
        type: 'condicion', label: 'Condición', group: 'Lógica', icon: 'branch', color: '#be185d', hasInput: true,
        help: 'Decide el camino según una variable: si se cumple sale por "Sí", si no por "No".',
        fields: [
            { key: 'campo', label: 'Variable a revisar', kind: 'text', required: true, placeholder: 'mensaje' },
            { key: 'operador', label: 'Operador', kind: 'select', required: true, options: exports.OPERADORES },
            { key: 'valor', label: 'Valor', kind: 'text', placeholder: 'hola' },
        ],
        defaults: () => ({ campo: 'mensaje', operador: 'contiene', valor: '' }),
    },
    habilidad: {
        type: 'habilidad', label: 'Habilidad', group: 'Inteligencia', icon: 'bolt', color: '#b45309', hasInput: true,
        help: 'Ejecuta una habilidad del agente (consultar, registrar…). Si está activa o no se gobierna desde el portal (Habilidades y Políticas).',
        fields: [{ key: 'codigo', label: 'Código de la habilidad', kind: 'skill', required: true, placeholder: 'consultar_pedido' }],
        defaults: () => ({ codigo: '' }),
    },
    agente_ia: {
        type: 'agente_ia', label: 'Agente IA (AgentCore)', group: 'Inteligencia', icon: 'spark', color: '#4338ca', hasInput: true,
        help: 'Pasa la conversación a un agente de IA en Amazon Bedrock AgentCore. Cuando el cliente termina, vuelve por la salida "Volver al menú".',
        fields: [
            { key: 'harnessArn', label: 'ARN del harness', kind: 'text', required: true, placeholder: 'arn:aws:bedrock-agentcore:us-east-1:…:runtime/…' },
            { key: 'qualifier', label: 'Endpoint (qualifier, opcional)', kind: 'text', placeholder: 'DEFAULT' },
            {
                key: 'credencialAws', label: 'Credencial AWS', kind: 'text', placeholder: 'La del servidor (por defecto)',
                help: 'Arrastra una conexión AWS de «Conexiones definidas» para usar sus claves al consultar el agente. No se escribe a mano.',
            },
            { key: 'saludo', label: 'Mensaje de bienvenida (opcional)', kind: 'textarea', placeholder: 'Escríbeme con tus palabras. Para volver al menú escribe menú.' },
            { key: 'salida', label: 'Mensaje al salir (opcional)', kind: 'textarea', placeholder: 'Listo, salimos de la conversación 👋' },
            {
                key: 'salidaAsesor', label: '¿Puede pedir un asesor?', kind: 'select',
                options: [{ value: '', label: 'No' }, { value: 'si', label: 'Sí: agrega la salida «Necesito un asesor»' }],
                help: 'Si el cliente escribe «asesor» (o toca «Necesito un asesor»), el flujo sigue por la salida «Necesito un asesor».',
            },
            { key: 'skillCode', label: 'Habilidad vinculada (opcional)', kind: 'skill', placeholder: 'agente_ia', help: 'Si la indicas, Publicar crea esa habilidad cuando no exista.' },
        ],
        defaults: () => ({ harnessArn: '', qualifier: '', saludo: '', salida: '', salidaAsesor: '', skillCode: '' }),
    },
    escalar: {
        type: 'escalar', label: 'Escalar a asesor', group: 'Cierre', icon: 'headset', color: '#dc2626', hasInput: true,
        help: 'Transfiere la conversación a una persona del equipo. Desde ese momento el bot guarda silencio y la conversación no se cierra por inactividad. Cuando el asesor termina, el flujo sigue por «Cuando el asesor termina».',
        fields: [
            { key: 'texto', label: 'Texto de espera', kind: 'textarea', required: true, placeholder: 'Te comunico con un asesor…' },
            { key: 'horario', label: 'Horario de atención (informativo)', kind: 'text', placeholder: 'Lunes a viernes, 8:00 a. m. a 5:00 p. m.' },
        ],
        defaults: () => ({ texto: 'Te comunico con un asesor, en un momento te atiende.', horario: '' }),
    },
    fin: {
        type: 'fin', label: 'Fin', group: 'Cierre', icon: 'flag', color: '#475569', hasInput: true,
        help: 'Termina la conversación con un mensaje de despedida.',
        fields: [{ key: 'texto', label: 'Mensaje de cierre', kind: 'textarea', required: true, placeholder: '¡Gracias por escribirnos!' }],
        defaults: () => ({ texto: '¡Gracias por escribirnos! 👋' }),
    },
    otp: {
        type: 'otp', label: 'Autenticación OTP', group: 'Seguridad y datos', icon: 'lock', color: '#0f766e', hasInput: true,
        help: 'Envía un código de verificación por WhatsApp y espera que el cliente lo escriba. Tiene cuatro salidas: verificado, código incorrecto, código vencido y bloqueado por demasiados intentos. El código nunca se guarda en el flujo.',
        fields: [
            { key: 'texto', label: 'Mensaje al enviar el código', kind: 'textarea', required: true, placeholder: 'Te enviamos un código de 6 dígitos…' },
            { key: 'digitos', label: 'Dígitos del código', kind: 'text', placeholder: '6' },
            { key: 'vencimientoMin', label: 'Vence en (minutos)', kind: 'text', required: true, placeholder: '5' },
            { key: 'maxIntentos', label: 'Intentos fallidos antes de bloquear', kind: 'text', required: true, placeholder: '3', help: 'Al superarlos, sale por «Bloqueado» y la persona debe pedir ayuda a una persona del equipo.' },
            { key: 'servicioVar', label: 'Servicio de códigos (nombre de la variable secreta)', kind: 'secretVar', placeholder: 'OTP_BOT_TOKEN' },
        ],
        defaults: () => ({ texto: 'Te enviamos un código de verificación de 6 dígitos por WhatsApp. Escríbelo aquí. Vence en 5 minutos.', digitos: '6', vencimientoMin: '5', maxIntentos: '3', servicioVar: '' }),
    },
    servicio: {
        type: 'servicio', label: 'Consulta a servicio (API/ETL)', group: 'Seguridad y datos', icon: 'bolt', color: '#0369a1', hasInput: true,
        help: 'Llama a un servicio externo (API, ETL) y guarda el resultado en una variable. Sale por «Correcto», «Sin datos» o «Error del servicio». En «Probar flujo» devuelve el valor de ejemplo.',
        fields: [
            { key: 'servicio', label: 'Nombre del servicio', kind: 'text', required: true, placeholder: 'ETL · días de vacaciones' },
            { key: 'ruta', label: 'Ruta o descripción (sin datos secretos)', kind: 'text', placeholder: 'GET /vacaciones/{cédula}' },
            { key: 'variableSalida', label: 'Guardar el resultado en la variable', kind: 'text', required: true, placeholder: 'dias_vacaciones' },
            { key: 'ejemplo', label: 'Valor de ejemplo (solo para Probar flujo)', kind: 'text', placeholder: '12' },
            { key: 'apiKeyVar', label: 'Credencial (nombre de la variable secreta)', kind: 'secretVar', placeholder: 'ETL_TOKEN' },
            { key: 'skillCode', label: 'Habilidad vinculada (opcional)', kind: 'skill', placeholder: 'consultar_vacaciones', help: 'Si la indicas, Publicar crea esa habilidad cuando no exista.' },
        ],
        defaults: () => ({ servicio: '', ruta: '', variableSalida: 'resultado', ejemplo: 'ejemplo', apiKeyVar: '' }),
    },
    documento: {
        type: 'documento', label: 'Enviar documento (PDF)', group: 'Conversación', icon: 'chat', color: '#9333ea', hasInput: true,
        help: 'Envía un archivo PDF al cliente por WhatsApp, con un texto de acompañamiento. En «Probar flujo» solo se simula el envío.',
        fields: [
            { key: 'archivo', label: 'Nombre del archivo', kind: 'text', required: true, placeholder: 'Comprobante_{{mes}}.pdf' },
            { key: 'texto', label: 'Texto que acompaña al archivo', kind: 'textarea', placeholder: '📄 Tu documento.' },
        ],
        defaults: () => ({ archivo: 'documento.pdf', texto: '' }),
    },
    fecha: {
        type: 'fecha', label: 'Fecha (calendario)', group: 'Conversación', icon: 'help', color: '#0891b2', hasInput: true,
        help: 'Muestra un botón que abre un calendario para que el cliente elija una fecha y la guarda en una variable. En «Probar flujo» se simula con una fecha.',
        fields: [
            { key: 'texto', label: 'Texto del mensaje', kind: 'textarea', required: true, placeholder: 'Toca el botón y elige el día…' },
            { key: 'boton', label: 'Texto del botón', kind: 'text', placeholder: 'Elegir fecha' },
            { key: 'variable', label: 'Guardar la fecha en la variable', kind: 'text', required: true, placeholder: 'fecha_inicio' },
            { key: 'reglas', label: 'Reglas del calendario', kind: 'text', placeholder: 'Desde hoy hasta 1 año; sin domingos ni festivos' },
        ],
        defaults: () => ({ texto: 'Elige la fecha en el calendario.', boton: 'Elegir fecha', variable: 'fecha', reglas: '' }),
    },
    temporizador: {
        type: 'temporizador', label: 'Esperar inactividad', group: 'Lógica', icon: 'actualizar', color: '#a16207', hasInput: false,
        help: 'Vigila la conversación entera: si el cliente deja de escribir los minutos indicados, el flujo sigue por «Al vencer» (aviso y cierre). No tiene entrada porque se activa solo, desde cualquier espera. No aplica mientras atiende un asesor.',
        fields: [{ key: 'minutos', label: 'Minutos de silencio', kind: 'text', required: true, placeholder: '10' }],
        defaults: () => ({ minutos: '10' }),
    },
    nota: {
        type: 'nota', label: 'Nota / Grupo', group: 'Anotación', icon: 'menu', color: '#64748b', hasInput: false,
        help: 'Solo una anotación visual: un recuadro con título y texto para agrupar y explicar pasos. No hace nada en el flujo ni se puede conectar.',
        fields: [
            { key: 'titulo', label: 'Título', kind: 'text', placeholder: 'Autenticación' },
            { key: 'texto', label: 'Texto de la nota', kind: 'textarea', placeholder: 'Qué ocurre en este grupo…' },
            { key: 'color', label: 'Color', kind: 'select', options: Object.keys(exports.NOTE_COLORS).map((k) => ({ value: k, label: k })) },
            { key: 'ancho', label: 'Ancho (px)', kind: 'text', placeholder: '520' },
            { key: 'alto', label: 'Alto (px)', kind: 'text', placeholder: '260' },
        ],
        defaults: () => ({ titulo: 'Grupo', texto: '', color: 'azul', ancho: '520', alto: '260' }),
    },
};
function nodeTitle(n) {
    const e = (n.data['etiqueta'] ?? '').toString().trim();
    return e || exports.NODE_SPECS[n.type].label;
}
exports.PALETTE_GROUPS = ['Conexión', 'Conversación', 'Lógica', 'Seguridad y datos', 'Inteligencia', 'Cierre', 'Anotación'];
function cumpleFormato(formato, texto) {
    const t = (texto ?? '').trim();
    switch (formato) {
        case 'cedula': return /^\d{5,15}$/.test(t);
        case 'celular': return /^(\+?57)?\d{10}$/.test(t.replace(/[\s-]/g, ''));
        case 'codigo6': return /^\d{6}$/.test(t);
        default: return true;
    }
}
function outputsOf(n) {
    switch (n.type) {
        case 'menu': return (n.data.options ?? []).map((o, i) => ({ id: 'opt:' + o.id, label: o.title || `Opción ${i + 1}` }));
        case 'condicion': return [{ id: 'si', label: 'Sí' }, { id: 'no', label: 'No' }];
        case 'agente_ia': return n.data['salidaAsesor'] === 'si' ? [{ id: 'out', label: 'Volver al menú' }, { id: 'asesor', label: 'Necesito un asesor' }] : [{ id: 'out', label: 'Volver al menú' }];
        case 'escalar': return [{ id: 'out', label: 'Cuando el asesor termina' }];
        case 'pregunta': return n.data['formato'] ? [{ id: 'out', label: 'Siguiente' }, { id: 'invalido', label: 'Formato inválido' }] : [{ id: 'out', label: 'Siguiente' }];
        case 'otp': return [{ id: 'ok', label: 'Verificado' }, { id: 'incorrecto', label: 'Código incorrecto' }, { id: 'vencido', label: 'Código vencido' }, { id: 'bloqueado', label: 'Bloqueado' }];
        case 'servicio': return [{ id: 'ok', label: 'Correcto' }, { id: 'sin_datos', label: 'Sin datos' }, { id: 'error', label: 'Error del servicio' }];
        case 'temporizador': return [{ id: 'vencio', label: 'Al vencer' }];
        case 'fin':
        case 'nota': return [];
        default: return [{ id: 'out', label: 'Siguiente' }];
    }
}
exports.NODE_W = 232;
exports.HEAD_H = 40;
exports.BODY_H = 34;
exports.PORT_H = 24;
const num = (v, d) => { const k = Number(v); return Number.isFinite(k) && k > 0 ? k : d; };
function nodeWidth(n) { return n.type === 'nota' ? Math.max(160, num(n.data['ancho'], 520)) : exports.NODE_W; }
function nodeHeight(n) {
    if (n.type === 'nota')
        return Math.max(60, num(n.data['alto'], 260));
    return exports.HEAD_H + exports.BODY_H + Math.max(outputsOf(n).length, 1) * exports.PORT_H + 6;
}
function inPortPos(n) { return { x: n.x, y: n.y + exports.HEAD_H / 2 }; }
function outPortPos(n, portId) {
    const i = Math.max(0, outputsOf(n).findIndex((p) => p.id === portId));
    return { x: n.x + exports.NODE_W, y: n.y + exports.HEAD_H + exports.BODY_H + i * exports.PORT_H + exports.PORT_H / 2 };
}
function uid(prefix = 'n') {
    return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}
function newNode(type, x, y) {
    return { id: uid(type.slice(0, 3)), type, x: Math.round(x), y: Math.round(y), data: exports.NODE_SPECS[type].defaults() };
}
function flujoInicial(agentCode) {
    return {
        nodes: [{
                id: 'entrada', type: 'webhook', x: 60, y: 200,
                data: { entradaTipo: 'webhook', path: `/webhook/${agentCode}`, verifyTokenVar: `META_VERIFY_${agentCode.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`, evento: 'Mensaje entrante', etiqueta: 'Inicio' },
            }],
        connections: [],
        view: { x: 40, y: 40, zoom: 1 },
    };
}
function esSoloAgente(def) {
    const nodos = def.nodes.filter((n) => n.type !== 'nota');
    if (!nodos.some((n) => n.type === 'agente_ia'))
        return false;
    const canalOtro = nodos.some((n) => (n.type === 'canal' && (n.data['canalTipo'] || 'whatsapp') !== 'agentcore') || n.type === 'meta');
    if (canalOtro)
        return false;
    return nodos.every((n) => ['webhook', 'canal', 'agente_ia', 'fin'].includes(n.type));
}
function flujoSoloAgente(agentCode) {
    const base = flujoInicial(agentCode);
    const agente = { id: 'agente', type: 'agente_ia', x: 360, y: 200, data: { ...exports.NODE_SPECS.agente_ia.defaults(), etiqueta: 'Agente de AgentCore' } };
    return { ...base, nodes: [...base.nodes, agente], connections: [{ id: 'c_entrada_out', from: 'entrada', out: 'out', to: 'agente' }] };
}
function sampleFlow(agentCode, agentName) {
    const n = (id, type, x, y, data) => ({ id, type, x, y, data });
    const nodes = [
        n('webhook', 'webhook', 40, 200, { entradaTipo: 'webhook', path: `/webhook/${agentCode}`, verifyTokenVar: `META_VERIFY_${agentCode.toUpperCase()}`, evento: 'Mensaje entrante' }),
        n('meta', 'canal', 320, 200, { canalTipo: 'whatsapp', nombreNumero: 'Número de pruebas', phoneNumberId: '000000000000000', wabaId: '000000000000000', tokenVar: `META_TOKEN_${agentCode.toUpperCase()}` }),
        n('bienvenida', 'mensaje', 600, 200, { texto: `Hola {{nombre}} 👋, soy ${agentName}. Estoy aquí para ayudarte.` }),
        n('menu', 'menu', 880, 180, {
            titulo: '¿En qué te puedo ayudar?', boton: 'Ver opciones', habilidades: 'si',
            options: [{ id: 'info', title: 'Información', skillCode: 'informacion' }, { id: 'asesor', title: 'Hablar con asesor', skillCode: 'hablar_con_asesor' }],
        }),
        n('info', 'mensaje', 1180, 80, { texto: 'Atendemos de lunes a viernes de 8:00 a. m. a 6:00 p. m.' }),
        n('asesor', 'escalar', 1180, 300, { texto: 'Te comunico con un asesor, en un momento te atiende.' }),
        n('fin', 'fin', 1480, 200, { texto: '¡Gracias por escribirnos! 👋' }),
    ];
    const c = (from, out, to) => ({ id: `c_${from}_${out.replace(':', '_')}`, from, out, to });
    return {
        nodes,
        connections: [
            c('webhook', 'out', 'meta'), c('meta', 'out', 'bienvenida'), c('bienvenida', 'out', 'menu'),
            c('menu', 'opt:info', 'info'), c('menu', 'opt:asesor', 'asesor'), c('info', 'out', 'fin'), c('asesor', 'out', 'fin'),
        ],
        view: { x: 30, y: 20, zoom: 0.8 },
    };
}
const VAR_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
const VAR_CONEXION = /^CONEXION:CON-\d{4,}(:VERIFY)?$/;
exports.CAMPOS_VINCULADOS = {
    canal: ['canalTipo', 'nombreNumero', 'phoneNumberId', 'wabaId', 'tokenVar'],
    agente_ia: ['harnessArn', 'qualifier'],
    webhook: ['entradaTipo', 'path', 'verifyTokenVar', 'evento'],
};
function webhookPathDe(c) {
    return (c.config['webhookPath'] ?? '').trim() || `/webhook/meta/${c.ref.toLowerCase()}`;
}
function datosWebhookDeConexion(c) {
    return {
        conexionId: c.id, conexionRef: c.ref, conexionNombre: c.nombre,
        entradaTipo: 'webhook', path: webhookPathDe(c), verifyTokenVar: `CONEXION:${c.ref}:VERIFY`, evento: 'Mensaje entrante de WhatsApp',
    };
}
function datosAwsDeConexion(c) {
    const region = c.config['region'] ?? '';
    return { awsConexionId: c.id, awsConexionRef: c.ref, credencialAws: `${c.ref} · ${c.nombre}${region ? ` (${region})` : ''}` };
}
function nodoParaConexion(t) {
    return t === 'META_WHATSAPP' ? 'canal' : t === 'AGENTCORE' ? 'agente_ia' : null;
}
function datosDeConexion(c) {
    const base = { conexionId: c.id, conexionRef: c.ref, conexionNombre: c.nombre };
    if (c.tipo === 'META_WHATSAPP') {
        return { ...base, canalTipo: 'whatsapp', nombreNumero: c.config['nombreNumero'] ?? '', phoneNumberId: c.config['phoneNumberId'] ?? '', wabaId: c.config['wabaId'] ?? '', tokenVar: `CONEXION:${c.ref}` };
    }
    if (c.tipo === 'AGENTCORE')
        return { ...base, harnessArn: c.config['harnessArn'] ?? '', qualifier: c.config['qualifier'] ?? '' };
    return base;
}
function refrescarConexiones(def, disponibles) {
    const porId = new Map(disponibles.map((c) => [c.id, c]));
    const noDisponibles = [];
    const nodes = def.nodes.map((n0) => {
        let n = n0;
        const awsId = (n.data['awsConexionId'] ?? '').toString();
        if (awsId) {
            const a = porId.get(awsId);
            if (a && a.tipo === 'AWS' && n.type === 'agente_ia')
                n = { ...n, data: { ...n.data, ...datosAwsDeConexion(a) } };
            else
                noDisponibles.push(n.id);
        }
        const id = (n.data['conexionId'] ?? '').toString();
        if (!id)
            return n;
        const c = porId.get(id);
        if (c && c.tipo === 'META_WHATSAPP' && n.type === 'webhook')
            return { ...n, data: { ...n.data, ...datosWebhookDeConexion(c) } };
        if (!c || nodoParaConexion(c.tipo) !== n.type) {
            noDisponibles.push(n.id);
            return n;
        }
        return { ...n, data: { ...n.data, ...datosDeConexion(c) } };
    });
    return { def: { ...def, nodes }, noDisponibles };
}
function validate(entrada, noDisponibles = []) {
    const def = normalizeFlow(entrada);
    const out = [];
    const byId = new Map(def.nodes.map((n) => [n.id, n]));
    const name = (n) => `«${nodeTitle(n)}»`;
    if (def.nodes.length > exports.MAX_NODOS)
        out.push({ level: 'error', text: `El flujo tiene ${def.nodes.length} nodos; el máximo es ${exports.MAX_NODOS}.` });
    const webhooks = def.nodes.filter((n) => n.type === 'webhook');
    if (webhooks.length === 0)
        out.push({ level: 'error', text: 'Falta el «Inicio de la conversación»: arrástralo desde la paleta (grupo Conexión).' });
    if (webhooks.length > 1)
        for (const w of webhooks.slice(1))
            out.push({ level: 'error', nodeId: w.id, text: 'Solo puede haber un «Inicio de la conversación»; elimina los demás.' });
    if (!def.nodes.some((n) => n.type === 'canal') && !esSoloAgente(def))
        out.push({ level: 'warn', text: 'No hay nodo Canal: el flujo no sabe por dónde conversar.' });
    for (const id of new Set(noDisponibles)) {
        const n = byId.get(id);
        if (n)
            out.push({ level: 'error', nodeId: id, text: `${name(n)}: Conexión no disponible (${[n.data['conexionRef'], n.data['awsConexionRef']].filter(Boolean).join(' / ') || 'sin ref'}): está inactiva o ya no está compartida contigo.` });
    }
    for (const n of def.nodes) {
        const spec = exports.NODE_SPECS[n.type];
        for (const f of spec.fields) {
            if (!fieldVisible(f, n.data))
                continue;
            const v = (n.data[f.key] ?? '').toString().trim();
            if (f.key === 'valor' && n.type === 'condicion' && SIN_VALOR.has(n.data['operador']))
                continue;
            if (f.required && !v)
                out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: falta «${f.label}».` });
            if (f.kind === 'secretVar' && v && !VAR_NAME.test(v) && !((f.key === 'tokenVar' || f.key === 'verifyTokenVar') && VAR_CONEXION.test(v))) {
                out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: «${v}» no parece un nombre de variable (usa MAYÚSCULAS y _ , p. ej. META_TOKEN_JEFE_IA). Nunca pegues el secreto aquí.` });
            }
        }
        if (n.type === 'condicion' && !SIN_VALOR.has(n.data['operador']) && !(n.data['valor'] ?? '').trim()) {
            out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: falta el «Valor» a comparar.` });
        }
        for (const [type, key, label] of [['otp', 'vencimientoMin', 'Vence en (minutos)'], ['otp', 'maxIntentos', 'Intentos fallidos'], ['temporizador', 'minutos', 'Minutos de silencio']]) {
            if (n.type === type) {
                const k = Number((n.data[key] ?? '').toString().trim());
                if (!(Number.isInteger(k) && k > 0))
                    out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: «${label}» debe ser un número entero mayor que 0.` });
            }
        }
        if (n.type === 'menu') {
            const ops = n.data.options ?? [];
            if (!ops.length)
                out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: agrega al menos una opción.` });
            if (ops.length > exports.MAX_OPCIONES_MENU)
                out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: máximo ${exports.MAX_OPCIONES_MENU} opciones.` });
            const ids = new Set();
            const codigos = new Set();
            if (n.data['habilidades'] === 'si') {
                ops.forEach((o) => {
                    const code = (o.skillCode ?? '').trim();
                    if (!exports.CODIGO_HABILIDAD.test(code))
                        out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: la opción «${o.title}» necesita un código de habilidad válido (minúsculas, números y _).` });
                    else if (codigos.has(code))
                        out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: el código de habilidad «${code}» está repetido.` });
                    codigos.add(code);
                });
            }
            ops.forEach((o, i) => {
                if (!o.id.trim() || !o.title.trim())
                    out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: la opción ${i + 1} está vacía (necesita id y título).` });
                if (o.title.length > 24)
                    out.push({ level: 'warn', nodeId: n.id, text: `${name(n)}: «${o.title}» supera 24 caracteres; WhatsApp lo recorta.` });
                if (ids.has(o.id))
                    out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: el id «${o.id}» está repetido.` });
                ids.add(o.id);
            });
        }
    }
    for (const n of def.nodes) {
        for (const p of outputsOf(n)) {
            if (!def.connections.some((c) => c.from === n.id && c.out === p.id)) {
                if (n.type === 'escalar')
                    continue;
                out.push({ level: 'warn', nodeId: n.id, text: `${name(n)}: la salida «${p.label}» no lleva a ningún paso.` });
            }
        }
    }
    const timers = def.nodes.filter((n) => n.type === 'temporizador');
    for (const t of timers.slice(1))
        out.push({ level: 'warn', nodeId: t.id, text: 'Hay más de un Temporizador de inactividad; el simulador usa solo el primero.' });
    if (webhooks.length === 1) {
        const roots = [webhooks[0].id, ...timers.map((t) => t.id)];
        const seen = new Set(roots);
        const queue = [...roots];
        while (queue.length) {
            const id = queue.shift();
            for (const c of def.connections)
                if (c.from === id && !seen.has(c.to) && byId.has(c.to)) {
                    seen.add(c.to);
                    queue.push(c.to);
                }
        }
        for (const n of def.nodes)
            if (n.type !== 'nota' && !seen.has(n.id))
                out.push({ level: 'error', nodeId: n.id, text: `${name(n)}: no se puede alcanzar desde el Webhook; conéctalo o elimínalo.` });
    }
    for (const comp of cycles(def)) {
        if (!comp.some((id) => ['pregunta', 'menu', 'otp', 'fecha', 'agente_ia', 'escalar'].includes(byId.get(id)?.type ?? ''))) {
            out.push({ level: 'warn', nodeId: comp[0], text: 'Hay un ciclo sin una pausa (Pregunta, Menú, Fecha, OTP, Agente IA o Asesor): el bot se repetiría sin esperar al cliente.' });
        }
    }
    return out;
}
function cycles(def) {
    const adj = new Map();
    for (const n of def.nodes)
        adj.set(n.id, []);
    for (const c of def.connections)
        adj.get(c.from)?.push(c.to);
    let idx = 0;
    const index = new Map(), low = new Map(), stack = [], on = new Set();
    const res = [];
    const strong = (v) => {
        index.set(v, idx);
        low.set(v, idx);
        idx++;
        stack.push(v);
        on.add(v);
        for (const w of adj.get(v) ?? []) {
            if (!index.has(w)) {
                strong(w);
                low.set(v, Math.min(low.get(v), low.get(w)));
            }
            else if (on.has(w))
                low.set(v, Math.min(low.get(v), index.get(w)));
        }
        if (low.get(v) === index.get(v)) {
            const comp = [];
            let w;
            do {
                w = stack.pop();
                on.delete(w);
                comp.push(w);
            } while (w !== v);
            if (comp.length > 1 || (adj.get(v) ?? []).includes(v))
                res.push(comp);
        }
    };
    for (const n of def.nodes)
        if (!index.has(n.id))
            strong(n.id);
    return res;
}
function extraerCapacidades(def) {
    const res = new Map();
    const add = (c) => { if (exports.CODIGO_HABILIDAD.test(c.codigo) && !res.has(c.codigo))
        res.set(c.codigo, c); };
    const t = (v) => (v === undefined || v === null ? '' : String(v)).trim();
    for (const n of normalizeFlow(def).nodes) {
        const d = n.data;
        if (n.type === 'menu') {
            const todas = t(d['habilidades']) === 'si';
            for (const o of d.options ?? []) {
                const codigo = t(o.skillCode) || (todas ? slugCodigo(t(o.title)) : '');
                if (codigo)
                    add({ codigo, nombre: t(o.title) || codigo, descripcion: t(o.desc), fuente: 'menu' });
            }
        }
        else if (n.type === 'habilidad') {
            const codigo = t(d['codigo']);
            add({ codigo, nombre: t(d['etiqueta']) || codigo.replace(/_/g, ' '), descripcion: '', fuente: 'habilidad' });
        }
        else if (n.type === 'agente_ia' || n.type === 'servicio') {
            const codigo = t(d['skillCode']);
            if (codigo)
                add({ codigo, nombre: t(d['etiqueta']) || t(d['servicio']) || codigo.replace(/_/g, ' '), descripcion: t(d['ruta']), fuente: n.type });
        }
    }
    return [...res.values()];
}
function interpolate(text, vars) {
    return (text ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}
function evalCondition(data, vars) {
    const actual = (vars[(data['campo'] ?? '').trim()] ?? '').toString().trim().toLowerCase();
    const valor = (data['valor'] ?? '').toString().trim().toLowerCase();
    switch (data['operador']) {
        case 'igual': return actual === valor;
        case 'distinto': return actual !== valor;
        case 'contiene': return actual.includes(valor);
        case 'empieza': return actual.startsWith(valor);
        case 'vacio': return !actual;
        case 'no_vacio': return !!actual;
        default: return false;
    }
}
//# sourceMappingURL=flow-model.js.map