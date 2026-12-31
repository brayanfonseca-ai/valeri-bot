import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Nombre legible + tipo de un objeto identificado por su id legible (USR-, EMP-, AGT-…). */
export interface RefName { name: string; kind: string }

const KIND: Record<string, string> = {
  USR: 'Usuario', EMP: 'Empresa', AGT: 'Agente', HAB: 'Habilidad', ROL: 'Rol', POL: 'Política', PLT: 'Plantilla', CON: 'Conexión',
};

/**
 * Resuelve en lote ids legibles a nombres (una consulta por tipo, sin N+1). Lo usan el visor de
 * auditoria (actor y objeto por NOMBRE) y las notificaciones. Lo que no se encuentra no aparece en
 * el mapa: el llamador decide el texto de respaldo (p. ej. el propio codigo).
 */
@Injectable()
export class RefNamesService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(refs: Iterable<string | null | undefined>): Promise<Map<string, RefName>> {
    const by: Record<string, Set<string>> = {};
    const emails = new Set<string>();
    for (const r of refs) {
      if (!r) continue;
      const m = /^([A-Z]{3})-\d+$/.exec(r);
      if (m && KIND[m[1]]) (by[m[1]] ??= new Set()).add(r);
      else if (r.includes('@')) emails.add(r.toLowerCase());
    }
    const out = new Map<string, RefName>();
    const put = (rows: { ref: string; name: string }[], kind: string) => rows.forEach((x) => out.set(x.ref, { name: x.name, kind }));
    const list = (p: string) => [...(by[p] ?? [])];
    const tasks: Promise<void>[] = [];
    if (by.USR) tasks.push(this.prisma.user.findMany({ where: { ref: { in: list('USR') } }, select: { ref: true, displayName: true } }).then((r) => put(r.map((u) => ({ ref: u.ref, name: u.displayName })), KIND.USR)));
    if (emails.size) tasks.push(this.prisma.user.findMany({ where: { email: { in: [...emails] } }, select: { email: true, displayName: true } }).then((r) => r.forEach((u) => u.email && out.set(u.email, { name: u.displayName, kind: KIND.USR }))));
    if (by.EMP) tasks.push(this.prisma.company.findMany({ where: { ref: { in: list('EMP') } }, select: { ref: true, name: true } }).then((r) => put(r, KIND.EMP)));
    if (by.AGT) tasks.push(this.prisma.agent.findMany({ where: { ref: { in: list('AGT') } }, select: { ref: true, name: true } }).then((r) => put(r, KIND.AGT)));
    if (by.HAB) tasks.push(this.prisma.skill.findMany({ where: { ref: { in: list('HAB') } }, select: { ref: true, name: true } }).then((r) => put(r, KIND.HAB)));
    if (by.ROL) tasks.push(this.prisma.role.findMany({ where: { ref: { in: list('ROL') } }, select: { ref: true, name: true } }).then((r) => put(r, KIND.ROL)));
    if (by.POL) tasks.push(this.prisma.accessPolicySimple.findMany({ where: { ref: { in: list('POL') } }, select: { ref: true, name: true } }).then((r) => put(r, KIND.POL)));
    if (by.PLT) tasks.push(this.prisma.messageTemplate.findMany({ where: { ref: { in: list('PLT') } }, select: { ref: true, title: true } }).then((r) => put(r.map((t) => ({ ref: t.ref, name: t.title })), KIND.PLT)));
    if (by.CON) tasks.push(this.prisma.connection.findMany({ where: { ref: { in: list('CON') } }, select: { ref: true, nombre: true } }).then((r) => put(r.map((c) => ({ ref: c.ref, name: c.nombre })), KIND.CON)));
    await Promise.all(tasks);
    return out;
  }
}

