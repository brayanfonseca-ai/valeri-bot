import { Injectable, computed, inject, signal } from '@angular/core';
import {
  AGENTS, AgentInfo, COMPANIES, Company, DataScope, Skill, SkillStatus,
  agentByCode, companyByCode, companyName, slug,
} from '../../core/catalog';
import { Ids, newIds, withIds } from '../../core/ids';
import { ApiService } from '../../core/api.service';

type NoIds<T> = Omit<T, 'id' | 'ref'>;

export type Result = { ok: true } | { ok: false; reason: string };

// DATOS FICTICIOS de demostracion. Reemplazar por la API administrativa (B03-B05).
export type Risk = 'Bajo' | 'Medio' | 'Alto';
export type Action = 'Ver' | 'Crear' | 'Editar' | 'Eliminar' | 'Administrar' | 'Exportar';

export interface Permission extends Ids { code: string; label: string; help: string; action: Action; risk: Risk; module: string; }
export interface Role extends Ids { code: string; name: string; description: string; kind: 'PORTAL' | 'BOT'; protectedRole: boolean; origin: 'Base' | 'Personalizado'; tone: string; perms: string[]; skills: number; }
/** company = empresa a la que pertenece laboralmente (codigo del catalogo). Pertenencia no es permiso. */
export interface PortalUser extends Ids { name: string; email: string; role: string; company: string; status: 'Activo' | 'Suspendido' | 'Pendiente'; lastAccess: string; /** Ultimo inicio de sesion (ISO) o null = nunca. Lo informa el backend. */ lastLoginAt?: string | null; }

/**
 * Politica de acceso a un agente. Aplica a todos los usuarios de una empresa (COMPANY)
 * o a una persona puntual (USER). DENY prevalece sobre ALLOW. Nunca supera la habilitacion
 * del agente para la empresa del usuario.
 */
export interface AccessPolicy extends Ids {
  name: string;
  effect: 'ALLOW' | 'DENY';
  agent: string;
  subjectType: 'COMPANY' | 'USER';
  subject: string; // COMPANY: codigo de empresa · USER: id (UUID) del usuario
  validUntil: string | null; // AAAA-MM-DD inclusive
  status: 'Activa' | 'Suspendida';
  reason: string;
  createdBy: string;
  /** Código del autor tal como lo guarda el servidor (USR-000X): se resuelve a nombre al mostrarlo. */
  createdByRef?: string;
}

export interface AccessStep { label: string; ok: boolean | null; detail: string; }
export interface AccessDecision { allowed: boolean; code: string; reason: string; origin: string; steps: AccessStep[]; }
/** Evento de auditoria: id/ref propios + referencia del actor y de la entidad afectada. */
export interface AuditEntry extends Ids { when: string; actor: string; actorRef: string; action: string; target: string; entityRef: string; result: 'OK' | 'DENEGADO'; }

export const MODULES: { id: string; name: string; help: string; color: string }[] = [
  { id: 'users', name: 'Usuarios y roles', help: 'Quién entra al portal y con qué paquete de permisos.', color: '#2367BB' },
  { id: 'gov', name: 'Gobierno de accesos', help: 'Asignaciones, políticas y habilidades por empresa.', color: '#EFB54D' },
  { id: 'agents', name: 'Agentes', help: 'Inventario, capacidades y estado de agentes y bots.', color: '#788AA1' },
  { id: 'audit', name: 'Auditoría', help: 'Consulta y exportación de la bitácora.', color: '#B8C9DB' },
];

const SEED_PERMISSIONS: NoIds<Permission>[] = [
  { code: 'users.read', label: 'Ver usuarios', help: 'Consultar identidades y sus accesos.', action: 'Ver', risk: 'Bajo', module: 'users' },
  { code: 'users.manage', label: 'Administrar usuarios', help: 'Crear, suspender y vincular identidades.', action: 'Administrar', risk: 'Alto', module: 'users' },
  { code: 'roles.read', label: 'Ver roles', help: 'Consultar roles y sus permisos.', action: 'Ver', risk: 'Bajo', module: 'users' },
  { code: 'roles.manage', label: 'Administrar roles', help: 'Crear y modificar roles.', action: 'Administrar', risk: 'Alto', module: 'users' },
  { code: 'users.delete', label: 'Eliminar usuarios', help: 'Borrar definitivamente una identidad sin historial que lo impida.', action: 'Eliminar', risk: 'Alto', module: 'users' },
  { code: 'access.assign', label: 'Asignar accesos', help: 'Dar un rol a una identidad con alcance y vigencia.', action: 'Editar', risk: 'Alto', module: 'gov' },
  { code: 'access.revoke', label: 'Revocar accesos', help: 'Retirar un acceso de inmediato.', action: 'Eliminar', risk: 'Medio', module: 'gov' },
  { code: 'policies.manage', label: 'Gestionar políticas', help: 'Crear, simular y publicar políticas.', action: 'Administrar', risk: 'Alto', module: 'gov' },
  { code: 'policies.delete', label: 'Eliminar políticas', help: 'Borrar definitivamente una política de acceso (queda en auditoría).', action: 'Eliminar', risk: 'Alto', module: 'gov' },
  { code: 'skills.manage', label: 'Gestionar habilidades', help: 'Crear habilidades y habilitarlas por empresa y rol.', action: 'Editar', risk: 'Medio', module: 'gov' },
  { code: 'skills.delete', label: 'Eliminar habilidades', help: 'Borrar definitivamente una habilidad sin uso activo.', action: 'Eliminar', risk: 'Alto', module: 'gov' },
  { code: 'companies.manage', label: 'Gestionar empresas', help: 'Crear, suspender y habilitar agentes por empresa.', action: 'Administrar', risk: 'Alto', module: 'gov' },
  { code: 'companies.delete', label: 'Eliminar empresas', help: 'Borrar definitivamente una empresa sin usuarios ni agentes asociados.', action: 'Eliminar', risk: 'Alto', module: 'gov' },
  { code: 'agents.read', label: 'Ver agentes', help: 'Consultar el inventario de agentes.', action: 'Ver', risk: 'Bajo', module: 'agents' },
  { code: 'agents.create', label: 'Crear agentes', help: 'Registrar un agente nuevo.', action: 'Crear', risk: 'Medio', module: 'agents' },
  { code: 'agents.update', label: 'Editar agentes', help: 'Cambiar ficha y capacidades.', action: 'Editar', risk: 'Medio', module: 'agents' },
  { code: 'agents.suspend', label: 'Suspender agentes', help: 'Detener el uso de un agente.', action: 'Administrar', risk: 'Alto', module: 'agents' },
  { code: 'templates.manage', label: 'Crear y enviar plantillas', help: 'Crear plantillas de WhatsApp de un agente (máx. 3 por persona), probarlas y enviarlas de forma masiva.', action: 'Administrar', risk: 'Alto', module: 'agents' },
  { code: 'conversations.operate', label: 'Atender conversaciones', help: 'Tomar una conversación, responder por WhatsApp como asesor, dejar notas, devolverla al agente o cerrarla.', action: 'Editar', risk: 'Medio', module: 'agents' },
  { code: 'conversations.assign', label: 'Asignar conversaciones', help: 'Reasignar conversaciones a otros asesores y autorizar o retirar contactos del directorio.', action: 'Administrar', risk: 'Alto', module: 'agents' },
  { code: 'agents.delete', label: 'Eliminar agentes', help: 'Borrar definitivamente un agente sin habilidades ni políticas activas.', action: 'Eliminar', risk: 'Alto', module: 'agents' },
  { code: 'roles.delete', label: 'Eliminar roles', help: 'Borrar definitivamente un rol personalizado sin personas asignadas.', action: 'Eliminar', risk: 'Alto', module: 'users' },
  { code: 'audit.read', label: 'Ver auditoría', help: 'Consultar la bitácora.', action: 'Ver', risk: 'Bajo', module: 'audit' },
  { code: 'audit.export', label: 'Exportar auditoría', help: 'Descargar registros (queda registrado).', action: 'Exportar', risk: 'Medio', module: 'audit' },
];
export const PERMISSIONS: Permission[] = SEED_PERMISSIONS.map((p) => withIds('permission', p));

const ALL = PERMISSIONS.map((p) => p.code);
const reads = ['users.read', 'roles.read', 'agents.read', 'audit.read'];

