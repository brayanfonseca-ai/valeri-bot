/** Etiquetas de negocio de Paula (flujos del bot, acciones de auditoría, estados). */

/** Flujos reales del bot (campo `flow` de la sesión). Los desconocidos se muestran legibles, sin romper. */
const FLOWS: Record<string, string> = {
  MENU_PRINCIPAL: 'Menú principal',
  MENU: 'Menú principal',
  AGENTE_IA: 'Agente IA',
  ASESOR_HUMANO: 'Asesor humano',
  EXTRACTO_ANIO: 'Extracto: selección de año',
  EXTRACTO_MES: 'Extracto: selección de mes',
  EXTRACTO: 'Consulta de extracto',
  RETENCIONES: 'Certificados de retención',
  RETENCION_ANIO: 'Retenciones: selección de año',
  PQR: 'PQR',
  RADICAR_FACTURA: 'Radicar factura',
  PORTAL_ALIADOS: 'Portal Aliados',
  AUTENTICACION: 'Autenticación',
  OPTION_1: 'Opción 1: Extractos',
  OPTION_2: 'Opción 2: Retenciones',
  OPTION_3: 'Opción 3: Atención / PQR',
};

/** "EXTRACTO_ANIO" -> "Extracto anio" cuando no hay etiqueta definida. */
function legible(code: string): string {
  const t = code.replace(/[._]+/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : code;
}

export function flowLabel(flow: string | null | undefined): string {
  if (!flow) return 'Sin flujo';
  return FLOWS[flow] ?? FLOWS[flow.toUpperCase()] ?? legible(flow);
}

const STATUS: Record<string, string> = {
  CREATED: 'Creada', ACTIVE: 'Activa', PENDING_TIMEOUT: 'Por vencer', CLOSED: 'Cerrada', ERROR: 'Error',
};
export function statusLabel(status: string | null | undefined): string {
  return status ? STATUS[status] ?? status : '—';
}

const MODE: Record<string, string> = { AUTOMATIC: 'Paula (menú)', AGENT: 'Agente IA', MANUAL: 'Asesor' };
export function modeLabel(mode: string | null | undefined): string {
  return mode ? MODE[mode] ?? mode : '—';
}

const AUDIT: Record<string, string> = {
  SESSION_CREATED: 'Sesión creada',
  SESSION_REOPENED: 'Sesión reabierta',
  CONVERSATION_TAKEN: 'Conversación tomada',
  ASSIGNED: 'Asignada',
  REASSIGNED: 'Reasignada',
  MODE_CHANGED: 'Cambio de modo',
  HANDOFF_REQUESTED: 'Solicitud de asesor',
  RETURNED_TO_BOT: 'Devuelta a Paula',
  MESSAGE_SENT: 'Mensaje enviado',
  NOTE_ADDED: 'Nota interna',
  REACTIVATED: 'Conversación reactivada',
  MESSAGE_DELETED: 'Mensaje eliminado',
  SESSION_CLOSED: 'Sesión cerrada',
  SESSION_CLOSED_INACTIVITY: 'Cerrada por inactividad',
  TIMEOUT_WARNING_SENT: 'Aviso de inactividad',
  SESSION_ERROR: 'Error de sesión',
  AI_AGENT_STARTED: 'Agente IA iniciado',
  AI_AGENT_ENDED: 'Agente IA finalizado',
  'SESION.SALUDO_INICIAL': 'Saludo inicial',
  'AUTENTICACION.CONSULTAR_OWNER': 'Consulta de propietario',
  'AUTENTICACION.OWNER_NO_ENCONTRADO': 'Propietario no encontrado',
  'AUTENTICACION.OWNER_OK': 'Propietario autenticado',
};
export function auditActionLabel(action: string): string {
  return AUDIT[action] ?? legible(action);
}
