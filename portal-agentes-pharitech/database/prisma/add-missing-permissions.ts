// Agrega los permisos de eliminar (*.delete) que el frontend ya usa (CRUD completo) pero
// el seed del backend nunca creo. Idempotente.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const MISSING: Array<[string, string]> = [
  ['users.delete', 'Eliminar usuarios'],
  ['roles.delete', 'Eliminar roles'],
  ['skills.delete', 'Eliminar habilidades'],
  ['companies.delete', 'Eliminar empresas'],
  ['agents.delete', 'Eliminar agentes'],
];

const nextRef = async (prefix: string) => {
  const rows = await prisma.$queryRawUnsafe<{ value: number }[]>(
    `INSERT INTO ref_counters (prefix, value) VALUES ('${prefix}', 1)
     ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
     RETURNING value;`,
  );
  return `${prefix}-${String(rows[0].value).padStart(4, '0')}`;
};

async function main() {
  const superadmin = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPERADMIN' } });
  for (const [code, description] of MISSING) {
    let perm = await prisma.permission.findUnique({ where: { code } });
    if (!perm) {
      const ref = await nextRef('PER');
      perm = await prisma.permission.create({ data: { ref, code, description } });
      console.log(`CREADO permiso: ${code}`);
    }
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: superadmin.id, permissionId: perm.id } },
      create: { roleId: superadmin.id, permissionId: perm.id },
      update: {},
    });
  }
  console.log('Listo: permisos de eliminar creados y asignados a SUPERADMIN.');
}

main().finally(() => prisma.$disconnect());