const INITIAL_ROLES: Role[] = ([
  { code: 'SUPERADMIN', name: 'Superadministrador', description: 'Gobierno global de la plataforma. No se puede restringir.', kind: 'PORTAL', protectedRole: true, origin: 'Base', tone: 'red', perms: ALL, skills: 0 },
  { code: 'DELEGATED_ADMIN', name: 'Administrador delegado', description: 'Gestiona recursos dentro de su alcance; no puede escalar privilegios.', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'orange', perms: ['users.read', 'roles.read', 'access.assign', 'access.revoke', 'skills.manage', 'agents.read', 'agents.update', 'audit.read'], skills: 0 },
  { code: 'SUPERVISOR', name: 'Supervisor', description: 'Supervisa la operación autorizada.', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'violet', perms: [...reads], skills: 0 },
  { code: 'OPERATOR', name: 'Operador', description: 'Interviene cuando exista la función (fase posterior).', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'blue', perms: ['agents.read'], skills: 0 },
  { code: 'AUDITOR', name: 'Auditor', description: 'Consulta y revisa sin modificar información.', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'cyan', perms: [...reads, 'audit.export'], skills: 0 },
  { code: 'CONSULTANT', name: 'Consultor', description: 'Visualiza información autorizada.', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'green', perms: ['agents.read', 'users.read'], skills: 0 },
  { code: 'DEVELOPER', name: 'Desarrollador', description: 'Consulta diagnósticos técnicos autorizados.', kind: 'PORTAL', protectedRole: false, origin: 'Base', tone: 'teal', perms: ['agents.read', 'agents.update', 'audit.read'], skills: 0 },
  { code: 'BOT_EMPLOYEE', name: 'Empleado (bots)', description: 'Colaborador que usa Valeri sobre sus propios datos. No concede acceso al portal.', kind: 'BOT', protectedRole: false, origin: 'Base', tone: 'green', perms: [], skills: 0 },
  { code: 'BOT_TEAM_LEAD', name: 'Jefe de equipo (bots)', description: 'Habilidades con alcance de equipo. No concede acceso al portal.', kind: 'BOT', protectedRole: false, origin: 'Base', tone: 'violet', perms: [], skills: 0 },
  { code: 'BOT_DRIVER', name: 'Conductor / propietario (bots)', description: 'Usa Paula sobre su propia cuenta y vehículos. No concede acceso al portal.', kind: 'BOT', protectedRole: false, origin: 'Base', tone: 'blue', perms: [], skills: 0 },
] as NoIds<Role>[]).map((r) => withIds('role', r));

const INITIAL_USERS: PortalUser[] = ([
  { name: 'Admin PhariTech', email: 'admin@pharitech.co', role: 'SUPERADMIN', company: 'TVIGIA', status: 'Activo', lastAccess: '30 nov 2026, 09:52' },
  { name: 'Laura Mendoza', email: 'laura.m@pharitech.co', role: 'DELEGATED_ADMIN', company: 'TVIGIA', status: 'Activo', lastAccess: '29 nov 2026, 16:40' },
  { name: 'Andrés Ríos', email: 'andres.r@pharitech.co', role: 'AUDITOR', company: 'VILOGIC', status: 'Activo', lastAccess: '28 nov 2026, 11:05' },
  { name: 'Camila Duarte', email: 'camila.d@pharitech.co', role: 'DEVELOPER', company: 'VESPECIAL', status: 'Activo', lastAccess: '27 nov 2026, 14:12' },
  { name: 'Julián Torres', email: 'julian.t@pharitech.co', role: 'CONSULTANT', company: 'ENERGIK', status: 'Activo', lastAccess: '26 nov 2026, 10:01' },
  { name: 'Sergio Pardo', email: 'sergio.p@pharitech.co', role: 'CONSULTANT', company: 'VILOGIC', status: 'Suspendido', lastAccess: '12 nov 2026, 08:30' },
  { name: 'Diana Castro', email: 'diana.c@pharitech.co', role: 'SUPERVISOR', company: 'ENERGIK', status: 'Pendiente', lastAccess: 'Nunca' },
] as NoIds<PortalUser>[]).map((u) => withIds('user', u));

/** Id (UUID) de un usuario semilla por su correo. */
const uid = (email: string) => INITIAL_USERS.find((u) => u.email === email)!.id;
const refOfUser = (email: string) => INITIAL_USERS.find((u) => u.email === email)?.ref ?? '—';

// Politicas iniciales de ejemplo. Energik NO tiene politica para Valeri: sus usuarios quedan denegados por defecto.
const INITIAL_POLICIES: AccessPolicy[] = ([
  { name: 'Transportes Vigía usa Valeri', effect: 'ALLOW', agent: 'valeri', subjectType: 'COMPANY', subject: 'TVIGIA', validUntil: null, status: 'Activa', reason: 'Despliegue de gestión humana', createdBy: 'Admin PhariTech' },
  { name: 'Vilogic usa Valeri', effect: 'ALLOW', agent: 'valeri', subjectType: 'COMPANY', subject: 'VILOGIC', validUntil: null, status: 'Activa', reason: 'Despliegue de gestión humana', createdBy: 'Admin PhariTech' },
  { name: 'Vigía Especial usa Valeri', effect: 'ALLOW', agent: 'valeri', subjectType: 'COMPANY', subject: 'VESPECIAL', validUntil: null, status: 'Activa', reason: 'Despliegue de gestión humana', createdBy: 'Admin PhariTech' },
  { name: 'Transportes Vigía usa Paula', effect: 'ALLOW', agent: 'paula', subjectType: 'COMPANY', subject: 'TVIGIA', validUntil: null, status: 'Activa', reason: 'Atención a conductores', createdBy: 'Admin PhariTech' },
  { name: 'Vigía Especial usa Paula', effect: 'ALLOW', agent: 'paula', subjectType: 'COMPANY', subject: 'VESPECIAL', validUntil: null, status: 'Activa', reason: 'Atención a conductores', createdBy: 'Laura Mendoza' },
  { name: 'Camila sin acceso a Paula', effect: 'DENY', agent: 'paula', subjectType: 'USER', subject: uid('camila.d@pharitech.co'), validUntil: null, status: 'Activa', reason: 'Su rol solo cubre diagnóstico de Valeri', createdBy: 'Admin PhariTech' },
  { name: 'Piloto Valeri para Diana (Energik)', effect: 'ALLOW', agent: 'valeri', subjectType: 'USER', subject: uid('diana.c@pharitech.co'), validUntil: '2026-12-31', status: 'Activa', reason: 'Piloto supervisado de fin de año', createdBy: 'Admin PhariTech' },
] as NoIds<AccessPolicy>[]).map((p) => withIds('policy', p));

const today = () => new Date().toISOString().slice(0, 10);

// Eventos historicos de ejemplo (del mas antiguo al mas reciente, para que AUD-000001 sea el primero).
const INITIAL_AUDIT: AuditEntry[] = ([
  { when: '28 nov 11:20', actor: 'Admin PhariTech', actorRef: refOfUser('admin@pharitech.co'), action: 'Suspendió usuario', target: 'Sergio Pardo', entityRef: refOfUser('sergio.p@pharitech.co'), result: 'OK' },
  { when: '29 nov 16:55', actor: 'Laura Mendoza', actorRef: refOfUser('laura.m@pharitech.co'), action: 'Intentó asignar Superadministrador', target: 'Camila Duarte', entityRef: refOfUser('camila.d@pharitech.co'), result: 'DENEGADO' },
  { when: '29 nov 17:02', actor: 'Laura Mendoza', actorRef: refOfUser('laura.m@pharitech.co'), action: 'Asignó rol Auditor', target: 'Andrés Ríos · Transportes Vigía', entityRef: refOfUser('andres.r@pharitech.co'), result: 'OK' },
  { when: '30 nov 09:52', actor: 'Admin PhariTech', actorRef: refOfUser('admin@pharitech.co'), action: 'Inicio de sesión', target: 'Portal', entityRef: '—', result: 'OK' },
] as NoIds<AuditEntry>[]).map((a) => withIds('audit', a)).reverse();

