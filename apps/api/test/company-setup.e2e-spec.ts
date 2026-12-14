import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { AuthUser } from '../src/common/auth-user';
import { gstinCheck } from '../src/common/gst';
import { OrgService } from '../src/org/org.service';
import { asTenant } from '../src/prisma/tenant-context';
import { createApp, invite, registerCompany, Session } from './helpers';

const gstinFor = (pan: string) => `27${pan}1Z${gstinCheck(`27${pan}1Z`)}`;

describe('Setting up a company', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let dev: Session;

  const save = async (body: object, status = 200, s = admin) => (await s.agent.patch('/company').send(body).expect(status)).body as Record<string, unknown>;
  const me = async (s: Session) => (await s.agent.get('/auth/me').expect(200)).body as { needsSetup: boolean; tenant: Record<string, unknown> };

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    dev = await invite(app, admin, { name: 'Dev', roles: ['EMPLOYEE'], managerId: admin.id });
  });
  afterAll(() => app.close());

  it('points admins to the guide until one of them finishes it', async () => {
    expect((await me(admin)).needsSetup).toBe(true);
    expect((await me(dev)).needsSetup).toBe(false);
    await save({ setupDone: true }, 403, dev);
    await save({ setupDone: false }, 400);
    const { setupDoneAt } = await save({ setupDone: true });
    expect(setupDoneAt).toEqual(expect.any(String));
    expect(await me(admin)).toMatchObject({ needsSetup: false });
    expect((await me(admin)).tenant).not.toHaveProperty('setupDoneAt');
    // Going through it again does not change when it was done.
    expect((await save({ setupDone: true })).setupDoneAt).toBe(setupDoneAt);
    // Another company has its own.
    expect((await me(await registerCompany(app, 'Other'))).needsSetup).toBe(true);
  });

  it('looks again whether the admin still is one, as a change can wait its turn', async () => {
    const { tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: dev.id } });
    const actor = { id: dev.id, tenantId, roles: ['ADMIN'] } as unknown as AuthUser;
    await expect(asTenant(tenantId, () => app.get(OrgService).updateCompany(actor, { name: 'Mine' }))).rejects.toThrow('You are no longer an admin here');
  });

  it('turns tabs in an address into spaces', async () => {
    expect(await save({ address: '12 MG Road\tPune' })).toMatchObject({ address: '12 MG Road Pune' });
  });

  it('keeps the details of the company', async () => {
    const details = { name: 'Acme', legalName: 'Acme IT Services Private Limited', pan: 'AAPFU0939F', address: '12 MG Road\nPune 411001', fiscalYearStartMonth: 1, timezone: 'Asia/Dubai' };
    expect(await save({ ...details, pan: ' aapfu0939f ', address: ' 12 MG Road\r\nPune 411001\n' })).toMatchObject(details);
    expect((await dev.agent.get('/company').expect(200)).body).toMatchObject({ ...details, baseCurrency: 'INR' });
    expect((await me(admin)).tenant).toMatchObject({ name: 'Acme', fiscalYearStartMonth: 1, timezone: 'Asia/Dubai' });
    // Only what is sent changes, and empty takes away what may be missing.
    expect(await save({ legalName: '', address: null })).toMatchObject({ ...details, legalName: null, address: null });
    for (const bad of [{ name: '' }, { name: null }, { name: 'a\nb' }, { pan: 'ABC' }, { fiscalYearStartMonth: 13 }, { fiscalYearStartMonth: null }, { timezone: 'Mars/Base' }, { timezone: null }, { address: 'x'.repeat(501) }, { baseCurrency: 'USD' }]) await save(bad, 400);
    await save(details, 403, dev);
  });

  it('finds a GSTIN that is for another PAN', async () => {
    await save({ gstin: null, pan: 'AAPFU0939F' });
    expect((await save({ gstin: gstinFor('AAACB1234C') }, 400)).message).toMatch(/belongs to the PAN AAACB1234C, not to AAPFU0939F/);
    await save({ gstin: gstinFor('AAPFU0939F') });
    await save({ pan: 'AAACB1234C' }, 400);
    // Both at once is how to move to another registration.
    await save({ pan: 'AAACB1234C', gstin: gstinFor('AAACB1234C') });
    await save({ pan: null });
    await save({ gstin: null });
  });

  it('keeps the fiscal year once budgets go by it', async () => {
    await save({ fiscalYearStartMonth: 4 });
    const departmentId = ((await admin.agent.post('/departments').send({ name: 'Sales', code: 'SALES' }).expect(201)).body as { id: string }).id;
    const budget = async (period: string) => (await admin.agent.post('/budgets').send({ period, date: '2026-12-01', allocated: 1000, control: 'WARN', departmentId }).expect(201)).body as { id: string };
    await budget('MONTH');
    await save({ fiscalYearStartMonth: 1 });
    await budget('YEAR');
    expect((await save({ fiscalYearStartMonth: 4 }, 409)).message).toMatch(/first month of the fiscal year stays/);
    // The rest of the form can still be saved with the month as it is.
    await save({ fiscalYearStartMonth: 1, name: 'Acme again' });
    await prisma.budget.deleteMany({});
    await save({ fiscalYearStartMonth: 4 });
  });

  it('shows in the audit log', async () => {
    const audit = JSON.stringify((await admin.agent.get('/audit').expect(200)).body);
    for (const field of ['setupDoneAt', 'pan', 'fiscalYearStartMonth']) expect(audit).toContain(`"${field}"`);
  });
});
