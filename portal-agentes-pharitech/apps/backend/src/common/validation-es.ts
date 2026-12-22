import { BadRequestException, ValidationError } from '@nestjs/common';

/**
 * Traduccion GLOBAL de los mensajes de class-validator al español (QA H-027). Se aplica en el
 * exceptionFactory del ValidationPipe (main.ts), asi cubre todos los DTOs sin tocarlos uno por uno.
 * - Si el DTO ya trae su propio mensaje (en español), se respeta.
 * - Los mensajes por defecto (en ingles) se reescriben con el nombre legible del campo.
 * La respuesta conserva la forma de Nest: { statusCode: 400, message: string[], error }.
 */

/** Nombre legible por propiedad (con articulo para que la frase quede natural). */
const CAMPOS: Record<string, string> = {
  name: 'el nombre', nombre: 'el nombre', displayName: 'el nombre visible', username: 'el usuario',
  email: 'el correo', password: 'la contraseña', description: 'la descripción', descripcion: 'la descripción',
  code: 'el código', companyId: 'la empresa', roleId: 'el rol', agentId: 'el agente', userId: 'el usuario',
  conexionId: 'la conexión', sessionId: 'la conversación', conversationId: 'la conversación',
  status: 'el estado', estado: 'el estado', type: 'el tipo', tipo: 'el tipo', mode: 'el modo', kind: 'el tipo',
  riskLevel: 'el nivel de riesgo', effect: 'el efecto', subjectType: 'el tipo de sujeto', reason: 'el motivo',
  validUntil: 'la fecha de vencimiento', dataScope: 'el alcance de datos', permissionIds: 'los permisos',
  enabled: 'la habilitación', toolRef: 'la referencia de herramienta', text: 'el texto', texto: 'el texto',
  titulo: 'el título', title: 'el título', category: 'la categoría', categoria: 'la categoría',
  bodyText: 'el cuerpo del mensaje', footerText: 'el pie del mensaje', phone: 'el teléfono', phoneE164: 'el teléfono',
  nit: 'el NIT', bsuid: 'el identificador de WhatsApp', clientMessageId: 'el identificador del mensaje',
  limit: 'el límite', limite: 'el límite', offset: 'el desplazamiento', page: 'la página', pageSize: 'el tamaño de página',
  q: 'la búsqueda', desde: 'la fecha «desde»', hasta: 'la fecha «hasta»', from: 'la fecha inicial', to: 'la fecha final',
  view: 'la vista', before: 'la referencia', config: 'la configuración', secretos: 'los secretos', definicion: 'la definición',
  arn: 'el identificador del agente en la nube', input: 'la entrada', events: 'los eventos', messages: 'los mensajes',
  source: 'el origen', externalId: 'el identificador externo', externalSessionId: 'el identificador de la sesión',
  channel: 'el canal', canalTipo: 'el tipo de canal', startedAt: 'la fecha de inicio', closedAt: 'la fecha de cierre',
  lastActivityAt: 'la última actividad', closeReason: 'el motivo de cierre', eventId: 'el identificador del evento',
  at: 'la fecha', messageType: 'el tipo de mensaje', mime: 'el tipo de archivo', tokensIn: 'los tokens de entrada',
  tokensOut: 'los tokens de salida', costUsd: 'el costo', latencyMs: 'la latencia', tool: 'la herramienta',
  includeTrace: 'la opción de traza', skills: 'las habilidades', recipients: 'los destinatarios', removeImage: 'quitar imagen',
  nivel: 'el nivel', enlace: 'el enlace', origenRef: 'la referencia de origen', clave: 'la clave', soloNoLeidas: 'solo no leídas',
  resultado: 'el resultado', actor: 'el actor', borrarSecretos: 'borrar secretos', activo: 'activo', archived: 'archivado',
  scaleX: 'la escala', offsetX: 'el desplazamiento horizontal', offsetY: 'el desplazamiento vertical',
};