interface ApiCompany { id: string; ref: string; code: string; name: string; externalId: string; source: string; status: string; }
interface ApiAgent {
  id: string; ref: string; code: string; name: string; description: string | null; type: string; mode: string; status: string;
  /** Opcionales: solo existen cuando el backend los registra. */
  environment?: string | null; channels?: string[] | null; ownerCompanyId?: string | null;
  adminCompanies?: { companyId: string; scope: 'FULL' | 'OPERATE' | 'READ'; status: string }[];
  companies: { companyId: string; status: string }[];
  skills: { id: string; ref: string; code: string; name: string; type: string; riskLevel: string; status: string; toolRef: string | null }[];
}
/** Habilidad con sus vínculos (empresas donde está habilitada y roles que la tienen). */
interface ApiSkillLinks {
  id: string;
  companyAgentSkill: { companyId: string; enabled: boolean; company?: { code: string } }[];
  roleSkills: { roleId: string; dataScope: DataScope; role?: { code: string } }[];
}
const KIND_API: Record<string, string> = { 'Agente IA': 'AI_AGENT', 'Bot': 'BOT', 'Automatización': 'AUTOMATION', 'Multiagente': 'MULTI_AGENT' };
const KIND_ES: Record<string, AgentInfo['kind']> = { AI_AGENT: 'Agente IA', BOT: 'Bot', AUTOMATION: 'Automatización', MULTI_AGENT: 'Multiagente' };
const MODE_API: Record<string, string> = { 'Autónoma': 'AUTONOMOUS', 'Asistida': 'ASSISTED', 'Híbrida': 'HYBRID' };
const MODE_ES: Record<string, AgentInfo['mode']> = { AUTONOMOUS: 'Autónoma', ASSISTED: 'Asistida', HYBRID: 'Híbrida' };
/** Canales del backend → texto visible. */
export const CHANNEL_ES: Record<string, string> = { WHATSAPP: 'WhatsApp', TEAMS: 'Microsoft Teams', TELEGRAM: 'Telegram', WEB: 'Web', API: 'API REST', AGENTCORE: 'AgentCore' };
export const CHANNEL_API = Object.fromEntries(Object.entries(CHANNEL_ES).map(([k, v]) => [v, k])) as Record<string, string>;
export const ENV_API: Record<string, string> = { Desarrollo: 'DEVELOPMENT', QA: 'QA', Producción: 'PRODUCTION' };
const ENV_ES: Record<string, string> = { DEVELOPMENT: 'Desarrollo', QA: 'QA', PRODUCTION: 'Producción', Desarrollo: 'Desarrollo', Producción: 'Producción' };
const RISK_API: Record<string, string> = { 'Bajo': 'LOW', 'Medio': 'MEDIUM', 'Alto': 'HIGH' };
interface ApiRole { id: string; ref: string; code: string; name: string; roleType: string; status: string; permissions: { permissionId: string; permission?: { code: string } }[]; _count: { users: number }; }
interface ApiUser {
  id: string; ref: string; displayName: string; email: string | null; status: string;
  portalRoleId: string | null; homeCompanyId: string | null;
  portalRole: { code: string } | null; homeCompany: { code: string } | null;
  lastLoginAt?: string | null;
}

interface ApiPolicy {
  id: string; ref: string; name: string; effect: 'ALLOW' | 'DENY'; subjectType: string; status: string;
  validUntil: string | null; reason: string; createdBy: string;
  agent: { code: string }; company: { code: string } | null; user: { id: string } | null;
}

const SKILL_STATUS_ES: Record<string, SkillStatus> = { ACTIVE: 'Activa', PENDING: 'Borrador', SUSPENDED: 'En mantenimiento', INACTIVE: 'Inactiva' };
const SKILL_STATUS_API: Record<SkillStatus, string> = { 'Activa': 'ACTIVE', 'Borrador': 'PENDING', 'En mantenimiento': 'SUSPENDED', 'Inactiva': 'INACTIVE' };

/** Lo que está en el archivo (solo lo ve el SUPERADMIN). */
export interface ArchivedAgent { id: string; ref: string; code: string; name: string; description: string | null; archivedAt: string; archivedBy: string | null; _count: { skills: number }; }
export interface ArchivedSkill { id: string; ref: string; code: string; name: string; type: string; riskLevel: string; archivedAt: string; archivedBy: string | null; agent: { id: string; ref: string; code: string; name: string; archivedAt: string | null }; }

const STATUS_ES: Record<string, PortalUser['status']> = { ACTIVE: 'Activo', SUSPENDED: 'Suspendido', PENDING: 'Pendiente', INACTIVE: 'Pendiente' };
const ENTITY_STATUS_ES: Record<string, Company['status']> = { ACTIVE: 'Activa', SUSPENDED: 'Suspendida', PENDING: 'Suspendida', INACTIVE: 'Suspendida' };

@Injectable({ providedIn: 'root' })
export class GovernanceStore {
  private readonly api = inject(ApiService);

  readonly permissions = PERMISSIONS;
  readonly roles = signal<Role[]>(INITIAL_ROLES);
  readonly users = signal<PortalUser[]>(INITIAL_USERS);
  readonly audit = signal<AuditEntry[]>(INITIAL_AUDIT);
  readonly policies = signal<AccessPolicy[]>(INITIAL_POLICIES);
  /** Usuario que actua (lo fija AuthService al iniciar sesion). */
  readonly actor = signal<PortalUser | null>(null);
  /** true cuando los datos ya vinieron de la API (false = aun mostrando el seed estatico local). */
  readonly fromApi = signal(false);

  /** Cuentas creadas en esta sesion (demo): correo -> contrasena temporal. */
  readonly extraAccounts = signal<Record<string, string>>({});

  /**
   * Carga empresas, agentes, roles y usuarios reales desde la API (Postgres) y reemplaza
   * el catalogo de demostracion en memoria. Se llama una vez al iniciar sesion.
   * Todas las mutaciones (empresas, agentes, habilidades, roles, usuarios, políticas) se guardan
   * en la base por la API y luego se recarga desde ahí: la pantalla nunca queda distinta a Postgres.
   */
  async loadFromApi() {
    try {
      const [companies, agents, roles, users, policies] = await Promise.all([
        this.api.get<{ data: ApiCompany[] }>('/admin/companies'),
        this.api.get<{ data: ApiAgent[] }>('/admin/agents'),
        this.api.get<{ data: ApiRole[] }>('/admin/roles'),
        this.api.get<{ data: ApiUser[] }>('/admin/users'),
        this.api.get<{ data: ApiPolicy[] }>('/admin/access-policies'),
      ]);

      this.setCompanies(companies.data);
      this.rolesById = new Map(roles.data.map((r) => [r.id, r.code]));
      await this.reloadAgents(agents.data);

      this.roles.set(roles.data.map((r) => this.mapRole(r)));
      await this.loadPermissionIds();

      this.users.set(users.data.map((u) => this.mapUser(u)));

      this.policies.set(policies.data.map((p) => this.mapPolicy(p)));

      this.fromApi.set(true);
    } catch {
      // Sin backend disponible: se mantiene el catalogo de demostracion en memoria.
      this.fromApi.set(false);
    }
  }

  // ---------------- Agentes y habilidades contra la API (Postgres) ----------------

  /** Empresas de la API (id -> code) para traducir las habilitaciones de cada agente. */
  private companyIds: ApiCompany[] = [];
  /** Roles de la API (id -> code) para traducir las concesiones de habilidades. */
  private rolesById = new Map<string, string>();

  private setCompanies(list: ApiCompany[]) {
    this.companyIds = list;
    COMPANIES.set(list.map((c) => ({
      id: c.id, ref: c.ref, code: c.code, name: c.name, externalId: c.externalId, source: c.source,
      status: ENTITY_STATUS_ES[c.status] ?? 'Activa',
    })));
  }

  private companyCode(id: string) {
    return this.companyIds.find((co) => co.id === id)?.code ?? '';
  }

