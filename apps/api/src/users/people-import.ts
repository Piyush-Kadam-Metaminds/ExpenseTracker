import { Role, UserStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { createHash } from 'node:crypto';
import { FileRow, MAX_CELL, UnreadableFile } from './table-file';
import { cleanPhone, CreateUserDto, MAX_PROJECTS, PHONE } from './users.dto';

/** People in one file. Each gets an email, and all are saved together. */
export const MAX_IMPORT = 1000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/** The headings each column goes by, in small letters without spaces and signs. The first is ours. */
const COLUMNS = {
  name: ['name', 'fullname', 'employeename'],
  email: ['email', 'workemail', 'emailaddress', 'workemailaddress', 'emailid', 'mail'],
  employeeCode: ['employeecode', 'employeeid', 'employeeno', 'employeenumber', 'empcode', 'empid', 'staffid'],
  designation: ['designation', 'jobtitle', 'title', 'position'],
  grade: ['grade', 'level', 'band'],
  department: ['department', 'dept', 'departmentcode', 'departmentname'],
  manager: ['manager', 'reportingmanager', 'manageremail', 'reportingmanageremail', 'managercode', 'reportsto'],
  roles: ['roles', 'role'],
  phone: ['phone', 'phonenumber', 'phoneno', 'mobile', 'mobilenumber', 'mobileno', 'contactnumber', 'contactno'],
  costCenter: ['costcentre', 'costcenter', 'costcentrecode', 'costcentercode', 'costcentrename', 'costcentername'],
  projects: ['projects', 'project', 'projectcodes', 'projectcode', 'projectnames'],
} as const;
type Column = keyof typeof COLUMNS;

export interface KnownPerson {
  id: string;
  name: string;
  email: string;
  employeeCode: string | null;
  status: UserStatus;
  roles: Role[];
}
export interface KnownDepartment {
  id: string;
  name: string;
  code: string;
}
/** A cost centre or a project. */
export interface KnownThing extends KnownDepartment {
  active: boolean;
}
export interface KnownLists {
  departments: KnownDepartment[];
  costCenters: KnownThing[];
  projects: KnownThing[];
}

export interface ImportRow {
  row: number;
  /** HERE: someone with this email is in the company already, and stays as they are. */
  state: 'ADD' | 'HERE' | 'PROBLEM';
  /** Here already, but deactivated. The file does not bring them back. */
  deactivated: boolean;
  problems: string[];
  name: string;
  email: string;
  employeeCode: string | null;
  designation: string | null;
  grade: string | null;
  department: { id: string; name: string } | null;
  phone: string | null;
  /** In place of the department's. */
  costCenter: { id: string; name: string } | null;
  projects: { id: string; name: string }[];
  /** id is null for someone who is added by the same file. */
  manager: { id: string | null; name: string; email: string } | null;
  /** With Manager for whoever the file names as one. */
  roles: Role[];
}

export interface ImportPlan {
  rows: ImportRow[];
  /** People who are here already and become managers, because the file names them as one. */
  newManagers: { id: string; name: string; email: string }[];
  /** Headings that mean nothing to us. */
  ignored: string[];
  /** Changes when anything about the people to add does, so nothing is added that was not shown. */
  checked: string;
}

/** Works out what a file would do, without doing it. */
export function planImport([headings, ...lines]: FileRow[], people: KnownPerson[], { departments, costCenters, projects: allProjects }: KnownLists): ImportPlan {
  const { columns, ignored } = readHeadings(headings.cells);
  if (lines.length === 0) throw new UnreadableFile('There is nobody in the file below the headings.');
  const entries = lines.map(({ row, cells }) => {
    const text: Partial<Record<Column, string>> = {};
    const failed: [Column, string][] = [];
    for (const [column, at] of columns) {
      const cell = cells[at] ?? '';
      if (EXCEL_ERROR.test(cell)) failed.push([column, cell]);
      else text[column] = cell;
    }
    return { row, text, failed, email: (text.email ?? '').toLowerCase() };
  });

  const byEmail = new Map(people.map((p) => [p.email, p]));
  const byCode = new Map(people.flatMap((p) => (p.employeeCode ? [[p.employeeCode, p] as const] : [])));
  const newcomers = entries.filter((e) => !byEmail.has(e.email));
  const inFile = { email: group(newcomers, (e) => e.email), code: group(newcomers, (e) => e.text.employeeCode ?? '') };
  const anyoneByCode = group(entries, (e) => e.text.employeeCode ?? '');

  const findManager = (text: string, email: string): { manager: ImportRow['manager']; problem?: string } => {
    let key = text.toLowerCase();
    if (!text.includes('@')) {
      // The file may be the only place with the code of someone who is here already.
      const emails = new Set((anyoneByCode.get(text) ?? []).map((e) => e.email));
      const owner = byCode.get(text);
      if (owner) emails.add(owner.email);
      if (emails.size > 1) return { manager: null, problem: `More than one person has the employee code "${text}", given as the manager. Use the manager's email.` };
      key = [...emails][0] ?? '';
    }
    const known = byEmail.get(key);
    if (known?.status === UserStatus.DEACTIVATED) return { manager: null, problem: `The manager, ${known.name}, is deactivated.` };
    if (known) return { manager: { id: known.id, name: known.name, email: known.email } };
    const added = key ? inFile.email.get(key)?.[0] : undefined;
    if (added && added.email === email) return { manager: null, problem: 'A person cannot be their own manager.' };
    if (added) return { manager: { id: null, name: added.text.name ?? '', email: added.email } };
    return {
      manager: null,
      problem: `Nobody here or in the file has the ${text.includes('@') ? 'email' : 'employee code'} "${text}", given as the manager. Use the manager's email or employee code.`,
    };
  };

  const rows = entries.map(({ row, text, failed, email }): ImportRow => {
    const problems: string[] = [];
    const here = byEmail.get(email);
    const department = text.department ? findIn('department', text.department, departments) : null;
    const costCenter = text.costCenter ? findIn('cost centre', text.costCenter, costCenters) : null;
    const projects = splitList(text.projects ?? '').map((p) => findIn('project', p, allProjects));
    const phone = cleanPhone(text.phone ?? '') as string | null;
    const { manager, problem: managerProblem } = text.manager ? findManager(text.manager, email) : { manager: null };
    const roles = readRoles(text.roles ?? '');
    const person: ImportRow = {
      row,
      state: 'HERE',
      deactivated: here?.status === UserStatus.DEACTIVATED,
      problems,
      name: text.name ?? '',
      email,
      employeeCode: text.employeeCode || null,
      designation: text.designation || null,
      grade: text.grade || null,
      department: typeof department === 'string' ? null : department,
      phone,
      costCenter: typeof costCenter === 'string' ? null : costCenter,
      projects: [...new Map(projects.flatMap((p) => (typeof p === 'string' ? [] : [[p.id, p] as const]))).values()],
      manager,
      roles: roles.known,
    };
    if (here) return { ...person, name: here.name };

    problems.push(...failed.map(([column, error]) => `The ${LABEL[column]} is an error from Excel: ${error}.`));
    problems.push(...checkFields(person, failed.map(([column]) => column)));
    if (typeof department === 'string') problems.push(department);
    if (phone && !PHONE.test(phone)) problems.push(`"${phone}" is not a valid phone number. Use digits, with + and the country code in front if you like.`);
    if (typeof costCenter === 'string') problems.push(costCenter);
    problems.push(...projects.filter((p) => typeof p === 'string'));
    if (person.projects.length > MAX_PROJECTS) problems.push(`That is more than ${MAX_PROJECTS} projects.`);
    // Longer cells are cut, which would leave projects out or name another one.
    if ((text.projects ?? '').length > MAX_CELL) problems.push(`The projects take more than ${MAX_CELL} characters. Give the rest on the People page after adding them.`);
    if (managerProblem) problems.push(managerProblem);
    if (roles.unknown.length > 0) {
      problems.push(`${roles.unknown.map((r) => `"${r}"`).join(', ')} is not a role. Use Employee, Manager, Finance, Admin or Auditor, with a comma between them.`);
    }
    const others = (same: typeof entries | undefined) => (same ?? []).filter((e) => e.row !== row).map((e) => e.row);
    const sameEmail = email ? others(inFile.email.get(email)) : [];
    if (sameEmail.length > 0) problems.push(`The same email is on row ${someOf(sameEmail)}.`);
    if (person.employeeCode) {
      const owner = byCode.get(person.employeeCode);
      if (owner) problems.push(`${owner.name} already has the employee code ${person.employeeCode}.`);
      const sameCode = others(inFile.code.get(person.employeeCode));
      if (sameCode.length > 0) problems.push(`The same employee code is on row ${someOf(sameCode)}.`);
    }
    return { ...person, state: problems.length > 0 ? 'PROBLEM' : 'ADD' };
  });
  const newRows = rows.filter((r) => r.state !== 'HERE');
  const managers = new Set(newRows.flatMap((r) => r.manager?.email ?? []));
  for (const r of newRows) if (managers.has(r.email) && !r.roles.includes(Role.MANAGER)) r.roles.push(Role.MANAGER);
  const newManagers = people.filter((p) => managers.has(p.email) && !p.roles.includes(Role.MANAGER)).map(({ id, name, email }) => ({ id, name, email }));
  const shown = [newRows.map((r) => ({ ...r, row: 0 })), newManagers.map((p) => p.id).sort()];
  return { rows, newManagers, ignored, checked: createHash('sha256').update(JSON.stringify(shown)).digest('hex') };
}

const someOf = (rows: number[]) => rows.slice(0, 3).join(', ') + (rows.length > 3 ? ` and ${rows.length - 3} more` : '');

function readHeadings(cells: string[]): { columns: Map<Column, number>; ignored: string[] } {
  const columns = new Map<Column, number>();
  const ignored: string[] = [];
  cells.forEach((heading, at) => {
    const plain = heading.toLowerCase().replace(/[^a-z]/g, '');
    const column = (Object.keys(COLUMNS) as Column[]).find((c) => (COLUMNS[c] as readonly string[]).includes(plain));
    if (!column) {
      if (heading) ignored.push(heading);
      return;
    }
    const other = columns.get(column);
    if (other !== undefined) throw new UnreadableFile(`The columns "${cells[other]}" and "${heading}" mean the same here. Keep one of them.`);
    columns.set(column, at);
  });
  if (!columns.has('name') || !columns.has('email')) {
    throw new UnreadableFile('The first row must hold the headings, with at least Name and Email. Download the empty list to see all of them.');
  }
  return { columns, ignored };
}

/** The department, cost centre or project with that code or name, or what is wrong with the text. */
function findIn(kind: string, text: string, things: (KnownDepartment & { active?: boolean })[]): { id: string; name: string } | string {
  const same = (a: string) => a.trim().toLowerCase() === text.toLowerCase();
  const inUse = (list: typeof things) => list.filter((d) => d.active !== false);
  const [byCode, byName] = [things.filter((d) => same(d.code)), things.filter((d) => same(d.name))];
  // One in use comes before one that is not, so an old code does not hide a name in use.
  const found = [inUse(byCode), inUse(byName), byCode, byName].find((list) => list.length > 0) ?? [];
  if (found.length > 1) return `More than one ${kind} is called "${text}". Use its exact code.`;
  if (found.length === 0) {
    const hint = kind === 'project' ? ' A name with a comma, semicolon, slash or bar in it cannot be told apart from two: use the code.' : '';
    return `There is no ${kind} "${text}". Add it on the Organization page, or correct it in the file.${hint}`;
  }
  if (found[0].active === false) return `The ${kind} ${found[0].code} is no longer in use.`;
  return { id: found[0].id, name: found[0].name };
}

/** Several in one cell, with a comma, semicolon, slash or bar between them. */
function splitList(text: string): string[] {
  return text.split(/[,;/|]/).map((w) => w.trim()).filter(Boolean);
}

function readRoles(text: string): { known: Role[]; unknown: string[] } {
  const words = splitList(text);
  const roleOf = (word: string) => Object.values(Role).find((r) => r === word.toUpperCase());
  const known = [...new Set(words.flatMap((w) => roleOf(w) ?? []))];
  return { known: words.length > 0 ? known : [Role.EMPLOYEE], unknown: words.filter((w) => !roleOf(w)) };
}

const LABEL: Record<Column, string> = {
  name: 'name',
  email: 'email',
  employeeCode: 'employee code',
  designation: 'designation',
  grade: 'grade',
  department: 'department',
  manager: 'manager',
  roles: 'role',
  phone: 'phone number',
  costCenter: 'cost centre',
  projects: 'project list',
};

/** What a cell holds when its formula failed. */
const EXCEL_ERROR = /^#(?:N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NULL!|NUM!|SPILL!|CALC!|FIELD!|GETTING_DATA)$/;

/** The same limits as for inviting one person. */
function checkFields(row: ImportRow, except: string[]): string[] {
  const dto = plainToInstance(CreateUserDto, { name: row.name, email: row.email, employeeCode: row.employeeCode, designation: row.designation, grade: row.grade });
  const wrong = validateSync(dto).filter(({ property }) => !except.includes(property));
  return wrong.map(({ property, constraints = {} }) => {
    const label = LABEL[property as Column];
    if (!dto[property as keyof CreateUserDto]) return `The ${label} is missing.`;
    return constraints.maxLength ? `The ${label} is too long.` : `"${String(dto[property as keyof CreateUserDto])}" is not a valid ${label}.`;
  });
}

function group<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}
