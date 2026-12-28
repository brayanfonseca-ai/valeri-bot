import { signal } from '@angular/core';
import { Ids, withIds } from './ids';

/**
 * Catalogo de demostracion (reactivo): empresas, agentes y habilidades.
 * Las habilidades de Valeri y Paula salen de sus proyectos reales
 * (valeri-bot/src/menu.ts, paula-apis-sam, paula_cruce). Habilitaciones y roles son EJEMPLOS.
 * Las mutaciones se hacen desde GovernanceStore para que queden auditadas.
 */

export interface Company extends Ids {
  code: string;
  name: string;
  externalId: string;
  source: string;
  status: 'Activa' | 'Suspendida';
}

export type SkillType = 'Consulta' | 'Documento' | 'Transacción' | 'Conversación' | 'Escalamiento';
/** 'En mantenimiento' = SUSPENDED en la API: el bot deja de ofrecerla (ventana de mantenimiento). */
export type SkillStatus = 'Activa' | 'Borrador' | 'En mantenimiento' | 'Inactiva';
export type DataScope = 'SELF' | 'TEAM' | 'COMPANY';

export interface SkillGrant { role: string; scope: DataScope; }

export interface Skill extends Ids {
  code: string;
  name: string;
  description: string;
  type: SkillType;
  risk: 'Bajo' | 'Medio' | 'Alto';
  status: SkillStatus;
  toolRef: string;      // referencia tecnica (endpoint, lambda, herramienta MCP)
  requirements: string; // requisitos de negocio para ejecutarla
  companies: string[];  // empresas donde esta habilitada (subconjunto de las del agente)
  grants: SkillGrant[]; // roles de bot que la pueden usar y con que alcance de datos
}

export type AgentKind = 'Bot' | 'Agente IA' | 'Automatización' | 'Multiagente';
export type AgentMode = 'Autónoma' | 'Asistida' | 'Híbrida';

export interface AgentInfo extends Ids {
  code: string;
  name: string;
  tagline: string;
  kind: AgentKind;
  mode: AgentMode;
  type: string; // texto visible "Agente IA · Asistido"
  channel: string;
  channels: string[];
  technology: string;
  /** Vacío = el backend aún no lo registra («Sin registrar»). */
  environment: 'Desarrollo' | 'QA' | 'Producción' | '';
  status: 'Activo' | 'Suspendido';
  ownerCompany: string;
  functionalOwner: string;
  technicalOwner: string;
  companies: string[]; // empresas CONSUMIDORAS (agent_companies)
  /** Empresas que ADMINISTRAN el agente, con su alcance. Independiente del consumo. */
  adminCompanies?: { code: string; scope: 'FULL' | 'OPERATE' | 'READ' }[];
  skills: Skill[];
  hue: 'a' | 'b' | 'c';
  simulation: boolean; // tiene pantalla de simulacion propia
}

type NoIds<T> = Omit<T, 'id' | 'ref'>;
type SeedAgent = NoIds<Omit<AgentInfo, 'skills'>> & { skills: NoIds<Skill>[] };

const SEED_COMPANIES: NoIds<Company>[] = [
  { code: 'TVIGIA', name: 'Transportes Vigía', externalId: 'TVIGIA', source: 'Pendiente de validar con la fuente maestra', status: 'Activa' },
  { code: 'VILOGIC', name: 'Vilogic', externalId: 'VILOGIC', source: 'Pendiente de validar con la fuente maestra', status: 'Activa' },
  { code: 'VESPECIAL', name: 'Vigía Especial', externalId: 'VESPECIAL', source: 'Pendiente de validar con la fuente maestra', status: 'Activa' },
  { code: 'ENERGIK', name: 'Energik', externalId: 'ENERGIK', source: 'Pendiente de validar con la fuente maestra', status: 'Activa' },
];

const ALL4 = ['TVIGIA', 'VILOGIC', 'VESPECIAL', 'ENERGIK'];

