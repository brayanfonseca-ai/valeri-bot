// 1) Crea el permiso policies.delete (CRUD completo de politicas) y lo asigna a SUPERADMIN.
// 2) Carga en access_policies_simple las politicas de ejemplo que antes solo vivian en el navegador.
// Idempotente: el permiso usa upsert y las politicas solo se insertan si la tabla esta vacia.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const nextRef = async (prefix: string) => {
  const rows = await prisma.$queryRaw<{ value: number }[]>`
    INSERT INTO ref_counters (prefix, value) VALUES (${prefix}, 1)
    ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
    RETURNING value;`;
  return `${prefix}-${String(rows[0].value).padStart(4, '0')}`;
};

type Seed = { effect: 'ALLOW' | 'DENY'; agent: string; company?: string; email?: string; validUntil?: string; reason: string };

const POLICIES: Seed[] = [
  { effect: 'ALLOW', agent: 'valeri', company: 'TVIGIA', reason: 'Despliegue de gestión humana' },
  { effect: 'ALLOW', agent: 'valeri', company: 'VILOGIC', reason: 'Despliegue de gestión humana' },
  { effect: 'ALLOW', agent: 'valeri', company: 'VESPECIAL', reason: 'Despliegue de gestión humana' },
  { effect: 'ALLOW', agent: 'paula', company: 'TVIGIA', reason: 'Atención a conductores' },
  { effect: 'ALLOW', agent: 'paula', company: 'VESPECIAL', reason: 'Atención a conductores' },
  { effect: 'DENY', agent: 'paula', email: 'camila.d@pharitech.co', reason: 'Su rol solo cubre diagnóstico de Valeri' },
];

async function main() {
  const superadmin = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPERADMIN' } });
  let perm = await prisma.permission.findUnique({ where: { code: 'policies.delete' } });
  if (!perm) {
    perm = await prisma.permission.create({ data: { ref: await nextRef('PER'), code: 'policies.delete', description: 'Eliminar políticas' } });
    console.log('CREADO permiso policies.delete');
  }
  await prisma.rolePermission.upsert({
    where: { roleId_permissionId: { roleId: superadmin.id, permissionId: perm.id } },
    create: { roleId: superadmin.id, permissionId: perm.id },
    update: {},
  });

  if ((await prisma.accessPolicySimple.count()) > 0) {
    console.log('Ya hay políticas en la base: no se cargan ejemplos.');
    return;
  }
  for (const p of POLICIES) {
    const agent = await prisma.agent.findUnique({ where: { code: p.agent } });
    const company = p.company ? await prisma.company.findUnique({ where: { code: p.company } }) : null;
    const user = p.email ? await prisma.user.findFirst({ where: { email: p.email } }) : null;
    if (!agent || (p.company && !company) || (p.email && !user)) {
      console.log(`OMITIDA (no existe agente/sujeto): ${p.agent} ${p.company ?? p.email}`);
      continue;
    }
    const subjectName = company?.name ?? user!.displayName;
    const ref = await nextRef('POL');
    await prisma.accessPolicySimple.create({
      data: {
        ref, name: `${p.effect === 'ALLOW' ? 'Acceso' : 'Bloqueo'} ${agent.name} · ${subjectName}`,
        effect: p.effect, agentId: agent.id, subjectType: company ? 'COMPANY' : 'USER',
        companyId: company?.id, userId: user?.id, validUntil: p.validUntil ? new Date(p.validUntil) : null,
        reason: p.reason, createdBy: 'USR-0001', status: 'ACTIVE',
      },
    });
    console.log(`CREADA ${ref}: ${p.effect} ${agent.name} · ${subjectName}`);
  }
}

main().finally(() => prisma.$disconnect());
