// Script puntual: crea usuarios de prueba con contrasenas conocidas (no aleatorias),
// para poder entregarlas de forma legible. Usa el mismo hash (scrypt) que el backend real.
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const prisma = new PrismaClient();

function hash(plain: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(plain, salt, 64);
  return `${salt.toString('hex')}:${derived.toString('hex')}`;
}

const nextRef = async (prefix: string) => {
  const rows = await prisma.$queryRawUnsafe<{ value: number }[]>(
    `INSERT INTO ref_counters (prefix, value) VALUES ('${prefix}', 1)
     ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
     RETURNING value;`,
  );
  return `${prefix}-${String(rows[0].value).padStart(4, '0')}`;
};

const users: Array<{ name: string; email: string; password: string; roleCode: string; companyCode: string; status: 'ACTIVE' | 'SUSPENDED' | 'PENDING' }> = [
  { name: 'Laura Mendoza', email: 'laura.m@pharitech.co', password: 'Faro#Delegada26', roleCode: 'DELEGATED_ADMIN', companyCode: 'TVIGIA', status: 'ACTIVE' },
  { name: 'Andrés Ríos', email: 'andres.r@pharitech.co', password: 'Faro#Auditor26', roleCode: 'AUDITOR', companyCode: 'VILOGIC', status: 'ACTIVE' },
  { name: 'Camila Duarte', email: 'camila.d@pharitech.co', password: 'Faro#Dev26', roleCode: 'DEVELOPER', companyCode: 'VESPECIAL', status: 'ACTIVE' },
  { name: 'Sergio Pardo', email: 'sergio.p@pharitech.co', password: 'Faro#Consulta26', roleCode: 'CONSULTANT', companyCode: 'VILOGIC', status: 'SUSPENDED' },
];

async function main() {
  for (const u of users) {
    const existing = await prisma.user.findUnique({ where: { email: u.email } });
    if (existing) {
      console.log(`YA EXISTE: ${u.email} (${existing.ref})`);
      continue;
    }
    const role = await prisma.role.findUniqueOrThrow({ where: { code: u.roleCode } });
    const company = await prisma.company.findUniqueOrThrow({ where: { code: u.companyCode } });
    const ref = await nextRef('USR');
    const created = await prisma.user.create({
      data: {
        ref, displayName: u.name, email: u.email, status: u.status,
        passwordHash: hash(u.password), portalRoleId: role.id, homeCompanyId: company.id,
      },
    });
    console.log(`CREADO: ${created.ref} | ${u.email} | ${u.password} | ${u.roleCode} | ${u.companyCode} | ${u.status}`);
  }
}

main().finally(() => prisma.$disconnect());