/** Accion legible (es-CO) por tipo de evento. Lo que no esta aqui se muestra con su codigo. */
export const EVENT_LABEL: Record<string, string> = {
  LOGIN: 'Inicio de sesión',
  LOGIN_DENIED: 'Inicio de sesión fallido',
  LOGOUT: 'Cierre de sesión',
  PERMISSION_DENIED: 'Acceso denegado',
  CREATE_USER: 'Creó usuario', UPDATE_USER: 'Editó usuario', RESET_PASSWORD: 'Cambió la contraseña',
  SUSPEND_USER: 'Suspendió usuario', ACTIVATE_USER: 'Cambió el estado del usuario', DELETE_USER: 'Eliminó usuario',
  CREATE_COMPANY: 'Creó empresa', UPDATE_COMPANY: 'Editó empresa', DELETE_COMPANY: 'Eliminó empresa',
  CREATE_ROLE: 'Creó rol', DUPLICATE_ROLE: 'Duplicó rol', UPDATE_ROLE: 'Editó rol', SET_ROLE_PERMISSIONS: 'Cambió permisos del rol', DELETE_ROLE: 'Eliminó rol',
  CREATE_AGENT: 'Creó agente', UPDATE_AGENT: 'Editó agente', DELETE_AGENT: 'Eliminó agente',
  ENABLE_AGENT_COMPANY: 'Habilitó agente en empresa', DISABLE_AGENT_COMPANY: 'Retiró agente de empresa',
  ARCHIVE_AGENT: 'Archivó agente', RESTORE_AGENT: 'Restauró agente',
  AGENT_COVER_UPDATED: 'Cambió la imagen del agente', AGENT_COVER_ADJUSTED: 'Ajustó la imagen del agente', AGENT_COVER_REMOVED: 'Quitó la imagen del agente',
  CREATE_SKILL: 'Creó habilidad', UPDATE_SKILL: 'Editó habilidad', SET_SKILL_STATUS: 'Cambió el estado de la habilidad', DELETE_SKILL: 'Eliminó habilidad',
  ENABLE_SKILL_COMPANY: 'Habilitó habilidad en empresa', DISABLE_SKILL_COMPANY: 'Retiró habilidad de empresa',
  GRANT_SKILL: 'Concedió habilidad a rol', REVOKE_SKILL: 'Retiró habilidad de rol',
  ARCHIVE_SKILL: 'Archivó habilidad', RESTORE_SKILL: 'Restauró habilidad',
  CREATE_POLICY_ALLOW: 'Creó política (permitir)', CREATE_POLICY_DENY: 'Creó política (denegar)',
  SUSPEND_POLICY: 'Suspendió política', REACTIVATE_POLICY: 'Reactivó política', DELETE_POLICY: 'Eliminó política',
  CREATE_TEMPLATE: 'Creó plantilla', UPDATE_TEMPLATE: 'Editó plantilla', TEST_TEMPLATE: 'Probó plantilla',
  MASS_SEND_TEMPLATE: 'Envío masivo de plantilla', ARCHIVE_TEMPLATE: 'Archivó plantilla',
  AGENT_INGEST: 'Ingesta de conversaciones',
  CONEXION_CREAR: 'Creó conexión', CONEXION_EDITAR: 'Editó conexión', CONEXION_ESTADO: 'Cambió el estado de la conexión',
  CONEXION_COMPARTIR: 'Compartió conexión', CONEXION_RETIRAR: 'Retiró acceso a conexión', CONEXION_PROBAR: 'Probó conexión',
  DESARROLLO_FLUJO_CREADO: 'Creó flujo', DESARROLLO_FLUJO_ACTUALIZADO: 'Guardó flujo', DESARROLLO_PUBLICAR: 'Publicó flujo',
  DESARROLLO_PLANTILLA_CREADA: 'Creó plantilla de flujo', DESARROLLO_PLANTILLA_ACTUALIZADA: 'Actualizó plantilla de flujo',
  DESARROLLO_PLANTILLA_ELIMINADA: 'Eliminó plantilla de flujo', DESARROLLO_FLUJO_DESDE_PLANTILLA: 'Creó flujo desde plantilla',
  DESARROLLO_AGENTCORE_PROBAR: 'Probó agente en Desarrollo', CANAL_WHATSAPP_MENSAJE: 'Atendió mensaje de WhatsApp',
  CONEXION_VER_TOKEN: 'Vio el token de verificación de una conexión',
  CONEXION_APUNTAR_WEBHOOK: 'Apuntó el webhook de Meta a una conexión',
  CREATE_PERMISSION: 'Creó permiso', GRANT_PERMISSION: 'Concedió permiso',
};

/** Prefijos de acciones de conversacion (Paula/Valeri): PAULA_TAKE -> 'Paula · tomó la conversación'. */
const CONV_ACTION: Record<string, string> = {
  TAKE: 'tomó la conversación', ASSIGN: 'asignó la conversación', SEND: 'envió un mensaje', NOTE: 'agregó una nota',
  RETURN: 'devolvió la conversación al agente', CLOSE: 'cerró la conversación', DELETE_MESSAGE: 'eliminó un mensaje',
};

export function eventLabel(type: string): string {
  if (EVENT_LABEL[type]) return EVENT_LABEL[type];
  const m = /^(PAULA|VALERI)_(.+)$/.exec(type);
  if (m) {
    const who = m[1] === 'PAULA' ? 'Paula' : 'Valeri';
    const rest = m[2];
    if (CONV_ACTION[rest]) return `${who} · ${CONV_ACTION[rest]}`;
    if (rest.startsWith('DIR')) return `${who} · directorio (${rest.replace(/^DIR_?/, '').toLowerCase() || 'cambio'})`;
    return `${who} · ${rest.toLowerCase().replace(/_/g, ' ')}`;
  }
  return type;
}
