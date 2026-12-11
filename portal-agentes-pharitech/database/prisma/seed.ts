// Seed idempotente: permisos, roles iniciales y agentes de ejemplo.
// Datos ficticios. NO crea administradores ni contrasenas; el admin inicial
// se provisiona con una identidad aprobada del IdP.
import { PrismaClient, RoleType, AgentType, AgentMode, RiskLevel, EntityStatus } from '@prisma/client';

const prisma = new PrismaClient();

const permissions: Array<[string, string]> = [
  ['users.read', 'Consultar usuarios'],
  ['users.manage', 'Gestionar usuarios'],
  ['roles.read', 'Consultar roles'],
  ['roles.manage', 'Gestionar roles'],
  ['policies.manage', 'Gestionar politicas'],
  ['access.assign', 'Asignar accesos'],
  ['access.revoke', 'Revocar accesos'],
  ['skills.manage', 'Gestionar habilidades'],
  ['companies.manage', 'Gestionar empresas'],
  ['agents.read', 'Consultar agentes'],
  ['agents.create', 'Crear agentes'],
  ['agents.update', 'Actualizar agentes'],
  ['agents.suspend', 'Suspender agentes'],
  ['audit.read', 'Consultar auditoria'],
  ['audit.export', 'Exportar auditoria'],
];

const roles: Array<[string, string, RoleType]> = [
  ['SUPERADMIN', 'Superadministrador', RoleType.PORTAL],
  ['DELEGATED_ADMIN', 'Administrador delegado', RoleType.PORTAL],
  ['SUPERVISOR', 'Supervisor', RoleType.PORTAL],
  ['OPERATOR', 'Operador', RoleType.PORTAL],
  ['AUDITOR', 'Auditor', RoleType.PORTAL],
  ['CONSULTANT', 'Consultor', RoleType.PORTAL],
  ['DEVELOPER', 'Desarrollador', RoleType.PORTAL],
  ['BOT_EMPLOYEE', 'Empleado (bots)', RoleType.BOT],
  ['BOT_TEAM_LEAD', 'Jefe de equipo (bots)', RoleType.BOT],
  ['BOT_DRIVER', 'Conductor / propietario (bots)', RoleType.BOT],
];

const agents: Array<[string, string, string]> = [
  ['paula', 'Paula', 'Consulta de SOAT y tecnomecanica (ejemplo de catalogo)'],
  ['valeri', 'Valeri', 'Certificados y vacaciones (ejemplo de catalogo)'],
];

// Empresas del grupo. external_id provisional hasta confirmar el identificador real con la fuente maestra.
const companies: Array<[string, string]> = [
  ['TVIGIA', 'Transportes Vigía'],
  ['VILOGIC', 'Vilogic'],
  ['VESPECIAL', 'Vigía Especial'],
  ['ENERGIK', 'Energik'],
];

// Habilidades reales (valeri-bot/src/menu.ts, paula-apis-sam, paula_cruce). PENDING = borrador, sin habilitar.
const skills: Array<[agent: string, code: string, name: string, type: string, risk: RiskLevel, status: EntityStatus, toolRef: string]> = [
  ['valeri', 'comprobante_pago', 'Comprobante de pago', 'Documento', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'ETL GET /extracto/{cedula}'],
  ['valeri', 'saldo_vacaciones', 'Días de vacaciones', 'Consulta', RiskLevel.LOW, EntityStatus.ACTIVE, 'ETL GET /vacaciones/{cedula}'],
  ['valeri', 'solicitar_vacaciones', 'Solicitar vacaciones', 'Transacción', RiskLevel.HIGH, EntityStatus.ACTIVE, 'Buk POST /vacations'],
  ['valeri', 'certificado_laboral', 'Certificado laboral', 'Documento', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'ETL POST /certificado-laboral'],
  ['valeri', 'hablar_agente_rrhh', 'Hablar con agente de RR. HH.', 'Escalamiento', RiskLevel.LOW, EntityStatus.PENDING, 'pendiente'],
  ['valeri', 'novedades_viales', 'Novedades viales', 'Consulta', RiskLevel.LOW, EntityStatus.PENDING, 'AgentCore MCP'],
  ['paula', 'extracto', 'Generar extracto', 'Documento', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'Lambda extracto_paula'],
  ['paula', 'certificado_ica', 'Certificado de retención ICA', 'Documento', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'Lambda ica_paula'],
  ['paula', 'certificado_retefuente', 'Certificado de retención en la fuente', 'Documento', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'Lambda retefuente_paula'],
  ['paula', 'consulta_soat', 'Consulta SOAT', 'Consulta', RiskLevel.LOW, EntityStatus.ACTIVE, 'paula_v2_soat'],
  ['paula', 'consulta_tecnomecanica', 'Consulta tecnomecánica', 'Consulta', RiskLevel.LOW, EntityStatus.ACTIVE, 'paula_v2_tecnomecanica'],
  ['paula', 'agente_ia', 'Conversar con agente IA', 'Conversación', RiskLevel.MEDIUM, EntityStatus.ACTIVE, 'orch_agente_paula POST /chat'],
  ['paula', 'escalar_asesor', 'Hablar con un asesor', 'Escalamiento', RiskLevel.LOW, EntityStatus.ACTIVE, 'Bandeja Paula'],
];

/**
 * Id legible PREFIJO-0001 (columna `ref`, unica). El id interno es UUID (default de la BD).
 * El seed asigna refs por posicion y solo al CREAR: un ref ya emitido nunca cambia ni se reutiliza.
 * En la API, los refs nuevos salen de una secuencia de PostgreSQL por entidad (ver ADR de identificadores).
 */
const ref = (prefix: string, i: number) => `${prefix}-${String(i + 1).padStart(4, '0')}`;

async function main() {
  for (const [i, [code, description]] of permissions.entries()) {
    await prisma.permission.upsert({ where: { code }, update: { description }, create: { ref: ref('PER', i), code, description } });
  }
  for (const [i, [code, name, roleType]] of roles.entries()) {
    await prisma.role.upsert({ where: { code }, update: { name }, create: { ref: ref('ROL', i), code, name, roleType } });
  }
  for (const [i, [code, name]] of companies.entries()) {
    await prisma.company.upsert({
      where: { code },
      update: { name },
      create: { ref: ref('EMP', i), code, name, source: 'PENDIENTE_FUENTE_MAESTRA', externalId: code },
    });
  }
  for (const [i, [code, name, description]] of agents.entries()) {
    await prisma.agent.upsert({
      where: { code },
      update: { name, description },
      create: { ref: ref('AGT', i), code, name, description, type: AgentType.AI_AGENT, mode: AgentMode.ASSISTED },
    });
  }
  for (const [i, [agentCode, code, name, type, riskLevel, status, toolRef]] of skills.entries()) {
    const agent = await prisma.agent.findUniqueOrThrow({ where: { code: agentCode } });
    await prisma.skill.upsert({
      where: { agentId_code: { agentId: agent.id, code } },
      update: { name, type, riskLevel, toolRef },
      create: { ref: ref('HAB', i), agentId: agent.id, code, name, type, riskLevel, status, toolRef },
    });
  }
  // Las habilitaciones por empresa y por rol NO se siembran: se configuran desde el portal (auditadas).
}

main().finally(() => prisma.$disconnect());
