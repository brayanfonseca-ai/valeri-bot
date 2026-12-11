// Permiso "templates.manage" (crear y enviar plantillas de WhatsApp) asignado al SUPERADMIN.
// Los demás roles lo reciben desde Roles → Matriz de permisos. Idempotente.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const nextRef = async (prefix: string) => {
  const rows = await prisma.$queryRawUnsafe<{ value: number }[]>(
    `INSERT INTO ref_counters (prefix, value) VALUES ('${prefix}', 1)
     ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
     RETURNING value;`,
  );
  return `${prefix}-${String(rows[0].value).padStart(4, '0')}`;
};

async function main() {
  const code = 'templates.manage';
  let perm = await prisma.permission.findUnique({ where: { code } });
  if (!perm) {
    perm = await prisma.permission.create({ data: { ref: await nextRef('PER'), code, description: 'Crear y enviar plantillas de WhatsApp' } });
    console.log(`CREADO permiso ${perm.ref} ${code}`);
  } else console.log(`ya existía ${perm.ref} ${code}`);
  const superadmin = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPERADMIN' } });
  await prisma.rolePermission.upsert({
    where: { roleId_permissionId: { roleId: superadmin.id, permissionId: perm.id } },
    create: { roleId: superadmin.id, permissionId: perm.id },
    update: {},
  });
  console.log('asignado a SUPERADMIN');
}

main().finally(() => prisma.$disconnect());
