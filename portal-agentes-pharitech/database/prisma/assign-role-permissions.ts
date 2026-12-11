// Script puntual: el seed creo roles y permisos pero nunca los conecto (role_permissions
// vacia). Esto replica la matriz que ya tenia el frontend de demostracion
// (features/config/governance.store.ts#INITIAL_ROLES) para que el menu real (shell.ts,
// que filtra por auth.can(perm)) muestre las mismas opciones que antes.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const ALL_CODES = [
  'users.read', 'users.manage', 'users.delete', 'roles.read', 'roles.manage', 'roles.delete',
  'access.assign', 'access.revoke', 'policies.manage', 'skills.manage', 'skills.delete',
  'companies.manage', 'companies.delete', 'agents.read', 'agents.create', 'agents.update',
  'agents.suspend', 'agents.delete', 'audit.read', 'audit.export',
];
const READS = ['users.read', 'roles.read', 'agents.read', 'audit.read'];

const MATRIX: Record<string, string[]> = {
  SUPERADMIN: ALL_CODES,
  DELEGATED_ADMIN: ['users.read', 'roles.read', 'access.assign', 'access.revoke', 'skills.manage', 'agents.read', 'agents.update', 'audit.read'],
  SUPERVISOR: [...READS],
  OPERATOR: ['agents.read'],
  AUDITOR: [...READS, 'audit.export'],
  CONSULTANT: ['agents.read', 'users.read'],
  DEVELOPER: ['agents.read', 'agents.update', 'audit.read'],
  BOT_EMPLOYEE: [],
  BOT_TEAM_LEAD: [],
  BOT_DRIVER: [],
};

async function main() {
  const permissions = await prisma.permission.findMany();
  const permByCode = new Map(permissions.map((p) => [p.code, p.id]));

  for (const [roleCode, codes] of Object.entries(MATRIX)) {
    const role = await prisma.role.findUnique({ where: { code: roleCode } });
    if (!role) { console.log(`ROL NO ENCONTRADO: ${roleCode}`); continue; }

    const missing = codes.filter((c) => !permByCode.has(c));
    if (missing.length) console.log(`PERMISOS NO ENCONTRADOS para ${roleCode}: ${missing.join(', ')}`);

    const permissionIds = codes.map((c) => permByCode.get(c)).filter((id): id is string => !!id);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    if (permissionIds.length) {
      await prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true,
      });
    }
    console.log(`${roleCode}: ${permissionIds.length} permisos asignados`);
  }
}

main().finally(() => prisma.$disconnect());