const SEED_AGENTS: SeedAgent[] = [
  {
    code: 'valeri',
    name: 'Valeri',
    tagline: 'Gestión humana por WhatsApp: comprobantes, vacaciones y certificados (Buk).',
    kind: 'Agente IA', mode: 'Asistida', type: 'Agente IA · Asistido',
    channel: 'WhatsApp', channels: ['WhatsApp'], technology: 'BuilderBot + Meta Cloud API + ETL Buk',
    environment: 'Producción', status: 'Activo', ownerCompany: 'TVIGIA',
    functionalOwner: 'Gestión Humana', technicalOwner: 'Analítica PhariTech',
    companies: [...ALL4],
    hue: 'b', simulation: true,
    skills: [
      { code: 'comprobante_pago', name: 'Comprobante de pago', description: 'Descarga el comprobante de nómina en PDF eligiendo año y mes (últimos 3 años).', type: 'Documento', risk: 'Medio', status: 'Activa',
        toolRef: 'ETL GET /extracto/{cedula}?year&month → PDF por Meta', requirements: 'Empleado registrado en Buk y validado por el autenticador.', companies: [...ALL4],
        grants: [{ role: 'BOT_EMPLOYEE', scope: 'SELF' }, { role: 'BOT_TEAM_LEAD', scope: 'SELF' }] },
      { code: 'saldo_vacaciones', name: 'Días de vacaciones', description: 'Consulta los días de vacaciones pendientes a la fecha de hoy.', type: 'Consulta', risk: 'Bajo', status: 'Activa',
        toolRef: 'ETL GET /vacaciones/{cedula}?date=hoy', requirements: 'Empleado activo en Buk.', companies: [...ALL4],
        grants: [{ role: 'BOT_EMPLOYEE', scope: 'SELF' }, { role: 'BOT_TEAM_LEAD', scope: 'TEAM' }] },
      { code: 'solicitar_vacaciones', name: 'Solicitar vacaciones', description: 'Pide días de descanso: cantidad, fecha de inicio por calendario, resumen y registro en Buk.', type: 'Transacción', risk: 'Alto', status: 'Activa',
        toolRef: 'ETL POST solicitud → Buk POST /vacations', requirements: 'Saldo disponible; sin domingos ni festivos; inicio dentro de 1 año.', companies: ['TVIGIA', 'VILOGIC', 'VESPECIAL'],
        grants: [{ role: 'BOT_EMPLOYEE', scope: 'SELF' }] },
      { code: 'certificado_laboral', name: 'Certificado laboral', description: 'Genera y envía el certificado laboral en PDF.', type: 'Documento', risk: 'Medio', status: 'Activa',
        toolRef: 'ETL POST /certificado-laboral', requirements: 'Datos completos del empleado en Buk.', companies: [...ALL4],
        grants: [{ role: 'BOT_EMPLOYEE', scope: 'SELF' }, { role: 'BOT_TEAM_LEAD', scope: 'SELF' }] },
      { code: 'hablar_agente_rrhh', name: 'Hablar con agente de RR. HH.', description: 'Transfiere la conversación a un asesor de Recursos Humanos.', type: 'Escalamiento', risk: 'Bajo', status: 'Borrador',
        toolRef: 'Pendiente (en construcción en valeri-bot)', requirements: 'Bandeja de atención humana (fase posterior).', companies: [], grants: [] },
      { code: 'novedades_viales', name: 'Novedades viales', description: 'Consulta novedades vigentes de un corredor (accidentes, cierres, obras, clima…).', type: 'Consulta', risk: 'Bajo', status: 'Borrador',
        toolRef: 'AgentCore · herramientas MCP con Cognito', requirements: 'Plan VAL_001–VAL_006 (ítem 6 de Valeri).', companies: [], grants: [] },
    ],
  },
  {
    code: 'paula',
    name: 'Paula',
    tagline: 'Atención a conductores y propietarios: extractos, certificados tributarios, SOAT y tecnomecánica.',
    kind: 'Agente IA', mode: 'Híbrida', type: 'Agente IA · Híbrido',
    channel: 'WhatsApp', channels: ['WhatsApp', 'API'], technology: 'AWS SAM (Lambda) + Bedrock AgentCore',
    environment: 'Producción', status: 'Activo', ownerCompany: 'TVIGIA',
    functionalOwner: 'Operaciones de transporte', technicalOwner: 'Analítica PhariTech',
    companies: ['TVIGIA', 'VESPECIAL'],
    hue: 'a', simulation: true,
    skills: [
      { code: 'extracto', name: 'Generar extracto', description: 'Genera el extracto de cuenta del conductor o propietario.', type: 'Documento', risk: 'Medio', status: 'Activa',
        toolRef: 'Lambda extracto_paula', requirements: 'Conductor validado; solo su propia cuenta.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'certificado_ica', name: 'Certificado de retención ICA', description: 'Entrega el certificado de retención de ICA del periodo.', type: 'Documento', risk: 'Medio', status: 'Activa',
        toolRef: 'Lambda ica_paula', requirements: 'Propietario con retenciones en el periodo.', companies: ['TVIGIA'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'certificado_retefuente', name: 'Certificado de retención en la fuente', description: 'Entrega el certificado de retención en la fuente.', type: 'Documento', risk: 'Medio', status: 'Activa',
        toolRef: 'Lambda retefuente_paula', requirements: 'Propietario con retenciones en el periodo.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'consulta_soat', name: 'Consulta SOAT', description: 'Informa vigencia y vencimiento del SOAT del vehículo.', type: 'Consulta', risk: 'Bajo', status: 'Activa',
        toolRef: 'paula_v2_soat (cruce RUNT)', requirements: 'Placa asociada al conductor.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'consulta_tecnomecanica', name: 'Consulta tecnomecánica', description: 'Informa vigencia de la revisión técnico-mecánica.', type: 'Consulta', risk: 'Bajo', status: 'Activa',
        toolRef: 'paula_v2_tecnomecanica (cruce RUNT)', requirements: 'Placa asociada al conductor.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'agente_ia', name: 'Conversar con agente IA', description: 'Responde preguntas abiertas con el agente de Bedrock AgentCore.', type: 'Conversación', risk: 'Medio', status: 'Activa',
        toolRef: 'orch_agente_paula · POST /chat (AgentCore)', requirements: 'Sesión de conversación; sin datos de terceros.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
      { code: 'escalar_asesor', name: 'Hablar con un asesor', description: 'Pasa la conversación a una persona de la bandeja de Paula.', type: 'Escalamiento', risk: 'Bajo', status: 'Activa',
        toolRef: 'Bandeja Paula (toma humana)', requirements: 'Asesor disponible en horario.', companies: ['TVIGIA', 'VESPECIAL'], grants: [{ role: 'BOT_DRIVER', scope: 'SELF' }] },
    ],
  },
];

/** Catalogo vivo: cada empresa, agente y habilidad recibe {id: UUID, ref: EMP-0001 / AGT-0001 / HAB-0001}. */
export const COMPANIES = signal<Company[]>(SEED_COMPANIES.map((c) => withIds('company', c)));
export const AGENTS = signal<AgentInfo[]>(
  SEED_AGENTS.map((a) => ({ ...withIds('agent', a), skills: a.skills.map((s) => withIds('skill', s)) })),
);

export const companyName = (code: string) => COMPANIES().find((c) => c.code === code)?.name ?? code;
export const companyByCode = (code: string) => COMPANIES().find((c) => c.code === code);
export const agentByCode = (code: string) => AGENTS().find((a) => a.code === code);

/** "Transportes Vigía" -> "transportes_vigia" (para codigos). */
export const slug = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