  private mapAgent(a: ApiAgent, links: Map<string, ApiSkillLinks>): AgentInfo {
    const kind = KIND_ES[a.type] ?? 'Agente IA';
    const mode = MODE_ES[a.mode] ?? 'Asistida';
    return {
      id: a.id, ref: a.ref, code: a.code, name: a.name, tagline: a.description ?? '',
      kind, mode, type: `${kind} · ${mode === 'Autónoma' ? 'Autónomo' : mode === 'Asistida' ? 'Asistido' : 'Híbrido'}`,
      // Entorno y canal: solo el valor real del backend (vacío = «Sin registrar»); nunca valores fijos.
      channel: CHANNEL_ES[(a.channels ?? [])[0] ?? ''] ?? '', channels: (a.channels ?? []).map((c) => CHANNEL_ES[c] ?? c),
      adminCompanies: (a.adminCompanies ?? []).filter((x) => x.status === 'ACTIVE')
        .map((x) => ({ code: this.companyCode(x.companyId), scope: x.scope })).filter((x) => x.code),
      technology: '', environment: (ENV_ES[a.environment ?? ''] ?? '') as AgentInfo['environment'],
      status: a.status === 'ACTIVE' ? 'Activo' : 'Suspendido',
      ownerCompany: a.ownerCompanyId ? this.companyCode(a.ownerCompanyId) : '', functionalOwner: '', technicalOwner: '',
      companies: a.companies.map((c) => this.companyCode(c.companyId)).filter(Boolean),
      skills: a.skills.map((s) => {
        const l = links.get(s.id);
        return {
          id: s.id, ref: s.ref, code: s.code, name: s.name,
          description: '', type: s.type as Skill['type'],
          risk: s.riskLevel === 'HIGH' ? 'Alto' : s.riskLevel === 'MEDIUM' ? 'Medio' : 'Bajo',
          status: SKILL_STATUS_ES[s.status] ?? 'Inactiva',
          toolRef: s.toolRef ?? '', requirements: '',
          companies: (l?.companyAgentSkill ?? []).filter((c) => c.enabled).map((c) => c.company?.code ?? this.companyCode(c.companyId)).filter(Boolean),
          grants: (l?.roleSkills ?? []).map((g) => ({ role: g.role?.code ?? this.rolesById.get(g.roleId) ?? '', scope: g.dataScope })).filter((g) => g.role),
        };
      }),
      hue: 'b', simulation: a.code === 'paula' || a.code === 'valeri',
    };
  }

  /** Recarga agentes y habilidades (con sus empresas y roles) desde Postgres (tras cualquier cambio). */
  async reloadAgents(prefetched?: ApiAgent[]) {
    const [agents, skills] = await Promise.all([
      prefetched ? Promise.resolve({ data: prefetched }) : this.api.get<{ data: ApiAgent[] }>('/admin/agents'),
      this.api.get<{ data: ApiSkillLinks[] }>('/admin/skills'),
    ]);
    const links = new Map(skills.data.map((s) => [s.id, s]));
    AGENTS.set(agents.data.map((a) => this.mapAgent(a, links)));
  }

  /** Recarga empresas, agentes y usuarios (una empresa cambia los tres). */
  private async reloadCatalog() {
    const [companies, users] = await Promise.all([
      this.api.get<{ data: ApiCompany[] }>('/admin/companies'),
      this.api.get<{ data: ApiUser[] }>('/admin/users'),
    ]);
    this.setCompanies(companies.data);
    this.users.set(users.data.map((u) => this.mapUser(u)));
    await this.reloadAgents();
  }