function campo(prop: string, parent?: string): string {
  const base = CAMPOS[prop] ?? (/^\d+$/.test(prop) ? `el elemento ${Number(prop) + 1}` : `el campo «${prop}»`);
  return parent ? `${base} (en ${parent})` : base;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const num = (msg: string, i = 0) => (msg.match(/-?\d+(\.\d+)?/g) ?? [])[i] ?? '';

/** Mensaje por defecto de class-validator -> español. null si no se reconoce (se deja el original). */
function traducir(constraint: string, msg: string, prop: string, parent?: string): string | null {
  const c = campo(prop, parent);
  const C = cap(c);
  switch (constraint) {
    case 'whitelistValidation': return `${C} no está permitido.`;
    case 'isNotEmpty': return `${C} es obligatorio.`;
    case 'isDefined': return `${C} es obligatorio.`;
    case 'isEmail': return prop === 'email' ? 'El correo no es válido.' : `${C} debe ser un correo válido.`;
    case 'isString': return `${C} debe ser texto.`;
    case 'isInt': return `${C} debe ser un número entero.`;
    case 'isNumber': return `${C} debe ser un número.`;
    case 'isBoolean': return `${C} debe ser verdadero o falso.`;
    case 'isUuid': return `${C} no tiene un identificador válido.`;
    case 'isDateString': case 'isIso8601': return `${C} debe ser una fecha válida (AAAA-MM-DD).`;
    case 'isArray': return `${C} debe ser una lista.`;
    case 'isObject': return `${C} debe ser un objeto.`;
    case 'isIn': {
      const vals = msg.split(':').slice(1).join(':').trim();
      return vals ? `${C} debe ser uno de: ${vals}.` : `${C} no tiene un valor permitido.`;
    }
    case 'isEnum': return `${C} no tiene un valor permitido.`;
    case 'maxLength': return `${C} no puede superar ${num(msg)} caracteres.`;
    case 'minLength': return `${C} debe tener al menos ${num(msg)} caracteres.`;
    case 'isLength': {
      const n = msg.match(/\d+/g) ?? [];
      if (/longer than or equal/.test(msg)) return `${C} debe tener al menos ${n[0]} caracteres.`;
      if (/shorter than or equal/.test(msg)) return `${C} no puede superar ${n[0]} caracteres.`;
      return `${C} no tiene una longitud válida.`;
    }
    case 'max': return `${C} no puede ser mayor que ${num(msg)}.`;
    case 'min': return `${C} no puede ser menor que ${num(msg)}.`;
    case 'arrayMaxSize': return `${C} no puede tener más de ${num(msg)} elementos.`;
    case 'arrayMinSize': return `${C} debe tener al menos ${num(msg)} elemento(s).`;
    case 'arrayNotEmpty': return `${C} no puede estar vacío.`;
    case 'matches': return `${C} no tiene el formato esperado.`;
    case 'nestedValidation': return `${C} no es válido.`;
    default: return null;
  }
}

/** ¿Es el texto por defecto (en ingles) de class-validator para esta propiedad? */
function esPorDefecto(constraint: string, msg: string, prop: string): boolean {
  if (constraint === 'whitelistValidation') return /should not exist/.test(msg);
  return msg.startsWith(`${prop} `) || msg.startsWith(`each value in ${prop} `) || /^(each value in )?[\w.[\]]+ (must|should|has)/.test(msg);
}

export function mensajesValidacion(errors: ValidationError[], parent?: string): string[] {
  const out: string[] = [];
  for (const e of errors) {
    for (const [k, msg] of Object.entries(e.constraints ?? {})) {
      const t = esPorDefecto(k, msg, e.property) ? traducir(k, msg, e.property, parent) : null;
      out.push(t ?? msg);
    }
    if (e.children?.length) out.push(...mensajesValidacion(e.children, parent ? `${parent} › ${e.property}` : e.property));
  }
  return [...new Set(out)];
}

export function validationExceptionFactory(errors: ValidationError[]) {
  return new BadRequestException({ statusCode: 400, message: mensajesValidacion(errors), error: 'Solicitud inválida' });
}
