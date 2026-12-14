import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { ZipFile } from 'yazl';
import { toXlsx } from '../src/analytics/xlsx';
import { MailService } from '../src/notifications/mail.service';
import { createApp, invite, PASSWORD, PNG, registerCompany, Session, uniqueEmail } from './helpers';

interface Row { row: number; state: string; problems: string[]; name: string; email: string; employeeCode: string | null; department: { name: string } | null; manager: { id: string | null; name: string } | null; roles: string[] }
interface Plan { rows: Row[]; ignored: string[]; checked: string; message?: string }
interface Result { added: number; notAdded: { row: number; name: string }[]; withoutManager: { row: number; name: string }[]; message?: string }
interface Person { id: string; name: string; email: string; status: string; roles: string[]; employeeCode: string | null; department: { name: string } | null; manager: { id: string; name: string } | null }

describe('Adding people from a file (EMP-01)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let mail: MailService;
  let admin: Session & { email: string };
  let lead: Session & { email: string };

  beforeEach(async () => {
    ({ app, prisma } = await createApp());
    mail = app.get(MailService);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    await admin.agent.post('/departments').send({ name: 'Cloud Operations', code: 'OPS' }).expect(201);
    mail.sent.length = 0;
  });
  afterEach(() => app.close());

  const check = async (file: string | Buffer, status = 200, s: Session = admin) =>
    (await s.agent.post('/users/import/check').attach('file', Buffer.from(file), 'people.csv').expect(status)).body as Plan;
  const add = async (file: string | Buffer, checked: string, status = 201, s: Session = admin) =>
    (await s.agent.post('/users/import').field('checked', checked).attach('file', Buffer.from(file), 'people.csv').expect(status)).body as Result;
  const people = async () => (await admin.agent.get('/users').expect(200)).body as Person[];
  const person = async (email: string) => (await people()).find((p) => p.email === email)!;

  it('shows what a file would do, adds everyone and invites them', async () => {
    const [head, dev] = [uniqueEmail('head'), uniqueEmail('dev')];
    const csv = [
      'Employee ID,Full Name,Work Email,Job title,Grade,Dept,Reporting Manager,Roles,Blood group',
      `E2,  Dev   Rao ,${dev.toUpperCase()},Engineer,L2,ops,E1,,O+`,
      ',,,,,,,,',
      `E1,"Head, Cloud",${head},Head,L5,Cloud operations,${lead.email},"Employee, Finance",A+`,
      `,Someone else,${lead.email},,,Nowhere,,,`,
    ].join('\r\n');
    const plan = await check(csv);
    expect(plan.ignored).toEqual(['Blood group']);
    expect(plan.rows).toEqual([
      expect.objectContaining({ row: 2, state: 'ADD', problems: [], name: 'Dev Rao', email: dev, employeeCode: 'E2', roles: ['EMPLOYEE'], manager: { id: null, name: 'Head, Cloud', email: head } }),
      expect.objectContaining({ row: 4, state: 'ADD', problems: [], name: 'Head, Cloud', roles: ['EMPLOYEE', 'FINANCE'], manager: { id: lead.id, name: 'Lead', email: lead.email } }),
      expect.objectContaining({ row: 5, state: 'HERE', problems: [], name: 'Lead' }),
    ]);
    expect(await people()).toHaveLength(2);
    expect(mail.sent).toEqual([]);

    expect(await add(csv, plan.checked)).toEqual({ added: 2, notAdded: [], withoutManager: [] });
    const boss = await person(head);
    expect(boss).toMatchObject({ status: 'INVITED', roles: ['EMPLOYEE', 'FINANCE', 'MANAGER'], department: { name: 'Cloud Operations' }, manager: { id: lead.id } });
    expect(await person(dev)).toMatchObject({ name: 'Dev Rao', employeeCode: 'E2', designation: 'Engineer', grade: 'L2', roles: ['EMPLOYEE'], manager: { id: boss.id } });
    // Lead was here already, and stays as they were.
    expect(await person(lead.email)).toMatchObject({ name: 'Lead', department: null, manager: { id: admin.id } });

    expect(mail.sent.map((m) => m.to).sort()).toEqual([dev, head].sort());
    const token = /token=([\w-]+)/.exec(mail.sent.find((m) => m.to === dev)!.text)![1];
    await request(app.getHttpServer()).post('/auth/accept-invite').send({ token, password: PASSWORD }).expect(200);

    // The same file again adds nobody.
    const again = await check(csv);
    expect(again.rows.map((r) => r.state)).toEqual(['HERE', 'HERE', 'HERE']);
    expect((await add(csv, again.checked, 400)).message).toBe('Everyone in the file is already here.');

    const log = await prisma.auditLog.findMany({ where: { entity: 'User', entityId: boss.id } });
    expect(log.length).toBeGreaterThan(0);
    expect(log.every((l) => l.actorId === admin.id)).toBe(true);
    const { inviteTokenHash } = await prisma.user.findUniqueOrThrow({ where: { id: boss.id } });
    expect(inviteTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(log.some((l) => JSON.stringify([l.was, l.data]).includes(inviteTokenHash!))).toBe(false);
  });

  it.each([
    [',a@x.in,,,,,,', ['The name is missing.']],
    ['A,,,,,,,', ['The email is missing.']],
    ['A,a at x.in,,,,,,', ['"a at x.in" is not a valid email.']],
    [`${'n'.repeat(121)},a@x.in,,,,,,`, ['The name is too long.']],
    [`A,a@x.in,${'c'.repeat(41)},,,,,`, ['The employee code is too long.']],
    ['A,a@x.in,,,,Sales,,', ['There is no department "Sales". Add it on the Organization page, or correct it in the file.']],
    ['A,a@x.in,,,,,b@x.in,', ['Nobody here or in the file has the email "b@x.in", given as the manager. Use the manager\'s email or employee code.']],
    ['A,a@x.in,,,,,Lead,', ['Nobody here or in the file has the employee code "Lead", given as the manager. Use the manager\'s email or employee code.']],
    ['A,a@x.in,,,,,A@x.in,', ['A person cannot be their own manager.']],
    ['A,a@x.in,7,,,,7,', ['A person cannot be their own manager.']],
    ['A,a@x.in,,,,,,"Boss, Admin"', ['"Boss" is not a role. Use Employee, Manager, Finance, Admin or Auditor, with a comma between them.']],
  ])('adds nobody while a row has a problem: %s', async (line, expected) => {
    const file = `Name,Email,Employee code,Designation,Grade,Department,Manager,Roles\n${line}\nFine,fine@x.in,,,,,,`;
    const plan = await check(file);
    expect(plan.rows[0]).toMatchObject({ state: 'PROBLEM', problems: expected });
    expect((await add(file, plan.checked, 400)).message).toContain('Nobody was added');
    expect(await people()).toHaveLength(2);
  });

  it('finds people who are in the file twice, codes that are taken, and managers who left', async () => {
    const gone = await invite(app, admin, { name: 'Gone', managerId: admin.id });
    await admin.agent.post(`/users/${gone.id}/deactivate`).expect(200);
    await admin.agent.patch(`/users/${lead.id}`).send({ employeeCode: 'L1' }).expect(200);
    const { rows } = await check(`Name,Email,Code,Employee code,Manager\nA,a@x.in,,L1,\nB,b@x.in,,9,${gone.email}\nC,B@x.in,,9,`);
    expect(rows.map((r) => r.problems)).toEqual([
      ['Lead already has the employee code L1.'],
      ['The manager, Gone, is deactivated.', 'The same email is on row 4.', 'The same employee code is on row 4.'],
      ['The same email is on row 3.', 'The same employee code is on row 3.'],
    ]);
  });

  it('adds nobody when something changed since the check', async () => {
    const file = `Name,Email,Manager\nA,a@x.in,${lead.email}`;
    const { checked } = await check(file);
    expect((await add(file.replace('A,', 'Z,'), checked, 409)).message).toContain('changed since you checked it');
    await admin.agent.post(`/users/${lead.id}/deactivate`).expect(200);
    await add(file, checked, 409);
    expect(await people()).toHaveLength(2);
    await add(file, 'short', 400);
  });

  it('leaves out an address that belongs to another company, and says who has no manager because of it', async () => {
    const other = await registerCompany(app, 'Other');
    mail.sent.length = 0;
    const file = `Name,Email,Manager\nTaken,${other.email},\nTeam,team@x.in,${other.email}\nFree,free@x.in,team@x.in`;
    const plan = await check(file);
    // The check cannot know, and does not say who has an account elsewhere.
    expect(plan.rows.map((r) => r.state)).toEqual(['ADD', 'ADD', 'ADD']);
    expect(await add(file, plan.checked)).toEqual({
      added: 2,
      notAdded: [{ row: 2, name: 'Taken', email: other.email }],
      withoutManager: [{ row: 3, name: 'Team', email: 'team@x.in' }],
    });
    expect(await person('team@x.in')).toMatchObject({ manager: null, roles: ['EMPLOYEE', 'MANAGER'] });
    expect(await person('free@x.in')).toMatchObject({ manager: { name: 'Team' } });
    expect(mail.sent.map((m) => m.to).sort()).toEqual(['free@x.in', 'team@x.in']);
    expect(((await other.agent.get('/users').expect(200)).body as Person[]).map((p) => p.name)).toEqual(['Asha Admin']);
  });

  it('is for admins only', async () => {
    await check('Name,Email\nA,a@x.in', 403, lead);
    await add('Name,Email\nA,a@x.in', 'a'.repeat(64), 403, lead);
  });

  it('adds one set of people when the same file is sent twice at once', async () => {
    const file = `Name,Email\n${Array.from({ length: 20 }, (_, i) => `P${i},p${i}@x.in`).join('\n')}`;
    const { checked } = await check(file);
    const send = () => admin.agent.post('/users/import').field('checked', checked).attach('file', Buffer.from(file), 'p.csv');
    const answers = await Promise.all([send(), send()]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    expect(await people()).toHaveLength(22);
    expect(mail.sent).toHaveLength(20);
  });

  it('takes a full list of 1,000 people and refuses more', async () => {
    const list = (n: number) => `Name,Email,Employee code,Manager\n${Array.from({ length: n }, (_, i) => `Person ${i},p${i}@x.in,E${i},${i ? `E${Math.floor((i - 1) / 8)}` : ''}`).join('\n')}`;
    expect((await check(list(1001), 400)).message).toBe('The file has more than 1,000 rows below the headings. Split it into several files.');
    const { checked } = await check(list(1000));
    expect(await add(list(1000), checked)).toMatchObject({ added: 1000 });
    expect(await person('p999@x.in')).toMatchObject({ manager: { name: 'Person 124' } });
  }, 60_000);

  describe('kinds of files', () => {
    const names = async (file: string | Buffer) => (await check(file)).rows.map((r) => r.name);

    it('reads the CSV files that Excel and others write', async () => {
      expect(await names('﻿Name;Email\r\nJosé;a@x.in\r\n')).toEqual(['José']);
      expect(await names('Name,Email\rA,a@x.in\rB,b@x.in')).toEqual(['A', 'B']);
      expect(await names('Email,Name\na@x.in,"Says ""hi"",\nthere"\nb@x.in,B')).toEqual(['Says "hi", there', 'B']);
      expect(await names(Buffer.from('Name,Email\nJosé,a@x.in', 'latin1'))).toEqual(['José']);
      expect(await names(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Name\tEmail\nआशा\ta@x.in', 'utf16le')]))).toEqual(['आशा']);
      expect(await names('Name,Email\nA‮B​ C,a@x.in')).toEqual(['AB C']);
    });

    it('reads Excel files', async () => {
      const own = await toXlsx(
        [{ title: 'People', columns: ['Name', 'Email', 'Employee code'].map((heading) => ({ heading, kind: 'text' as const, width: 10 })), rows: [['A & <B>', 'a@x.in', '007']] }],
        [],
        'INR',
      );
      expect((await check(own)).rows).toEqual([expect.objectContaining({ row: 2, name: 'A & <B>', employeeCode: '007', state: 'ADD' })]);
    });

    // As Excel writes them: shared texts, numbers, cells and rows left out, a hidden sheet first.
    const excel = async (parts: Record<string, string> = {}) => {
      const files: Record<string, string> = {
        'xl/workbook.xml': '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="Old" sheetId="1" state="hidden" r:id="rId1"/><x:sheet name="New" sheetId="2" r:id="rId2"/></x:sheets></x:workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><t>Email</t></si><si><t>Employee code</t></si><si><r><t>Ra</t></r><r><t xml:space="preserve">vi  K_x000D_</t></r><rPh><t>no</t></rPh></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
        'xl/worksheets/sheet2.xml':
          '<x:worksheet xmlns:x="m"><x:sheetData><x:row r="2"><x:c r="A2" t="s"><x:v>0</x:v></x:c><x:c r="C2" t="s"><x:v>2</x:v></x:c><x:c r="D2" t="s"><x:v>1</x:v></x:c></x:row><x:row r="3"/><x:row r="5"><x:c r="A5" t="s"><x:v>3</x:v></x:c><x:c r="C5"><x:v>1.2345678E+7</x:v></x:c><x:c r="D5" t="str"><x:f>LOWER("R@X.IN")</x:f><x:v>r@x.in</x:v></x:c></x:row></x:sheetData></x:worksheet>',
        ...parts,
      };
      const zip = new ZipFile();
      for (const [path, xml] of Object.entries(files)) zip.addBuffer(Buffer.from(xml), path);
      zip.end();
      const out: Buffer[] = [];
      for await (const part of zip.outputStream) out.push(part as Buffer);
      return Buffer.concat(out);
    };

    it('reads what Excel itself writes', async () => {
      expect((await check(await excel())).rows).toEqual([expect.objectContaining({ row: 5, name: 'Ravi K', email: 'r@x.in', employeeCode: '12345678', state: 'ADD' })]);
    });

    it('explains files it cannot read', async () => {
      const refused = async (file: string | Buffer) => (await check(file, 400)).message;
      expect(await refused('')).toBe('The file is empty.');
      expect(await refused('\n \n')).toBe('The file is empty.');
      expect(await refused('Name,Email\n')).toBe('There is nobody in the file below the headings.');
      expect(await refused('Asha,asha@x.in')).toContain('The first row must hold the headings');
      expect(await refused('Name,Email,Work email\nA,a@x.in,b@x.in')).toBe('The columns "Email" and "Work email" mean the same here. Keep one of them.');
      expect(await refused('Name,Email\n"A,a@x.in\nB,b@x.in')).toBe('The quote that opens on line 2 is never closed.');
      expect(await refused(PNG)).toBe('This is not a CSV or Excel file.');
      expect(await refused(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))).toContain('Save it as an .xlsx file without a password');
      expect(await refused((await excel()).subarray(0, 400))).toContain('The Excel file is damaged');
      expect(await refused(await excel({ 'xl/sharedStrings.xml': '<sst><si>' }))).toContain('The Excel file is damaged');
      expect(await refused(await excel({ 'xl/sharedStrings.xml': `<sst>${' '.repeat(21 * 1024 * 1024)}</sst>` }))).toContain('The Excel file is too large');
      await admin.agent.post('/users/import/check').expect(400);
      await check('x'.repeat(2 * 1024 * 1024 + 1), 413);
    });
  });
});