  private async catalogOp(op: () => Promise<unknown>, logAction: string, target: string, ref?: string): Promise<Result> {
    if (!this.fromApi()) return { ok: false, reason: 'Sin conexión con el servidor: el cambio no se puede guardar en este momento.' };
    try {
      await op();
      await this.reloadCatalog();
      this.log(logAction, target, ref);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: this.apiError(err) };
    }
  }

  // ---------------- Empresas contra la API ----------------

  /** Crea la empresa EN LA BASE. Nace sin agentes habilitados. */
  addCompany(input: { name: string; code: string; externalId: string; source: string }): Promise<Result> {
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!name || !code) return Promise.resolve({ ok: false, reason: 'Nombre y código son obligatorios.' });
    return this.catalogOp(
      () => this.api.post('/admin/companies', { name, code, externalId: input.externalId.trim() || undefined, source: input.source.trim() || undefined }),
      'Creó empresa', `${name} (${code}) · sin agentes habilitados`,
    );
  }

  setCompanyStatus(code: string, status: Company['status']): Promise<Result> {
    const c = companyByCode(code);
    if (!c) return Promise.resolve({ ok: false, reason: 'Empresa no encontrada.' });
    return this.catalogOp(() => this.api.patch(`/admin/companies/${c.id}`, { status: status === 'Activa' ? 'ACTIVE' : 'SUSPENDED' }),
      status === 'Activa' ? 'Reactivó empresa' : 'Suspendió empresa', c.name, c.ref);
  }

  renameCompany(code: string, name: string): Promise<Result> {
    const c = companyByCode(code);
    if (!c) return Promise.resolve({ ok: false, reason: 'Empresa no encontrada.' });
    if (!name.trim()) return Promise.resolve({ ok: false, reason: 'El nombre es obligatorio.' });
    return this.catalogOp(() => this.api.patch(`/admin/companies/${c.id}`, { name: name.trim() }), 'Renombró empresa', `${c.name} → ${name.trim()}`, c.ref);
  }

  /** Elimina la empresa en la base (el servidor exige que no tenga usuarios, agentes ni políticas). */
  deleteCompany(code: string): Promise<Result> {
    const c = companyByCode(code);
    if (!c) return Promise.resolve({ ok: false, reason: 'Empresa no encontrada.' });
    return this.catalogOp(() => this.api.delete(`/admin/companies/${c.id}`), 'Eliminó empresa', `${c.name} (${c.code})`, c.ref);
  }

  /** Habilita o retira un agente en una empresa EN LA BASE (al retirarlo se quitan sus habilidades ahí). */
  toggleAgentCompany(agentCode: string, companyCode: string): Promise<Result> {
    const a = agentByCode(agentCode);
    const c = companyByCode(companyCode);
    if (!a || !c) return Promise.resolve({ ok: false, reason: 'Agente o empresa no encontrados.' });
    const on = a.companies.includes(companyCode);
    return this.agentOp(() => this.api.patch(`/admin/agents/${a.id}/companies/${c.id}`, { enabled: !on }),
      on ? 'Retiró agente de empresa' : 'Habilitó agente en empresa', `${a.name} (${a.ref}) · ${c.name}`, c.ref);
  }

  /** Concede o cambia el alcance de una empresa ADMINISTRADORA del agente (solo SUPERADMIN; no da consumo). */
  setAdminCompany(agentCode: string, companyCode: string, scope: 'FULL' | 'OPERATE' | 'READ'): Promise<Result> {
    const a = agentByCode(agentCode);
    const c = companyByCode(companyCode);
    if (!a || !c) return Promise.resolve({ ok: false, reason: 'Agente o empresa no encontrados.' });
    return this.agentOp(() => this.api.put(`/admin/agents/${a.id}/admin-companies/${c.id}`, { scope }),
      `Asignó administración (${scope})`, `${a.name} (${a.ref}) · ${c.name}`, c.ref);
  }

  /** Retira una empresa administradora (no toca el consumo). */
  removeAdminCompany(agentCode: string, companyCode: string): Promise<Result> {
    const a = agentByCode(agentCode);
    const c = companyByCode(companyCode);
    if (!a || !c) return Promise.resolve({ ok: false, reason: 'Agente o empresa no encontrados.' });
    return this.agentOp(() => this.api.delete(`/admin/agents/${a.id}/admin-companies/${c.id}`),
      'Retiró administración', `${a.name} (${a.ref}) · ${c.name}`, c.ref);
  }

  /** Cambia la empresa propietaria ('' = sin propietaria). Solo SUPERADMIN. */
  setOwnerCompany(agentCode: string, companyCode: string): Promise<Result> {
    const a = agentByCode(agentCode);
    if (!a) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    const c = companyCode ? companyByCode(companyCode) : undefined;
    if (companyCode && !c) return Promise.resolve({ ok: false, reason: 'Empresa no encontrada.' });
    return this.agentOp(() => this.api.patch(`/admin/agents/${a.id}`, { ownerCompanyId: c?.id ?? '' }),
      'Cambió empresa propietaria', `${a.name} (${a.ref}) · ${c?.name ?? 'sin propietaria'}`, a.ref);
  }

  // ---------------- Agentes y habilidades (alta y vínculos) contra la API ----------------

  /** Registra un agente EN LA BASE y lo habilita en las empresas elegidas. */
  async addAgent(input: { name: string; code: string; tagline: string; kind: AgentInfo['kind']; mode: AgentInfo['mode']; companies: string[] }): Promise<Result> {
    const code = slug(input.code || input.name);
    if (!input.name.trim() || !code) return { ok: false, reason: 'El nombre es obligatorio.' };
    return this.agentOp(async () => {
      const { data } = await this.api.post<{ data: { id: string } }>('/admin/agents', {
        name: input.name.trim(), code, description: input.tagline.trim() || undefined,
        type: KIND_API[input.kind] ?? 'AI_AGENT', mode: MODE_API[input.mode] ?? 'ASSISTED',
      });
      for (const cc of input.companies) {
        const c = companyByCode(cc);
        if (c) await this.api.patch(`/admin/agents/${data.id}/companies/${c.id}`, { enabled: true });
      }
    }, 'Registró agente', `${input.name.trim()} (${code}) · ${input.companies.length} empresas`);
  }

  /** Crea la habilidad EN LA BASE, en Borrador y sin empresas ni roles. */
  addSkill(agentCode: string, input: Pick<Skill, 'name' | 'description' | 'type' | 'risk' | 'toolRef' | 'requirements'> & { code: string }): Promise<Result> {
    const a = agentByCode(agentCode);
    if (!a) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    const code = slug(input.code || input.name);
    if (!input.name.trim() || !code) return Promise.resolve({ ok: false, reason: 'El nombre es obligatorio.' });
    if (!input.toolRef.trim()) return Promise.resolve({ ok: false, reason: 'Indica la referencia técnica (endpoint, Lambda o herramienta).' });
    return this.agentOp(() => this.api.post('/admin/skills', {
      agentId: a.id, name: input.name.trim(), code, type: input.type, riskLevel: RISK_API[input.risk] ?? 'LOW', toolRef: input.toolRef.trim(),
    }), 'Creó habilidad (borrador)', `${a.name} · ${input.name.trim()} (${code})`);
  }

  /** Habilita/deshabilita la habilidad en una empresa EN LA BASE. */
  toggleSkillCompany(agentCode: string, skillCode: string, companyCode: string): Promise<Result> {
    const a = agentByCode(agentCode);
    const s = a?.skills.find((x) => x.code === skillCode);
    const c = companyByCode(companyCode);
    if (!a || !s || !c) return Promise.resolve({ ok: false, reason: 'Habilidad o empresa no encontrada.' });
    const on = s.companies.includes(companyCode);
    return this.agentOp(() => this.api.patch(`/admin/skills/${s.id}/company`, { companyId: c.id, enabled: !on }),
      on ? 'Deshabilitó habilidad en empresa' : 'Habilitó habilidad en empresa', `${a.name} · ${s.name} · ${c.name}`, s.ref);
  }

  /** Concede (con alcance) o retira una habilidad a un rol de BOT EN LA BASE. */
  setSkillGrant(agentCode: string, skillCode: string, roleCode: string, scope: DataScope | ''): Promise<Result> {
    const role = this.roleByCode(roleCode);
    if (!role || role.kind !== 'BOT' || !role.id) return Promise.resolve({ ok: false, reason: 'Solo los roles de bots reciben habilidades.' });
    const a = agentByCode(agentCode);
    const s = a?.skills.find((x) => x.code === skillCode);
    if (!a || !s) return Promise.resolve({ ok: false, reason: 'Habilidad no encontrada.' });
    return this.agentOp(() => this.api.patch(`/admin/skills/${s.id}/grant`, scope ? { roleId: role.id, dataScope: scope } : { roleId: role.id }),
      scope ? `Concedió habilidad (${scope})` : 'Retiró habilidad', `${role.name} · ${a.name} · ${s.name}`, s.ref);
  }

  /** Corre la operación contra la API y recarga los agentes. */
  private async agentOp(op: () => Promise<unknown>, logAction: string, target: string, ref?: string): Promise<Result> {
    if (!this.fromApi()) return { ok: false, reason: 'Sin conexión con el servidor: el cambio no se puede guardar en este momento.' };
    try {
      await op();
      await this.reloadAgents();
      this.log(logAction, target, ref);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: this.apiError(err) };
    }
  }

  /** Cambia el estado de una habilidad EN LA BASE. Los bots (Valeri) lo leen en ~20 s. */
  setSkillStatus(agentCode: string, skillCode: string, status: SkillStatus): Promise<Result> {
    const a = agentByCode(agentCode);
    const s = a?.skills.find((x) => x.code === skillCode);
    if (!a || !s) return Promise.resolve({ ok: false, reason: 'Habilidad no encontrada.' });
    return this.agentOp(
      () => this.api.patch(`/admin/skills/${s.id}/status`, { status: SKILL_STATUS_API[status] }),
      `Cambió estado de habilidad a ${status}`, `${a.name} · ${s.name}`, s.ref,
    );
  }

  /** Edita la información general del agente EN LA BASE (PATCH /admin/agents/:id, mismo DTO de siempre). */
  updateAgent(code: string, input: { name: string; tagline: string; kind: AgentInfo['kind']; mode: AgentInfo['mode']; environment?: string; channels?: string[] }): Promise<Result> {
    const a = agentByCode(code);
    if (!a) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    if (!input.name.trim()) return Promise.resolve({ ok: false, reason: 'El nombre es obligatorio.' });
    return this.agentOp(
      () => this.api.patch(`/admin/agents/${a.id}`, {
        name: input.name.trim(), description: input.tagline.trim(), type: KIND_API[input.kind] ?? 'AI_AGENT', mode: MODE_API[input.mode] ?? 'ASSISTED',
        ...(input.environment !== undefined && { environment: ENV_API[input.environment] ?? '' }),
        ...(input.channels !== undefined && { channels: input.channels.map((c) => CHANNEL_API[c] ?? c) }),
      }),
      'Editó información del agente', input.name.trim(), a.ref,
    );
  }

  /** Suspende o reactiva un agente completo EN LA BASE (suspendido = el bot no ofrece nada). */
  setAgentStatus(code: string, status: AgentInfo['status']): Promise<Result> {
    const a = agentByCode(code);
    if (!a) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    return this.agentOp(
      () => this.api.patch(`/admin/agents/${a.id}`, { status: status === 'Activo' ? 'ACTIVE' : 'SUSPENDED' }),
      status === 'Activo' ? 'Reactivó agente' : 'Suspendió agente', a.name, a.ref,
    );
  }

  /** Archiva una habilidad (no se elimina): queda inactiva y solo el SUPERADMIN la ve en Archivo. */
  archiveSkill(agentCode: string, skillCode: string): Promise<Result> {
    const a = agentByCode(agentCode);
    const s = a?.skills.find((x) => x.code === skillCode);
    if (!a || !s) return Promise.resolve({ ok: false, reason: 'Habilidad no encontrada.' });
    return this.agentOp(() => this.api.post(`/admin/archive/skills/${s.id}`, {}), 'Archivó habilidad', `${a.name} · ${s.name}`, s.ref);
  }

  /** Archiva un agente (no se elimina): queda inactivo y solo el SUPERADMIN lo ve en Archivo. */
  archiveAgent(code: string): Promise<Result> {
    const a = agentByCode(code);
    if (!a) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    return this.agentOp(() => this.api.post(`/admin/archive/agents/${a.id}`, {}), 'Archivó agente', a.name, a.ref);
  }

  /** Contenido del archivo (agentes y habilidades). Solo SUPERADMIN (el backend lo exige). */
  async loadArchive(): Promise<{ agents: ArchivedAgent[]; skills: ArchivedSkill[] }> {
    const { data } = await this.api.get<{ data: { agents: ArchivedAgent[]; skills: ArchivedSkill[] } }>('/admin/archive');
    return data;
  }

  /** Restaura desde el archivo. Vuelve como SUSPENDIDO: hay que reactivarlo a propósito. */
  restoreFromArchive(kind: 'agents' | 'skills', id: string, label: string): Promise<Result> {
    return this.agentOp(() => this.api.post(`/admin/archive/${kind}/${id}/restore`, {}), kind === 'agents' ? 'Restauró agente del archivo' : 'Restauró habilidad del archivo', label);
  }

  // ---------------- Roles contra la API (Postgres) ----------------

  /** codigo de permiso (users.read) -> UUID real en la base, para PATCH /admin/roles/:id/permissions. */
  private permIdByCode = new Map<string, string>();

  private async loadPermissionIds() {
    const { data } = await this.api.get<{ data: { id: string; code: string }[] }>('/admin/permissions');
    this.permIdByCode = new Map(data.map((p) => [p.code, p.id]));
  }

  /**
   * Convierte un rol de la API al formato de la UI. Descripcion y color salen del catalogo base
   * (la tabla roles no los guarda). origin se calcula por codigo: antes todos quedaban 'Base' y
   * por eso nunca aparecia "Eliminar", ni siquiera en un rol duplicado.
   */
  private mapRole(r: ApiRole): Role {
    const base = INITIAL_ROLES.find((x) => x.code === r.code);
    const kind: Role['kind'] = r.roleType === 'PORTAL' ? 'PORTAL' : 'BOT';
    return {
      id: r.id, ref: r.ref, code: r.code, name: r.name,
      description: base?.description ?? (kind === 'PORTAL' ? 'Rol personalizado del portal.' : 'Rol personalizado de bots. No concede acceso al portal.'),
      kind,
      protectedRole: r.code === 'SUPERADMIN',
      origin: base ? 'Base' : 'Personalizado',
      tone: base?.tone ?? 'violet',
      perms: r.permissions.map((p) => p.permission?.code).filter((c): c is string => !!c),
      skills: 0,
    };
  }

  private async reloadRoles() {
    const { data } = await this.api.get<{ data: ApiRole[] }>('/admin/roles');
    this.roles.set(data.map((r) => this.mapRole(r)));
  }

  /** Mensaje de error legible desde la respuesta HTTP de la API. */
  private apiError(err: unknown): string {
    const m = (err as { error?: { message?: string | string[] } })?.error?.message;
    return Array.isArray(m) ? m.join(' · ') : (m ?? 'No se pudo completar la operación. Revisa la conexión con el servidor.');
  }

  /** Corre la operacion contra la API, recarga los roles desde Postgres y registra en la bitacora local. */
  private async roleOp(op: () => Promise<unknown>, logAction: string, target: string): Promise<Result> {
    if (!this.fromApi()) return { ok: false, reason: 'Sin conexión con el servidor: los roles no se pueden modificar en este momento.' };
    try {
      await op();
      await this.reloadRoles();
      this.log(logAction, target);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: this.apiError(err) };
    }
  }

  createRole(input: { name: string; code: string; kind: 'PORTAL' | 'BOT'; copyFrom?: string }): Promise<Result> {
    const name = input.name.trim();
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!name || !code) return Promise.resolve({ ok: false, reason: 'Nombre y código son obligatorios.' });
    const src = input.copyFrom ? this.roleByCode(input.copyFrom) : undefined;
    return this.roleOp(async () => {
      const { data } = await this.api.post<{ data: { id: string } }>('/admin/roles', { name, code, roleType: input.kind });
      // "Copiar permisos de": solo aplica entre roles de portal.
      if (src && input.kind === 'PORTAL' && src.kind === 'PORTAL' && src.perms.length) {
        await this.api.patch(`/admin/roles/${data.id}/permissions`, { permissionIds: this.idsOf(src.perms) });
      }
    }, 'Creó rol', `${name} (${code})${src ? ` · permisos copiados de ${src.name}` : ''}`);
  }

  renameRole(code: string, name: string): Promise<Result> {
    const r = this.roleByCode(code);
    if (!r) return Promise.resolve({ ok: false, reason: 'Rol no encontrado.' });
    if (!name.trim()) return Promise.resolve({ ok: false, reason: 'El nombre no puede quedar vacío.' });
    return this.roleOp(() => this.api.patch(`/admin/roles/${r.id}`, { name: name.trim() }), 'Renombró rol', `${r.name} → ${name.trim()} (${r.ref})`);
  }

  duplicateRole(code: string): Promise<Result> {
    const r = this.roleByCode(code);
    if (!r) return Promise.resolve({ ok: false, reason: 'Rol no encontrado.' });
    return this.roleOp(() => this.api.post(`/admin/roles/${r.id}/duplicate`, {}), 'Duplicó rol', `${r.name} (${r.ref})`);
  }

  removeRole(code: string): Promise<Result> {
    const r = this.roleByCode(code);
    if (!r) return Promise.resolve({ ok: false, reason: 'Rol no encontrado.' });
    return this.roleOp(() => this.api.delete(`/admin/roles/${r.id}`), 'Eliminó rol', `${r.name} (${r.ref})`);
  }

  /** Alterna un permiso del rol en Postgres (la matriz). */
  togglePermission(roleCode: string, permCode: string): Promise<Result> {
    const r = this.roleByCode(roleCode);
    if (!r || r.protectedRole) return Promise.resolve({ ok: false, reason: 'Este rol es protegido y no se puede modificar.' });
    const had = r.perms.includes(permCode);
    const next = had ? r.perms.filter((p) => p !== permCode) : [...r.perms, permCode];
    return this.roleOp(
      () => this.api.patch(`/admin/roles/${r.id}/permissions`, { permissionIds: this.idsOf(next) }),
      had ? 'Quitó permiso' : 'Concedió permiso', `${r.name} (${r.ref}) · ${permCode}`,
    );
  }

  private idsOf(codes: string[]) {
    return codes.map((c) => this.permIdByCode.get(c)).filter((id): id is string => !!id);
  }

  // ---------------- Usuarios ----------------

  // Todo contra la API (Postgres): crear, editar, cambiar contraseña, suspender/activar y eliminar.

  private mapUser(u: ApiUser): PortalUser {
    return {
      id: u.id, ref: u.ref, name: u.displayName, email: u.email ?? '',
      role: u.portalRole?.code ?? '', company: u.homeCompany?.code ?? '',
      status: STATUS_ES[u.status] ?? 'Pendiente', lastAccess: '—', lastLoginAt: u.lastLoginAt ?? null,
    };
  }

  private async reloadUsers() {
    const { data } = await this.api.get<{ data: ApiUser[] }>('/admin/users');
    this.users.set(data.map((u) => this.mapUser(u)));
  }

  private async userOp<T>(op: () => Promise<T>, logAction: string, target: string, ref?: string): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
    if (!this.fromApi()) return { ok: false, reason: 'Sin conexión con el servidor: los usuarios no se pueden modificar en este momento.' };
    try {
      const value = await op();
      await this.reloadUsers();
      this.log(logAction, target, ref);
      return { ok: true, value };
    } catch (err) {
      return { ok: false, reason: this.apiError(err) };
    }
  }

  /** Crea el usuario con la contraseña elegida (validada en el servidor con la misma política). */
  async addUser(input: { name: string; email: string; company: string; role: string; password: string }): Promise<Result & { ref?: string }> {
    const email = input.email.trim().toLowerCase();
    if (!input.name.trim() || !email.includes('@')) return { ok: false, reason: 'Nombre y correo son obligatorios.' };
    if (input.role === 'SUPERADMIN' && this.actor()?.role !== 'SUPERADMIN') return { ok: false, reason: 'Solo un superadministrador puede crear otro superadministrador.' };
    const companyId = companyByCode(input.company)?.id;
    const roleId = this.roleByCode(input.role)?.id;
    if (!companyId) return { ok: false, reason: 'Selecciona la empresa a la que pertenece.' };
    if (!roleId) return { ok: false, reason: 'Selecciona el rol.' };
    const r = await this.userOp(
      () => this.api.post<{ data: { user: ApiUser } }>('/admin/users', { name: input.name.trim(), email, companyId, roleId, password: input.password }),
      'Creó usuario', `${input.name.trim()} · ${companyName(input.company)} · ${this.roleByCode(input.role)?.name}`,
    );
    return r.ok ? { ok: true, ref: r.value.data.user.ref } : r;
  }

  /** Edita nombre, correo, empresa y rol (solo envía lo que cambió). */
  async updateUser(id: string, input: { name: string; email: string; company: string; role: string }): Promise<Result> {
    const u = this.userById(id);
    if (!u) return { ok: false, reason: 'Usuario no encontrado.' };
    const body: Record<string, string> = {};
    if (input.name.trim() !== u.name) body['name'] = input.name.trim();
    if (input.email.trim().toLowerCase() !== u.email) body['email'] = input.email.trim().toLowerCase();
    if (input.company !== u.company) body['companyId'] = companyByCode(input.company)?.id ?? '';
    if (input.role !== u.role) {
      if (input.role === 'SUPERADMIN' && this.actor()?.role !== 'SUPERADMIN') return { ok: false, reason: 'Solo un superadministrador puede asignar el rol Superadministrador.' };
      body['roleId'] = this.roleByCode(input.role)?.id ?? '';
    }
    if (!Object.keys(body).length) return { ok: false, reason: 'No hay cambios para guardar.' };
    const r = await this.userOp(() => this.api.patch(`/admin/users/${id}`, body), 'Editó usuario', `${u.name} (${u.ref})`, u.ref);
    return r.ok ? { ok: true } : r;
  }

  /** Cambia (restablece) la contraseña, por ejemplo si la persona la olvidó. */
  async setPassword(id: string, password: string): Promise<Result> {
    const u = this.userById(id);
    if (!u) return { ok: false, reason: 'Usuario no encontrado.' };
    const r = await this.userOp(() => this.api.put(`/admin/users/${id}/password`, { password }), 'Cambió contraseña', `${u.name} (${u.ref})`, u.ref);
    return r.ok ? { ok: true } : r;
  }

  // ---------------- Politicas de acceso a agentes ----------------

  /** Politica de la API -> formato de la UI (agente y empresa por codigo, persona por UUID). */
  private mapPolicy(p: ApiPolicy): AccessPolicy {
    const author = this.users().find((u) => u.ref === p.createdBy);
    return {
      id: p.id, ref: p.ref, name: p.name, effect: p.effect, agent: p.agent.code,
      subjectType: p.subjectType === 'USER' ? 'USER' : 'COMPANY',
      subject: p.subjectType === 'USER' ? (p.user?.id ?? '') : (p.company?.code ?? ''),
      validUntil: p.validUntil ? p.validUntil.slice(0, 10) : null,
      status: p.status === 'ACTIVE' ? 'Activa' : 'Suspendida',
      reason: p.reason, createdBy: author?.name ?? p.createdBy, createdByRef: p.createdBy,
    };
  }

  /** OP-01: nombre de la persona detrás de un código de actor (USR-000X, UUID o correo); si no existe, el código tal cual. */
  actorOf(code: string | null | undefined): { name: string; ref: string } {
    const c = (code ?? '').trim();
    if (!c) return { name: '—', ref: '' };
    const u = this.users().find((x) => x.ref === c || x.id === c || x.email.toLowerCase() === c.toLowerCase());
    return u ? { name: u.name, ref: u.ref } : { name: c, ref: c };
  }

  private async reloadPolicies() {
    const { data } = await this.api.get<{ data: ApiPolicy[] }>('/admin/access-policies');
    this.policies.set(data.map((p) => this.mapPolicy(p)));
  }

  /** Igual que roleOp pero recargando politicas desde Postgres. */
  private async policyOp(op: () => Promise<unknown>, logAction: string, target: string, ref?: string): Promise<Result> {
    if (!this.fromApi()) return { ok: false, reason: 'Sin conexión con el servidor: las políticas no se pueden modificar en este momento.' };
    try {
      await op();
      await this.reloadPolicies();
      this.log(logAction, target, ref);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: this.apiError(err) };
    }
  }

  addPolicy(p: Omit<AccessPolicy, 'id' | 'ref' | 'status' | 'createdBy' | 'name'>): Promise<Result> {
    const agent = agentByCode(p.agent);
    if (!agent) return Promise.resolve({ ok: false, reason: 'Agente no encontrado.' });
    const companyId = p.subjectType === 'COMPANY' ? companyByCode(p.subject)?.id : undefined;
    if (p.subjectType === 'COMPANY' && !companyId) return Promise.resolve({ ok: false, reason: 'Empresa no encontrada.' });
    const body = {
      agentId: agent.id, effect: p.effect, subjectType: p.subjectType,
      ...(companyId ? { companyId } : { userId: p.subject }),
      ...(p.validUntil ? { validUntil: p.validUntil } : {}),
      reason: p.reason,
    };
    const label = p.subjectType === 'COMPANY' ? `Empresa ${companyName(p.subject)}` : (this.userById(p.subject)?.name ?? p.subject);
    return this.policyOp(() => this.api.post('/admin/access-policies', body), `Creó política ${p.effect}`, `${label} → ${agent.name}`);
  }

  togglePolicy(id: string): Promise<Result> {
    const p = this.policies().find((x) => x.id === id);
    if (!p) return Promise.resolve({ ok: false, reason: 'Política no encontrada.' });
    const action = p.status === 'Activa' ? 'Suspendió política' : 'Reactivó política';
    return this.policyOp(() => this.api.patch(`/admin/access-policies/${id}/toggle`, {}), action, p.name, p.ref);
  }

  removePolicy(id: string): Promise<Result> {
    const p = this.policies().find((x) => x.id === id);
    if (!p) return Promise.resolve({ ok: false, reason: 'Política no encontrada.' });
    return this.policyOp(() => this.api.delete(`/admin/access-policies/${id}`), 'Eliminó política', p.name, p.ref);
  }

  subjectLabel(p: AccessPolicy) {
    if (p.subjectType === 'COMPANY') return `Empresa ${companyName(p.subject)}`;
    const u = this.userById(p.subject);
    return u ? `${u.name} (${u.ref})` : p.subject;
  }

  userById(id: string) {
    return this.users().find((u) => u.id === id);
  }

  isPolicyLive(p: AccessPolicy) {
    return p.status === 'Activa' && (!p.validUntil || p.validUntil >= today());
  }

  /**
   * Decide si un usuario del portal puede ver/operar un agente.
   * Orden: estado del usuario -> rol global -> habilitacion del agente en su empresa (limite)
   * -> DENY aplicable (prevalece) -> ALLOW aplicable -> denegacion por defecto.
   */
  agentAccess(user: PortalUser, agentCode: string): AccessDecision {
    const agent = agentByCode(agentCode);
    const steps: AccessStep[] = [];
    const done = (allowed: boolean, code: string, reason: string, origin: string): AccessDecision => ({ allowed, code, reason, origin, steps });

    if (!agent) return done(false, 'AGENT_UNKNOWN', 'Agente no registrado.', '—');

    const active = user.status === 'Activo';
    steps.push({ label: 'Usuario activo', ok: active, detail: `Estado: ${user.status}` });
    if (!active) return done(false, 'USER_INACTIVE', `El usuario está ${user.status.toLowerCase()}.`, 'Estado del usuario');

    // H-016: un agente suspendido no da acceso a nadie, tampoco al Superadministrador por alcance global.
    if (agent.status !== 'Activo') {
      steps.push({ label: 'Agente activo', ok: false, detail: `${agent.name}: ${agent.status}` });
      return done(false, 'AGENT_SUSPENDED', `Agente suspendido: ${agent.name} no da acceso a nadie hasta reactivarlo.`, 'Estado del agente');
    }

    if (user.role === 'SUPERADMIN') {
      steps.push({ label: 'Rol global', ok: true, detail: 'Superadministrador: gobierno global' });
      return done(true, 'GLOBAL_ROLE', 'Superadministrador con alcance global.', 'Rol Superadministrador');
    }
    steps.push({ label: 'Rol global', ok: null, detail: 'No aplica' });

    const company = companyByCode(user.company);
    const companyOk = company?.status === 'Activa';
    steps.push({ label: 'Empresa activa', ok: companyOk, detail: company ? `${company.name}: ${company.status}` : 'Empresa desconocida' });
    if (!companyOk) return done(false, 'COMPANY_INACTIVE', `La empresa ${company?.name ?? user.company} no está activa.`, 'Estado de la empresa');

    if (agent.status !== 'Activo') {
      steps.push({ label: 'Agente activo', ok: false, detail: `${agent.name}: ${agent.status}` });
      return done(false, 'AGENT_SUSPENDED', `${agent.name} está suspendido.`, 'Estado del agente');
    }

    const enabled = agent.companies.includes(user.company);
    steps.push({ label: 'Agente habilitado en su empresa', ok: enabled, detail: `${agent.name} en ${companyName(user.company)}` });
    if (!enabled) return done(false, 'COMPANY_AGENT_DISABLED', `${agent.name} no está habilitado para ${companyName(user.company)}. Ninguna política puede superar ese límite.`, 'Habilitación por empresa');

    const applicable = this.policies().filter(
      (p) => this.isPolicyLive(p) && p.agent === agentCode &&
        ((p.subjectType === 'COMPANY' && p.subject === user.company) || (p.subjectType === 'USER' && p.subject === user.id)),
    );
    const deny = applicable.find((p) => p.effect === 'DENY');
    steps.push({ label: 'Denegación explícita', ok: deny ? false : null, detail: deny ? `${deny.ref} · ${deny.reason}` : 'Ninguna' });
    if (deny) return done(false, 'EXPLICIT_DENY', `Denegado por ${deny.ref}: ${deny.reason}.`, `${deny.ref} · ${deny.name}`);

    const allow = applicable.find((p) => p.subjectType === 'USER' && p.effect === 'ALLOW') ?? applicable.find((p) => p.effect === 'ALLOW');
    steps.push({ label: 'Política que concede', ok: !!allow, detail: allow ? `${allow.ref} · ${this.subjectLabel(allow)}` : 'Ninguna' });
    if (allow) return done(true, 'ALLOW', `Permitido por ${allow.ref}${allow.validUntil ? ` (vigente hasta ${allow.validUntil})` : ''}.`, `${allow.ref} · ${allow.name}`);

    return done(false, 'DEFAULT_DENY', `No hay política que conceda ${agent.name} a ${companyName(user.company)} ni a esta persona.`, 'Denegación por defecto');
  }

  findUser(email: string) {
    return this.users().find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  }

  /** Registro de eventos de acceso (login exitoso o denegado). */
  logAccess(actor: string, action: string, target: string, ok: boolean, actorRef = '—') {
    this.push(actor, actorRef, action, target, actorRef, ok ? 'OK' : 'DENEGADO');
  }

  readonly portalRoles = computed(() => this.roles().filter((r) => r.kind === 'PORTAL'));

  roleByCode(code: string) {
    return this.roles().find((r) => r.code === code);
  }

  peopleIn(code: string) {
    return this.users().filter((u) => u.role === code).length;
  }

  highRisk(perms: string[]) {
    return PERMISSIONS.filter((p) => p.risk === 'Alto' && perms.includes(p.code)).length;
  }

  /** Alterna un permiso. El rol protegido es inmutable. Toda mutacion queda en auditoria. */
  toggle(roleCode: string, permCode: string) {
    const role = this.roleByCode(roleCode);
    if (!role || role.protectedRole) return;
    const had = role.perms.includes(permCode);
    this.roles.update((rs) =>
      rs.map((r) =>
        r.code === roleCode ? { ...r, perms: had ? r.perms.filter((p) => p !== permCode) : [...r.perms, permCode] } : r,
      ),
    );
    const perm = PERMISSIONS.find((p) => p.code === permCode);
    this.log(had ? 'Quitó permiso' : 'Concedió permiso', `${role.name} (${role.ref}) · ${permCode}`, perm?.ref ?? role.ref);
  }

  duplicate(roleCode: string) {
    const src = this.roleByCode(roleCode);
    if (!src) return;
    const ids = newIds('role'); // la copia es un rol nuevo: id y ref propios, nunca los del original
    const copy: Role = { ...src, ...ids, code: `${src.code}_${ids.ref.replace('-', '')}`, name: `${src.name} (copia)`, protectedRole: false, origin: 'Personalizado', perms: [...src.perms] };
    this.roles.update((rs) => [...rs, copy]);
    this.log('Duplicó rol', `${src.name} (${src.ref}) → ${copy.name}`, copy.ref);
  }

  /** Elimina un rol. Solo roles personalizados, sin protegerRole y sin personas ni habilidades asignadas. */
  deleteRole(roleCode: string): Result {
    const r = this.roleByCode(roleCode);
    if (!r) return { ok: false, reason: 'Rol no encontrado.' };
    if (r.protectedRole || r.origin === 'Base') return { ok: false, reason: 'Los roles de fábrica o protegidos no se pueden eliminar.' };
    if (this.peopleIn(roleCode) > 0) return { ok: false, reason: `Hay ${this.peopleIn(roleCode)} persona(s) con este rol. Reasígnalas antes de eliminarlo.` };
    if (r.kind === 'BOT' && this.skillsForRole(roleCode) > 0) return { ok: false, reason: 'Este rol tiene habilidades concedidas. Retíralas antes de eliminarlo.' };
    this.roles.update((rs) => rs.filter((x) => x.code !== roleCode));
    this.log('Eliminó rol', `${r.name} (${r.ref})`, r.ref);
    return { ok: true };
  }

  /** Suspende o activa (en Postgres). Nadie se suspende a sí mismo (también lo valida el servidor). */
  async setStatus(email: string, status: PortalUser['status']): Promise<Result> {
    const u = this.users().find((x) => x.email === email);
    if (!u) return { ok: false, reason: 'Usuario no encontrado.' };
    if (u.email === this.actor()?.email) return { ok: false, reason: 'No puedes cambiar el estado de tu propia cuenta.' };
    const apiStatus = status === 'Activo' ? 'ACTIVE' : status === 'Suspendido' ? 'SUSPENDED' : 'PENDING';
    const r = await this.userOp(() => this.api.patch(`/admin/users/${u.id}/status`, { status: apiStatus }), status === 'Suspendido' ? 'Suspendió usuario' : 'Activó usuario', u.name, u.ref);
    return r.ok ? { ok: true } : r;
  }

  /** Elimina un usuario (en Postgres). No la propia cuenta ni el último superadministrador. */
  async deleteUser(email: string): Promise<Result> {
    const u = this.users().find((x) => x.email === email);
    if (!u) return { ok: false, reason: 'Usuario no encontrado.' };
    if (u.email === this.actor()?.email) return { ok: false, reason: 'No puedes eliminar tu propia cuenta.' };
    const r = await this.userOp(() => this.api.delete(`/admin/users/${u.id}`), 'Eliminó usuario', `${u.name} · ${companyName(u.company)}`, u.ref);
    return r.ok ? { ok: true } : r;
  }

  // ---------------- Catálogo (las altas y vínculos van contra la API, más arriba) ----------------

  peopleInCompany(code: string) {
    return this.users().filter((u) => u.company === code).length;
  }

  // Legado (solo memoria): ya no se usan; agentes y habilidades se ARCHIVAN.
  /** Elimina un agente. Solo si no tiene habilidades activas ni politicas de acceso propias. */
  deleteAgent(code: string): Result {
    const a = agentByCode(code);
    if (!a) return { ok: false, reason: 'Agente no encontrado.' };
    const activeSkills = a.skills.filter((s) => s.status === 'Activa');
    if (activeSkills.length > 0) return { ok: false, reason: `${a.name} tiene ${activeSkills.length} habilidad(es) activa(s). Desactívalas o elimínalas antes.` };
    const hasPolicies = this.policies().some((p) => p.agent === code);
    if (hasPolicies) return { ok: false, reason: `${a.name} tiene políticas de acceso asociadas. Retíralas antes de eliminarlo.` };
    AGENTS.update((as) => as.filter((x) => x.code !== code));
    this.log('Eliminó agente', `${a.name} (${a.ref})`, a.ref);
    return { ok: true };
  }

  /** Elimina una habilidad. Solo si no esta activa y no tiene empresas ni roles concedidos. */
  deleteSkill(agentCode: string, skillCode: string): Result {
    const a = agentByCode(agentCode);
    const s = a?.skills.find((x) => x.code === skillCode);
    if (!a || !s) return { ok: false, reason: 'Habilidad no encontrada.' };
    if (s.status === 'Activa') return { ok: false, reason: `${s.name} está activa. Desactívala antes de eliminarla.` };
    if (s.companies.length > 0) return { ok: false, reason: `${s.name} sigue habilitada en ${s.companies.length} empresa(s). Retírala antes.` };
    if (s.grants.length > 0) return { ok: false, reason: `${s.name} sigue concedida a ${s.grants.length} rol(es). Retírala antes.` };
    this.patchAgent(agentCode, (x) => ({ ...x, skills: x.skills.filter((sk) => sk.code !== skillCode) }));
    this.log('Eliminó habilidad', `${a.name} · ${s.name} (${s.ref})`, s.ref);
    return { ok: true };
  }

  readonly botRoles = computed(() => this.roles().filter((r) => r.kind === 'BOT'));

  skillsForRole(roleCode: string) {
    return AGENTS().reduce((n, a) => n + a.skills.filter((s) => s.grants.some((g) => g.role === roleCode)).length, 0);
  }

  private patchAgent(code: string, fn: (a: AgentInfo) => AgentInfo) {
    AGENTS.update((as) => as.map((a) => (a.code === code ? fn(a) : a)));
  }

  private patchSkill(agentCode: string, skillCode: string, fn: (s: Skill) => Skill) {
    this.patchAgent(agentCode, (a) => ({ ...a, skills: a.skills.map((s) => (s.code === skillCode ? fn(s) : s)) }));
  }

  /** Toda mutacion: evento con id/ref propios, referencia del actor y de la entidad afectada. */
  private log(action: string, target: string, entityRef = '—') {
    const a = this.actor();
    this.push(a?.name ?? 'Sistema', a?.ref ?? '—', action, target, entityRef, 'OK');
  }

  private push(actor: string, actorRef: string, action: string, target: string, entityRef: string, result: AuditEntry['result']) {
    const d = new Date();
    const when = d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' }) + ' ' + d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false });
    const entry: AuditEntry = { ...newIds('audit'), when, actor, actorRef, action, target, entityRef, result };
    this.audit.update((list) => [entry, ...list]);
  }
}
