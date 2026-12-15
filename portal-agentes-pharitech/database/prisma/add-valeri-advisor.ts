// Atencion por asesor en Valeri: asegura que el agente `valeri` tenga la habilidad `escalar_asesor` ACTIVA
// (la consulta el bot en GET /runtime/agents/valeri/skills para mostrar "Hablar con un asesor").
// Idempotente y sin borrados: crea la habilidad si falta; si existe en otro estado (PENDING, SUSPENDED, INACTIVE)
// la pasa a ACTIVE. Si esta ARCHIVADA no la toca (restaurarla es decision del SUPERADMIN) y lo avisa.
// Los permisos conversations.operate / conversations.assign los crea add-paula-integration.ts (son compartidos).
// Cada cambio queda en la auditoria del portal. Ejecutar:  npx tsx database/prisma/add-valeri-advisor.ts
import { EntityStatus, PrismaClient, RiskLevel } from '@prisma/client';

const prisma = new PrismaClient();
const ACTOR = 'script:add-valeri-advisor';
const SKILLS = [
  { code: 'escalar_asesor', name: 'Hablar con un asesor', type: 'Escalamiento', riskLevel: RiskLevel.LOW, toolRef: 'Consola Valeri (JAN)' },
  {
    code: 'agente_prueba',
    name: 'Agente de prueba',
    // El modelo Skill no tiene columna de descripcion: se deja aqui como documentacion (y en toolRef el destino).
    // Descripcion: "Agente de IA de pruebas (AgentCore jefe_ia). Solo visible para números autorizados de prueba."
    type: 'Agente IA',
    riskLevel: RiskLevel.LOW,
    toolRef: 'AgentCore jefe_ia',
  },
];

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

async function audit(agentId: string, eventType: string, resourceRef: string, before?: unknown, after?: unknown) {
  const ref = await nextRef('AUD', 6, async (r) => !!(await prisma.auditEvent.findUnique({ where: { ref: r } })));
  await prisma.auditEvent.create({
    data: {
      ref,
      actorType: 'SYSTEM',
      actorRef: ACTOR,
      eventType,
      resourceRef,
      agentId,
      beforeJson: before === undefined ? undefined : JSON.parse(JSON.stringify(before)),
      afterJson: after === undefined ? undefined : JSON.parse(JSON.stringify(after)),
      result: 'OK',
      requestId: 'script',
    },
  });
}

async function main() {
  const agent = await prisma.agent.findUnique({ where: { code: 'valeri' } });
  if (!agent) { console.log('AVISO: no existe el agente valeri; nada que hacer.'); return; }

  for (const SKILL of SKILLS) {
  const found = await prisma.skill.findUnique({ where: { agentId_code: { agentId: agent.id, code: SKILL.code } } });
  if (!found) {
    const ref = await nextRef('HAB', 4, async (r) => !!(await prisma.skill.findUnique({ where: { ref: r } })));
    const s = await prisma.skill.create({ data: { ref, agentId: agent.id, ...SKILL, status: EntityStatus.ACTIVE } });
    await audit(agent.id, 'CREATE_SKILL', s.ref, undefined, { code: SKILL.code, name: SKILL.name, status: 'ACTIVE' });
    console.log(`CREADA habilidad ${s.ref} ${SKILL.code} (ACTIVE)`);
  } else if (found.archivedAt) {
    console.log(`AVISO: la habilidad ${found.ref} ${SKILL.code} está ARCHIVADA; no se restaura automáticamente (hazlo desde el portal como SUPERADMIN).`);
  } else if (found.status !== EntityStatus.ACTIVE) {
    await prisma.skill.update({ where: { id: found.id }, data: { status: EntityStatus.ACTIVE } });
    await audit(agent.id, 'SET_SKILL_STATUS', found.ref, { status: found.status }, { status: 'ACTIVE' });
    console.log(`ACTIVADA habilidad ${found.ref} ${SKILL.code} (antes ${found.status})`);
  } else {
    console.log(`ya existía y está ACTIVE: ${found.ref} ${SKILL.code}`);
  }
  }

  if (agent.status !== EntityStatus.ACTIVE || agent.archivedAt) {
    console.log(`AVISO: el agente valeri está ${agent.archivedAt ? 'ARCHIVADO' : agent.status}; el bot no ofrecerá la habilidad hasta que el agente esté ACTIVE.`);
  }
  console.log('Listo.');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
