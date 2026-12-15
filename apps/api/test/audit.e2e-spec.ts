import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { EscalationService } from '../src/approvals/escalation.service';
import { MailService } from '../src/notifications/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { asTenant } from '../src/prisma/tenant-context';
import { categoryId, createApp, invite, PASSWORD, PNG, registerCompany, Session, today } from './helpers';

interface Act {
  id: string;
  at: string;
  person: { id: string; name: string } | null;
  ip: string | null;
  lines: { entity: string; entityId: string; action: string; label: string; amount?: number; comment?: string; changes: { field: string; from: unknown; to: unknown; hidden?: true }[] }[];
  unshown: number;
}

describe('Audit log', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session & { email: string };
  let lead: Session & { email: string };
  let dev: Session & { email: string };
  let tenantId: string;

  const log = async (query = '', by: Session = admin) => (await by.agent.get(`/audit?${query}`).expect(200)).body as { items: Act[]; next: string | null };
  const last = async () => (await log()).items[0];
  const claim = async (merchant = 'Uber', amount = 400) =>
    (await dev.agent.post('/expenses').send({ expenseDate: today(), merchant, amount, categoryId: await categoryId(dev, 'TRAVEL'), paymentMode: 'CASH' }).expect(201)).body.id as string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lee Lead', roles: ['MANAGER', 'EMPLOYEE'] });
    dev = await invite(app, admin, { name: 'Dev Kumar', roles: ['EMPLOYEE'], managerId: lead.id });
    ({ tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } }));
  });
  afterAll(() => app.close());

  it('follows a claim from draft to payment, with person, address, and before and after', async () => {
    const id = await claim();
    expect(await last()).toMatchObject({
      person: { id: dev.id, name: 'Dev Kumar' },
      ip: '127.0.0.1',
      lines: [{ entity: 'Expense', entityId: id, action: 'CREATED', label: 'Uber (Dev Kumar)', amount: 400 }],
    });

    await dev.agent.patch(`/expenses/${id}`).send({ amount: 450, merchant: 'Uber India' }).expect(200);
    expect((await last()).lines).toEqual([
      expect.objectContaining({ action: 'CHANGED', changes: expect.arrayContaining([{ field: 'amount', from: 400, to: 450 }, { field: 'merchant', from: 'Uber', to: 'Uber India' }]) as unknown }),
    ]);

    await dev.agent.post(`/expenses/${id}/receipts`).attach('file', PNG, 'bill.png').expect(201);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'Receipt', action: 'CREATED', label: 'bill.png' })]);

    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect((await last()).lines).toEqual([
      expect.objectContaining({ entity: 'Expense', entityId: id, action: 'SUBMITTED', changes: expect.arrayContaining([{ field: 'status', from: 'DRAFT', to: 'SUBMITTED' }, { field: 'approverId', from: null, to: 'Lee Lead' }]) as unknown }),
    ]);

    await lead.agent.post(`/expenses/${id}/approve`).send({ comment: 'Client visit' }).expect(200);
    expect(await last()).toMatchObject({
      person: { id: lead.id },
      lines: [{ entity: 'Expense', entityId: id, action: 'APPROVED', label: 'Uber India (Dev Kumar)', amount: 450, comment: 'Client visit' }],
    });

    const batch = (await admin.agent.post('/payment-batches').send({ expenseIds: [id], mode: 'NEFT', payDate: today() }).expect(201)).body as { id: string; number: number };
    const scheduled = await last();
    expect(scheduled.lines.map((l) => [l.entity, l.action])).toEqual(expect.arrayContaining([['PaymentBatch', 'CREATED'], ['Payout', 'CREATED'], ['Expense', 'SCHEDULED']]));
    expect(scheduled.lines).toHaveLength(3);

    await admin.agent.post(`/payment-batches/${batch.id}/pay`).send({ reference: 'UTR-77', payoutIds: [scheduled.lines.find((l) => l.entity === 'Payout')!.entityId] }).expect(200);
    const paid = await last();
    expect(paid.person!.id).toBe(admin.id);
    expect(paid.lines.map((l) => [l.entity, l.action])).toEqual(expect.arrayContaining([['PaymentBatch', 'CHANGED'], ['Expense', 'PAID']]));
    expect(JSON.stringify(paid)).toContain('UTR-77');
  });

  it('keeps a deleted draft', async () => {
    const id = await claim('Mistake');
    await dev.agent.delete(`/expenses/${id}`).expect(204);
    expect((await last()).lines).toEqual([expect.objectContaining({ entityId: id, action: 'DELETED', label: 'Mistake (Dev Kumar)', changes: expect.arrayContaining([{ field: 'amount', from: 400, to: null }]) as unknown })]);
  });

  it('records settings, with approval steps as one change of their rule', async () => {
    const dept = (await admin.agent.post('/departments').send({ name: 'Engineering', code: 'ENG' }).expect(201)).body as { id: string };
    await admin.agent.patch(`/departments/${dept.id}`).send({ headId: lead.id }).expect(200);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'Department', action: 'CHANGED', label: 'Engineering', changes: [{ field: 'headId', from: null, to: 'Lee Lead' }] })]);

    // Saving without a change is not a change.
    const before = await last();
    await admin.agent.patch(`/departments/${dept.id}`).send({ headId: lead.id }).expect(200);
    expect((await last()).id).toBe(before.id);

    const rule = (await admin.agent.post('/approval-rules').send({ name: 'Big', priority: 5, active: false, steps: [{ kind: 'FINANCE' }] }).expect(201)).body as { id: string };
    await admin.agent.patch(`/approval-rules/${rule.id}`).send({ steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: lead.id }] }).expect(200);
    expect((await last()).lines).toEqual([
      expect.objectContaining({ entity: 'ApprovalRule', entityId: rule.id, action: 'CHANGED', label: 'Big', changes: [{ field: 'steps', from: ['FINANCE'], to: ['REPORTING_MANAGER', 'Lee Lead'] }] }),
    ]);
    await admin.agent.delete(`/approval-rules/${rule.id}`).expect(204);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'ApprovalRule', action: 'DELETED', label: 'Big' })]);
  });

  it('says that a secret changed, never what it is', async () => {
    const accountNumber = '98765432109876';
    await dev.agent.put('/me/bank-details').send({ holderName: 'Dev Kumar', accountNumber, ifsc: 'HDFC0001234', currentPassword: PASSWORD }).expect(200);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'BankAccount', action: 'CREATED', label: 'Dev Kumar', changes: expect.arrayContaining([{ field: 'sealed', from: false, to: true, hidden: true }]) as unknown })]);

    const p = await invite(app, admin, { name: 'Pat Change', roles: ['EMPLOYEE'] });
    await p.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'another-horse-battery' }).expect(200);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'User', label: 'Pat Change', changes: [{ field: 'passwordHash', from: true, to: true, hidden: true }] })]);

    const rows = JSON.stringify(await prisma.auditLog.findMany({ where: { tenantId }, select: { data: true, was: true } }));
    const users = await prisma.user.findMany({ where: { tenantId } });
    const { sealed } = await prisma.bankAccount.findFirstOrThrow({ where: { tenantId } });
    for (const secret of [accountNumber, sealed, ...users.map((u) => u.passwordHash!)]) expect(rows).not.toContain(secret);
  });

  it('keeps every column that sounds like a secret out, also ones added later', async () => {
    const columns = await prisma.$queryRaw<{ table: string; column: string; trigger: string }[]>`
      SELECT c.relname AS "table", a.attname AS "column", pg_get_triggerdef(t.oid) AS "trigger"
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE t.tgname = 'audit' AND a.attname ~* 'hash|secret|sealed|token|password|recovery|p256dh|^auth$|endpoint|storageKey'`;
    expect(columns.length).toBeGreaterThan(12);
    expect(columns.filter((c) => !c.trigger.includes(c.column)).map((c) => `${c.table}.${c.column}`)).toEqual([]);

    const device = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/secret-address', p256dh: 'secret-key', auth: 'secret-auth' };
    await prisma.pushDevice.create({ data: { ...device, tenantId, userId: dev.id, label: 'Firefox on Linux' } });
    const act = await last();
    expect(act.lines).toEqual([expect.objectContaining({ entity: 'PushDevice', action: 'CREATED', label: 'Dev Kumar' })]);
    expect(JSON.stringify(await prisma.auditLog.findMany({ where: { tenantId, entity: 'PushDevice' }, select: { data: true } }))).not.toMatch(/secret-/);
  });

  it('shows what a big act was about, whatever the number of claims', async () => {
    const category = await categoryId(dev, 'TRAVEL');
    await prisma.expense.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({ tenantId, userId: dev.id, expenseDate: new Date(today()), merchant: `Cab ${i}`, amount: 100, currency: 'INR', categoryId: category, paymentMode: 'CASH' as const, status: 'APPROVED' as const, decidedAt: new Date() })),
    });
    const ids = (await prisma.expense.findMany({ where: { tenantId, merchant: { startsWith: 'Cab ' } }, select: { id: true } })).map((e) => e.id);
    const { id } = (await admin.agent.post('/payment-batches').send({ expenseIds: ids, mode: 'NEFT', payDate: today() }).expect(201)).body as { id: string };
    await admin.agent.post(`/payment-batches/${id}/cancel`).expect(200);
    const act = await last();
    expect(act.lines[0]).toMatchObject({ entity: 'PaymentBatch', entityId: id, changes: [{ field: 'status', from: 'OPEN', to: 'CANCELLED' }] });
    expect(act.lines[1]).toMatchObject({ entity: 'Expense', action: 'UNSCHEDULED', amount: 100 });
    expect(act.unshown).toBeGreaterThan(0);
  });

  it('says when a handover of approvals was cancelled', async () => {
    const { id } = (await lead.agent.post('/delegations').send({ delegateId: admin.id, startDate: today(), endDate: today() }).expect(201)).body as { id: string };
    await lead.agent.delete(`/delegations/${id}`);
    expect((await last()).lines).toEqual([expect.objectContaining({ entity: 'Delegation', label: 'Lee Lead to Asha Admin', changes: [{ field: 'cancelledAt', from: null, to: expect.stringMatching(/Z$/) as unknown }] })]);
  });

  it('tells sign-ins, refused attempts and the app itself apart', async () => {
    const p = await invite(app, admin, { name: 'Sam Sign', roles: ['EMPLOYEE'] });
    expect(await last()).toMatchObject({ person: { id: p.id }, lines: [{ entity: 'User', changes: [{ field: 'lastSignInAt', from: null, to: expect.stringMatching(/Z$/) as unknown }] }] });

    const stranger = request(app.getHttpServer());
    for (let i = 0; i < 5; i++) await stranger.post('/auth/login').send({ email: p.email, password: 'not-the-password' }).expect(401);
    expect(await last()).toMatchObject({ person: null, ip: '127.0.0.1', lines: [{ label: 'Sam Sign', changes: [{ field: 'lockedUntil', from: null }] }] });

    const id = await claim('Late taxi');
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    // A reminder first, then the move to the next person.
    for (const hours of [25, 50]) await app.get(EscalationService).runOnce(new Date(Date.now() + hours * 3_600_000));
    const moved = (await log('kind=claims')).items[0];
    expect(moved).toMatchObject({ person: null, ip: null, lines: [{ entityId: id, action: 'ESCALATED' }] });
  });

  it('names the person who approves from an email without signing in', async () => {
    const id = await claim('Hotel');
    const mail = app.get(MailService);
    mail.sent.length = 0;
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    let token: string | undefined;
    for (let i = 0; i < 50 && !token; i++) {
      token = /approve[^\s"]*[#?](?:token=)?([\w-]{20,})/.exec(mail.sent.map((m) => m.text).join('\n'))?.[1];
      if (!token) await new Promise((r) => setTimeout(r, 20));
    }
    await request(app.getHttpServer()).post('/approval-links/approve').send({ token }).expect(200);
    expect(await last()).toMatchObject({ person: { id: lead.id }, ip: '127.0.0.1', lines: [{ entityId: id, action: 'APPROVED' }] });
  });

  it('takes the address its own proxy reports, not one the caller adds', async () => {
    let hours = 30;
    const from = async (header: string) => {
      await admin.agent.patch('/company').set('X-Forwarded-For', header).send({ approvalSlaHours: ++hours }).expect(200);
      return (await last()).ip;
    };
    expect(await from('1.1.1.1, 203.0.113.9')).toBe('203.0.113.9');
    expect(await from('2001:db8::7')).toBe('2001:db8::7');
    expect(await from('203.0.113.8:51234')).toBe('203.0.113.8');
    expect(await from("<script>alert('x')</script>")).toBe('unknown');
  });

  it('cannot be written, changed or emptied, by the API or by the owner', async () => {
    const api = app.get(PrismaService);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { tenantId } });
    const copy = { tenantId, at: row.at, tx: row.tx, entity: row.entity, entityId: row.entityId, action: row.action, data: row.data as object };
    await expect(asTenant(tenantId, () => api.auditLog.create({ data: copy }))).rejects.toThrow(/permission denied/);
    await expect(asTenant(tenantId, () => api.auditLog.updateMany({ data: { ip: null } }))).rejects.toThrow(/permission denied/);
    await expect(asTenant(tenantId, () => api.auditLog.deleteMany())).rejects.toThrow(/permission denied/);
    // Nor can the API make the trigger log something that never happened.
    await expect(
      asTenant(tenantId, () =>
        api.$transaction(async (tx) => {
          await tx.$executeRawUnsafe('CREATE TEMP TABLE "ExpenseEvent" ("tenantId" uuid, "expenseId" uuid, "action" text) ON COMMIT DROP');
          await tx.$executeRawUnsafe(`CREATE TRIGGER forged AFTER INSERT ON pg_temp."ExpenseEvent" FOR EACH ROW EXECUTE FUNCTION audit_row('expenseId', '', '')`);
        }),
      ),
    ).rejects.toThrow(/permission denied for function audit_row/);
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { ip: null } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.$executeRawUnsafe('TRUNCATE "AuditLog"')).rejects.toThrow(/cannot be changed/);
  });

  it('holds nothing of a change that was undone', async () => {
    const before = await prisma.auditLog.count({ where: { tenantId } });
    await expect(
      asTenant(tenantId, () =>
        app.get(PrismaService).$transaction(async (tx) => {
          await tx.department.create({ data: { tenantId, name: 'Ghost', code: 'GHOST' } });
          throw new Error('undo');
        }),
      ),
    ).rejects.toThrow('undo');
    expect(await prisma.auditLog.count({ where: { tenantId } })).toBe(before);
  });

  it('is for admins and auditors of the same company', async () => {
    const auditor = await invite(app, admin, { name: 'Ada Auditor', roles: ['AUDITOR'] });
    expect((await log('', auditor)).items.length).toBeGreaterThan(0);
    const finance = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'] });
    for (const s of [dev, lead, finance]) await s.agent.get('/audit').expect(403);
    const other = await registerCompany(app, 'Other Ltd');
    const theirs = await log('', other);
    expect(theirs.items.flatMap((a) => a.lines).filter((l) => l.entity === 'Tenant').map((l) => l.label)).toEqual(['Other Ltd']);
    expect((await log(`userId=${dev.id}`, other)).items).toEqual([]);
  });

  it('narrows by person, kind and company date, and pages without gaps or repeats', async () => {
    const all: Act[] = [];
    let next: string | null = null;
    do {
      const page: { items: Act[]; next: string | null } = await log(next ? `before=${next}` : '');
      all.push(...page.items);
      next = page.next;
    } while (next);
    const acts = new Set((await prisma.auditLog.findMany({ where: { tenantId } })).map((r) => `${r.at.toISOString()}_${r.tx}`));
    expect(all.map((a) => a.id)).toEqual([...new Set(all.map((a) => a.id))]);
    expect(new Set(all.map((a) => a.id))).toEqual(acts);
    expect(all.map((a) => a.at)).toEqual(all.map((a) => a.at).sort().reverse());

    const mine = (await log(`userId=${dev.id}&kind=claims`)).items;
    expect(mine.length).toBeGreaterThan(0);
    for (const a of mine) expect([a.person!.id, a.lines.some((l) => ['Expense', 'Receipt'].includes(l.entity))]).toEqual([dev.id, true]);

    // 14 March 2020 in India began at 18:30 UTC on the 13th.
    const at = (iso: string) => prisma.$executeRaw`INSERT INTO "AuditLog" ("tenantId", "at", "tx", "entity", "entityId", "action", "data") VALUES (${tenantId}::uuid, ${iso}::timestamptz AT TIME ZONE 'UTC', 1, 'Project', ${dev.id}::uuid, 'CREATED', ${{ name: iso }}::jsonb)`;
    for (const iso of ['2020-03-13T18:29:59Z', '2020-03-13T18:30:00Z', '2020-03-14T18:29:59Z', '2020-03-14T18:30:00Z']) await at(iso);
    expect((await log('from=2020-03-14&to=2020-03-14')).items.map((a) => a.lines[0].label)).toEqual(['2020-03-14T18:29:59Z', '2020-03-13T18:30:00Z']);
    for (const bad of ['from=2020-02-31', 'kind=secrets', 'before=yesterday', 'before=2026-02-31T00:00:00.000Z_1', 'userId=1']) await admin.agent.get(`/audit?${bad}`).expect(400);
  });

  it('covers every table, or says why not', async () => {
    const unlogged = {
      AuditLog: 'the log itself',
      AiUse: 'counts requests to Claude; nobody changes it',
      ExpenseApproval: 'every decision is in ExpenseEvent, and who is next in Expense',
      ApprovalLink: 'made and removed by the app; using one is logged as the approval',
      Notification: 'a copy of what happened elsewhere',
      _prisma_migrations: 'not the app',
    };
    const tables = await prisma.$queryRaw<{ name: string; logged: boolean }[]>`
      SELECT c.relname AS name, EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'audit') AS logged
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'`;
    expect(tables.filter((t) => !t.logged).map((t) => t.name).sort()).toEqual(Object.keys(unlogged).sort());
  });
});
