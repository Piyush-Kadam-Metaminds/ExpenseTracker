import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { ZipFile } from 'yazl';
import { toXlsx } from '../src/analytics/xlsx';
import { MailService } from '../src/notifications/mail.service';
import { createApp, invite, PASSWORD, PNG, registerCompany, Session, uniqueEmail } from './helpers';

interface Row { row: number; state: string; deactivated: boolean; problems: string[]; name: string; email: string; employeeCode: string | null; department: { name: string } | null; manager: { id: string | null; name: string } | null; roles: string[] }
interface Plan { rows: Row[]; newManagers: { name: string }[]; ignored: string[]; checked: string; message?: string }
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
      expect.objectContaining({ row: 4, state: 'ADD', problems: [], name: 'Head, Cloud', roles: ['EMPLOYEE', 'FINANCE', 'MANAGER'], manager: { id: lead.id, name: 'Lead', email: lead.email } }),
      expect.objectContaining({ row: 5, state: 'HERE', problems: [], name: 'Lead' }),
    ]);
    expect(plan.newManagers).toEqual([{ id: lead.id, name: 'Lead', email: lead.email }]);
    expect(await people()).toHaveLength(2);
    expect(mail.sent).toEqual([]);

    expect(await add(csv, plan.checked)).toEqual({ added: 2, notAdded: [], withoutManager: [] });
    const boss = await person(head);
    expect(boss).toMatchObject({ status: 'INVITED', roles: ['EMPLOYEE', 'FINANCE', 'MANAGER'], department: { name: 'Cloud Operations' }, manager: { id: lead.id } });
    expect(await person(dev)).toMatchObject({ name: 'Dev Rao', employeeCode: 'E2', designation: 'Engineer', grade: 'L2', roles: ['EMPLOYEE'], manager: { id: boss.id } });
    // Lead was here already, and stays as they were, apart from becoming a manager.
    expect(await person(lead.email)).toMatchObject({ name: 'Lead', department: null, manager: { id: admin.id }, roles: ['EMPLOYEE', 'MANAGER'] });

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
    ['#N/A,a@x.in,,#REF!,,,#N/A,', ['The name is an error from Excel: #N/A.', 'The designation is an error from Excel: #REF!.', 'The manager is an error from Excel: #N/A.']],
    ['A,a@x.in,,,,,,"Boss, Admin"', ['"Boss" is not a role. Use Employee, Manager, Finance, Admin or Auditor, with a comma between them.']],
  ])('adds nobody while a row has a problem: %s', async (line, expected) => {
    const file = `Name,Email,Employee code,Designation,Grade,Department,Manager,Roles\n${line}\nFine,fine@x.in,,,,,,`;
    const plan = await check(file);
    expect(plan.rows[0]).toMatchObject({ state: 'PROBLEM', problems: expected });
    expect((await add(file, plan.checked, 400)).message).toContain('Nobody was added');
    expect(await people()).toHaveLength(2);
  });

  it('gives people a phone number, a cost centre and projects', async () => {
    const make = async (path: string, body: object) => (await admin.agent.post(path).send(body).expect(201)).body as { id: string };
    const cc = await make('/cost-centers', { code: 'CC-100', name: 'Delivery' });
    const old = await make('/cost-centers', { code: 'CC-OLD', name: 'Old' });
    await admin.agent.patch(`/cost-centers/${old.id}`).send({ active: false }).expect(200);
    await make('/projects', { code: 'AA', name: 'Alpha' });
    await make('/projects', { code: 'BB', name: 'Beta' });
    const [dev, ops] = [uniqueEmail('dev'), uniqueEmail('ops')];
    const csv = [
      'Name,Email,Mobile No.,Cost Centre,Projects',
      `Dev,${dev},+91 98765–43210,delivery,"aa; Beta, AA"`,
      `Ops,${ops},,CC-100,`,
      'Bad,bad@x.in,12ab,CC-OLD,"AA, Gamma"',
      'Worse,worse@x.in,,Nowhere,',
    ].join('\n');
    const plan = await check(csv);
    expect(plan.ignored).toEqual([]);
    expect(plan.rows.map((r) => r.problems)).toEqual([
      [],
      [],
      ['"12ab" is not a valid phone number. Use digits, with + and the country code in front if you like.', 'The cost centre CC-OLD is no longer in use.', 'There is no project "Gamma". Add it on the Organization page, or correct it in the file. A name with a comma, semicolon, slash or bar in it cannot be told apart from two: use the code.'],
      ['There is no cost centre "Nowhere". Add it on the Organization page, or correct it in the file.'],
    ]);
    expect(plan.rows[0]).toMatchObject({ phone: '+91 98765-43210', costCenter: { id: cc.id, name: 'Delivery' }, projects: [{ name: 'Alpha' }, { name: 'Beta' }] });

    const good = csv.split('\n').slice(0, 3).join('\n');
    expect(await add(good, (await check(good)).checked)).toMatchObject({ added: 2 });
    const all = (await admin.agent.get('/users').expect(200)).body as (Person & { phone: string | null; costCenter: { code: string } | null; projects: { code: string }[] })[];
    expect(all.find((p) => p.email === dev)).toMatchObject({ phone: '+91 98765-43210', costCenter: { code: 'CC-100' }, projects: [{ code: 'AA' }, { code: 'BB' }] });
    expect(all.find((p) => p.email === ops)).toMatchObject({ phone: null, costCenter: { code: 'CC-100' }, projects: [] });

    // A project in use comes before an old one with that code; one not in use is refused.
    const gone = await make('/projects', { code: 'OLD', name: 'Old' });
    const oldBeta = await make('/projects', { code: 'BETA', name: 'Beta before' });
    for (const p of [gone, oldBeta]) await admin.agent.patch(`/projects/${p.id}`).send({ active: false }).expect(200);
    const alpha = all.find((p) => p.email === dev)!.projects.find((p) => p.code === 'AA') as unknown as { id: string };
    await admin.agent.patch(`/projects/${alpha.id}`).send({ active: false }).expect(200);
    const { rows } = await check(`Name,Email,Projects\nNew,new@x.in,"Alpha, OLD, BB"\nLong,long@x.in,"${'BB, '.repeat(130)}"`);
    expect(rows[0].problems).toEqual(['The project AA is no longer in use.', 'The project OLD is no longer in use.']);
    expect(rows[1].problems).toContain('The projects take more than 500 characters. Give the rest on the People page after adding them.');
    expect((await check('Name,Email,Projects\nNew,new@x.in,beta')).rows[0]).toMatchObject({ problems: [], projects: [{ name: 'Beta' }] });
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

  it('finds a manager who is here already by the code that only the file has', async () => {
    const file = `Name,Email,Code,Employee code,Manager\nAsha,${admin.email},,1,\nDev,dev@x.in,,2,1`;
    const plan = await check(file);
    expect(plan.rows[1]).toMatchObject({ state: 'ADD', problems: [], manager: { id: admin.id } });
    await add(file, plan.checked);
    expect(await person('dev@x.in')).toMatchObject({ manager: { id: admin.id } });
    expect(await person(admin.email)).toMatchObject({ employeeCode: null });

    // Here the code belongs to someone else than in the file.
    await admin.agent.patch(`/users/${lead.id}`).send({ employeeCode: '1' }).expect(200);
    const { rows } = await check(file.replaceAll('dev@', 'dev2@').replace('2,1', '3,1'));
    expect(rows[1].problems).toEqual(['More than one person has the employee code "1", given as the manager. Use the manager\'s email.']);
  });

  it('says who in the file is deactivated', async () => {
    await admin.agent.post(`/users/${lead.id}/deactivate`).expect(200);
    const { rows } = await check(`Name,Email\nLead,${lead.email}\nBoss,${admin.email}`);
    expect(rows.map((r) => [r.state, r.deactivated])).toEqual([['HERE', true], ['HERE', false]]);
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
      expect(await names('"Full\nname";Email\nA;a@x.in')).toEqual(['A']);
      expect((await check('sep=;\r\nName;Email\r\nA, B;a@x.in')).rows).toEqual([expect.objectContaining({ row: 2, name: 'A, B' })]);
      const wide = (n: number) => `Name,Email,${'x,'.repeat(n)}Manager\nA,a@x.in,${','.repeat(n)}${lead.email}`;
      expect((await check(wide(100))).rows[0]).toMatchObject({ manager: { id: lead.id } });
      expect((await check(wide(500), 400)).message).toBe('The file has more than 500 columns. Remove the ones that are not needed.');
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

    it('keeps the zeros that Excel only shows', async () => {
      const styles = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="00000"/><numFmt numFmtId="165" formatCode="&quot;E&quot;000"/></numFmts><cellStyleXfs><xf numFmtId="164"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>';
      const row = (r: number, name: string, style: number) => `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>${name}</t></is></c><c r="B${r}" s="${style}"><v>42</v></c><c r="C${r}" t="inlineStr"><is><t>${name}@x.in</t></is></c></row>`;
      const head = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="s"><v>1</v></c></row>';
      const file = await excel({ 'xl/styles.xml': styles, 'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${head}${row(2, 'a', 0)}${row(3, 'b', 1)}${row(4, 'c', 2)}</sheetData></worksheet>` });
      expect((await check(file)).rows.map((r) => r.employeeCode)).toEqual(['42', '00042', 'E042']);
    });

    it('is not held up by a small file whose cells all point to one long text', async () => {
      const cells = (r: number) => Array.from({ length: 26 }, (_, i) => `<c r="${String.fromCharCode(65 + i)}${r}" t="s"><v>3</v></c>`).join('');
      const head = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>';
      const file = await excel({
        'xl/sharedStrings.xml': `<sst><si><t>Name</t></si><si><t>Email</t></si><si><t>x</t></si><si><t>${'a b'.repeat(1024 * 1024)}</t></si></sst>`,
        'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${head}${Array.from({ length: 1000 }, (_, i) => `<row r="${i + 2}">${cells(i + 2)}</row>`).join('')}</sheetData></worksheet>`,
      });
      expect(file.length).toBeLessThan(200_000);
      const start = Date.now();
      expect((await check(file)).rows[0].problems).toContain('The name is too long.');
      expect(Date.now() - start).toBeLessThan(5000);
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
