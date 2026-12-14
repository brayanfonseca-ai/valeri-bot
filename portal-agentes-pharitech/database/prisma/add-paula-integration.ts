// Integracion de Paula en el portal. Idempotente (se puede ejecutar varias veces):
//  1) Permisos conversations.operate y conversations.assign + asignacion a roles.
//  2) Habilidades de Paula alineadas con el bot real (crea las que faltan; SOAT y tecnomecanica se SUSPENDEN, no se borran).
// Cada cambio queda en la auditoria del portal. Ejecutar:  npx tsx database/prisma/add-paula-integration.ts
import { EntityStatus, PrismaClient, RiskLevel } from '@prisma/client';

const prisma = new PrismaClient();
const ACTOR = 'script:add-paula-integration';
const NOTA_SIN_BOT = '(no existe en el bot de Paula)';

/** Siguiente ref PREFIJO-NNNN desde ref_counters; salta los ya usados (el seed asigno refs sin tocar el contador). */
async function nextRef(prefix: string, width: number, exists: (ref: string) => Promise<boolean>) {
  for (;;) {
    const rows = await prisma.$queryRaw<{ value: number }[]>`
      INSERT INTO ref_counters (prefix, value) VALUES (${prefix}, 1)
      ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
      RETURNING value;`;
    const ref = `${prefix}-${String(rows[0].value).padStart(width, '0')}`;
    if (!(await exists(ref))) return ref;
  }
}

let paulaAgentId: string | undefined;

async function audit(eventType: string, resourceRef: string, before?: unknown, after?: unknown) {
  const ref = await nextRef('AUD', 6, async (r) => !!(await prisma.auditEvent.findUnique({ where: { ref: r } })));
  await prisma.auditEvent.create({
    data: {
      ref,
      actorType: 'SYSTEM',
      actorRef: ACTOR,
      eventType,
      resourceRef,
      agentId: paulaAgentId,
      beforeJson: before === undefined ? undefined : JSON.parse(JSON.stringify(before)),
      afterJson: after === undefined ? undefined : JSON.parse(JSON.stringify(after)),
      result: 'OK',
      requestId: 'script',
    },
  });
}

const PERMISOS: Array<[code: string, description: string]> = [
  ['conversations.operate', 'Atender conversaciones'],
  ['conversations.assign', 'Asignar conversaciones y administrar el directorio'],
];

const GRANTS: Record<string, string[]> = {
  SUPERADMIN: ['conversations.operate', 'conversations.assign'],
  DELEGATED_ADMIN: ['conversations.operate', 'conversations.assign'],
  SUPERVISOR: ['conversations.operate'],
  OPERATOR: ['conversations.operate'],
};

type SkillDef = [code: string, name: string, type: string, risk: RiskLevel, toolRef: string];

// Ya definidas en el seed (se crean solo si faltan).
const BASE: SkillDef[] = [
  ['extracto', 'Generar extracto', 'Documento', RiskLevel.MEDIUM, 'Lambda extracto_paula'],
  ['certificado_ica', 'Certificado de retención ICA', 'Documento', RiskLevel.MEDIUM, 'Lambda ica_paula'],
  ['certificado_retefuente', 'Certificado de retención en la fuente', 'Documento', RiskLevel.MEDIUM, 'Lambda retefuente_paula'],
  ['agente_ia', 'Conversar con agente IA', 'Conversación', RiskLevel.MEDIUM, 'orch_agente_paula POST /chat'],
  ['escalar_asesor', 'Hablar con un asesor', 'Escalamiento', RiskLevel.LOW, 'Bandeja Paula'],
];

// Opciones reales del bot que faltaban.
const NUEVAS: SkillDef[] = [
  ['pqr', 'Realizar PQR', 'Trámite', RiskLevel.LOW, 'Enlace Kawak PQRS'],
  ['radicar_factura', 'Radicar factura', 'Informativo', RiskLevel.LOW, 'Imagen informativa'],
  ['portal_aliados', 'Portal Aliados', 'Enlace', RiskLevel.LOW, 'Enlace portal-aliados.phari-tech.co'],
  ['crear_plantilla', 'Crear plantilla', 'Mensajería', RiskLevel.MEDIUM, 'Plantillas de WhatsApp'],
];

