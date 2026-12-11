/**
 * Development seed: one demo company with an admin, a team lead and a developer.
 * Safe to rerun; it does nothing if the demo admin already exists. Never run against production.
 */
import { PrismaClient, Role, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { DEFAULT_CATEGORIES } from '../src/auth/default-categories';

// The owner connection: the seed creates a tenant, which row-level security only allows the API in system mode.
const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
const PASSWORD = 'demo-password-123';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
  if (await prisma.user.findUnique({ where: { email: 'admin@demo.test' } })) {
    console.log('Demo data already present; nothing to do.');
    return;
  }
  const passwordHash = await bcrypt.hash(PASSWORD, 12);

  await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({ data: { name: 'Demo IT Services', baseCurrency: 'INR' } });
    await tx.expenseCategory.createMany({ data: DEFAULT_CATEGORIES.map((c) => ({ ...c, tenantId: tenant.id })) });
    const eng = await tx.department.create({ data: { tenantId: tenant.id, name: 'Engineering', code: 'ENG' } });
    await tx.project.create({
      data: { tenantId: tenant.id, code: 'ACME-WEB', name: 'Acme web revamp', client: 'Acme Corp', billable: true },
    });
    const admin = await tx.user.create({
      data: {
        tenantId: tenant.id, name: 'Asha Admin', email: 'admin@demo.test', passwordHash,
        roles: [Role.ADMIN, Role.FINANCE, Role.EMPLOYEE], status: UserStatus.ACTIVE,
      },
    });
    const lead = await tx.user.create({
      data: {
        tenantId: tenant.id, name: 'Leela Lead', email: 'lead@demo.test', passwordHash, designation: 'Engineering Manager',
        roles: [Role.MANAGER, Role.EMPLOYEE], status: UserStatus.ACTIVE, departmentId: eng.id, managerId: admin.id,
      },
    });
    await tx.user.create({
      data: {
        tenantId: tenant.id, name: 'Dev Patel', email: 'dev@demo.test', passwordHash, designation: 'Software Engineer',
        roles: [Role.EMPLOYEE], status: UserStatus.ACTIVE, departmentId: eng.id, managerId: lead.id,
      },
    });
  });
  console.log(`Seeded demo company. Sign in as admin@demo.test, lead@demo.test or dev@demo.test with "${PASSWORD}".`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