// No existen en el bot: se suspenden (no se borran).
const SIN_BOT = ['consulta_soat', 'consulta_tecnomecanica'];

async function permisos() {
  for (const [code, description] of PERMISOS) {
    let perm = await prisma.permission.findUnique({ where: { code } });
    if (!perm) {
      const ref = await nextRef('PER', 4, async (r) => !!(await prisma.permission.findUnique({ where: { ref: r } })));
      perm = await prisma.permission.create({ data: { ref, code, description } });
      await audit('CREATE_PERMISSION', perm.ref, undefined, { code, description });
      console.log(`CREADO permiso ${perm.ref} ${code}`);
    } else console.log(`ya existía permiso ${perm.ref} ${code}`);
  }
  for (const [roleCode, codes] of Object.entries(GRANTS)) {
    const role = await prisma.role.findUnique({ where: { code: roleCode } });
    if (!role) { console.log(`AVISO: no existe el rol ${roleCode}; se omite`); continue; }
    for (const code of codes) {
      const perm = await prisma.permission.findUniqueOrThrow({ where: { code } });
      const key = { roleId_permissionId: { roleId: role.id, permissionId: perm.id } };
      if (await prisma.rolePermission.findUnique({ where: key })) { console.log(`ya asignado ${code} → ${roleCode}`); continue; }
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
      await audit('GRANT_PERMISSION', role.ref, undefined, { role: roleCode, permission: code });
      console.log(`ASIGNADO ${code} → ${roleCode}`);
    }
  }
}

async function habilidades() {
  const agent = await prisma.agent.findUnique({ where: { code: 'paula' } });
  if (!agent) { console.log('AVISO: no existe el agente paula; se omiten las habilidades'); return; }
  paulaAgentId = agent.id;

  for (const [code, name, type, riskLevel, toolRef] of [...BASE, ...NUEVAS]) {
    const found = await prisma.skill.findUnique({ where: { agentId_code: { agentId: agent.id, code } } });
    if (found) { console.log(`ya existía habilidad ${found.ref} ${code}`); continue; }
    const ref = await nextRef('HAB', 4, async (r) => !!(await prisma.skill.findUnique({ where: { ref: r } })));
    const skill = await prisma.skill.create({ data: { ref, agentId: agent.id, code, name, type, riskLevel, status: EntityStatus.ACTIVE, toolRef } });
    await audit('CREATE_SKILL', skill.ref, undefined, { code, name, status: 'ACTIVE' });
    console.log(`CREADA habilidad ${skill.ref} ${code}`);
  }

  for (const code of SIN_BOT) {
    const s = await prisma.skill.findUnique({ where: { agentId_code: { agentId: agent.id, code } } });
    if (!s) { console.log(`no existe ${code}; nada que suspender`); continue; }
    const toolRef = s.toolRef?.includes(NOTA_SIN_BOT) ? s.toolRef : `${s.toolRef ?? ''} ${NOTA_SIN_BOT}`.trim();
    if (s.status === EntityStatus.SUSPENDED && toolRef === s.toolRef) { console.log(`ya suspendida ${s.ref} ${code}`); continue; }
    await prisma.skill.update({ where: { id: s.id }, data: { status: EntityStatus.SUSPENDED, toolRef } });
    await audit('SET_SKILL_STATUS', s.ref, { status: s.status, toolRef: s.toolRef }, { status: 'SUSPENDED', toolRef });
    console.log(`SUSPENDIDA ${s.ref} ${code}`);
  }
}

async function main() {
  const agent = await prisma.agent.findUnique({ where: { code: 'paula' }, select: { id: true } });
  paulaAgentId = agent?.id;
  await permisos();
  await habilidades();
  console.log('Listo.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
