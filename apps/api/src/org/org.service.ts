import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BudgetPeriod, Prisma, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString } from '../common/dates';
import { serializable } from '../common/serializable';
import { assertStillAdmin } from '../common/still-admin';
import { assertCostCenter } from './cost-center';
import { PrismaService } from '../prisma/prisma.service';
import { CategoryField, fieldsOf } from './category-fields';
import { CategoryFieldDto, CreateCategoryDto, CreateCostCenterDto, CreateDepartmentDto, CreateProjectDto, MAX_FIELDS, TOO_MANY_FIELDS, UpdateCategoryDto, UpdateCompanyDto, UpdateCostCenterDto, UpdateDepartmentDto, UpdateProjectDto } from './org.dto';

const COMPANY_SELECT = {
  id: true, name: true, legalName: true, pan: true, address: true, baseCurrency: true, fiscalYearStartMonth: true, timezone: true, setupDoneAt: true,
  approvalSlaHours: true, emailApprovals: true, gstin: true, receiptDeclarationUpTo: true, googleDomain: true, entraTenantId: true,
} satisfies Prisma.TenantSelect;
const CATEGORY_SELECT = {
  id: true,
  code: true,
  name: true,
  receiptRequiredAbove: true,
  gstCredit: true,
  glCode: true,
  billable: true,
  active: true,
  updatedAt: true,
  fields: true,
  subcategories: { select: { id: true, name: true, glCode: true, active: true }, orderBy: { name: 'asc' } },
} satisfies Prisma.ExpenseCategorySelect;

@Injectable()
export class OrgService {
  constructor(private readonly prisma: PrismaService) {}

  company(tenantId: string) {
    return this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: COMPANY_SELECT });
  }

  updateCompany(actor: AuthUser, { setupDone, ...dto }: UpdateCompanyDto) {
    const { tenantId } = actor;
    return serializable(this.prisma, async (tx) => {
      await assertStillAdmin(tx, actor);
      const before = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: COMPANY_SELECT });
      const gstin = dto.gstin === undefined ? before.gstin : dto.gstin;
      const pan = dto.pan === undefined ? before.pan : dto.pan;
      // Characters 3 to 12 of a GSTIN are the PAN it was given for.
      if ((dto.gstin || dto.pan) && gstin && pan && gstin.slice(2, 12) !== pan) {
        throw new BadRequestException(`The GSTIN ${gstin} belongs to the PAN ${gstin.slice(2, 12)}, not to ${pan}. Check both`);
      }
      // Budgets keep the dates they were made with, so new ones would overlap them.
      if (dto.fiscalYearStartMonth !== undefined && dto.fiscalYearStartMonth !== before.fiscalYearStartMonth
        && (await tx.budget.count({ where: { tenantId, period: { in: [BudgetPeriod.QUARTER, BudgetPeriod.YEAR] } } })) > 0) {
        throw new ConflictException('There are budgets for a quarter or a year already, so the first month of the fiscal year stays. Delete those budgets first');
      }
      // Off means off for good: turning it on again must not bring back links already sent.
      if (dto.emailApprovals === false) await tx.approvalLink.deleteMany({ where: { tenantId } });
      return tx.tenant.update({
        where: { id: tenantId },
        data: { ...dto, ...(setupDone && !before.setupDoneAt && { setupDoneAt: new Date() }) },
        select: COMPANY_SELECT,
      });
    });
  }

  listDepartments(tenantId: string) {
    return this.prisma.department.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: { head: { select: { id: true, name: true } }, costCenter: { select: { id: true, code: true, name: true } } },
    });
  }

  createDepartment(tenantId: string, dto: CreateDepartmentDto) {
    return this.unique(() => this.prisma.department.create({ data: { ...dto, tenantId } }));
  }

  async updateDepartment(tenantId: string, id: string, dto: UpdateDepartmentDto) {
    const department = await this.exists(this.prisma.department.findFirst({ where: { id, tenantId } }), 'Department');
    if (dto.headId) await this.assertActivePerson(tenantId, dto.headId);
    if (dto.costCenterId) await assertCostCenter(this.prisma, tenantId, dto.costCenterId, department.costCenterId);
    return this.unique(() => this.prisma.department.update({ where: { id }, data: dto }));
  }

  listCostCenters(tenantId: string) {
    return this.prisma.costCenter.findMany({ where: { tenantId }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, active: true } });
  }

  createCostCenter(tenantId: string, dto: CreateCostCenterDto) {
    return this.unique(() => this.prisma.costCenter.create({ data: { ...dto, tenantId } }));
  }

  async updateCostCenter(tenantId: string, id: string, dto: UpdateCostCenterDto) {
    await this.exists(this.prisma.costCenter.findFirst({ where: { id, tenantId } }), 'Cost centre');
    return this.prisma.costCenter.update({ where: { id }, data: dto });
  }

  /** `mine` marks the projects the reader works on. */
  async listProjects({ tenantId, id }: AuthUser, includeInactive: boolean) {
    const projects = await this.prisma.project.findMany({
      where: { tenantId, ...(includeInactive ? {} : { active: true }) },
      orderBy: { code: 'asc' },
      include: { manager: { select: { id: true, name: true } }, members: { where: { userId: id }, select: { id: true } } },
    });
    return projects.map(({ members, ...p }) => ({ ...p, ...daysOf(p), mine: members.length > 0 }));
  }

  async createProject(tenantId: string, { startsOn, endsOn, ...dto }: CreateProjectDto) {
    assertOrder(startsOn, endsOn);
    const project = await this.unique(() => this.prisma.project.create({ data: { ...dto, startsOn: dayOf(startsOn), endsOn: dayOf(endsOn), tenantId } }));
    return { ...project, ...daysOf(project) };
  }

  updateProject(actor: AuthUser, id: string, { startsOn, endsOn, ...dto }: UpdateProjectDto) {
    const { tenantId } = actor;
    return this.unique(() =>
      serializable(this.prisma, async (tx) => {
        await assertStillAdmin(tx, actor);
        const before = daysOf(await this.exists(tx.project.findFirst({ where: { id, tenantId } }), 'Project'));
        if (dto.managerId) await this.assertActivePerson(tenantId, dto.managerId, tx);
        // One of the two can come alone.
        assertOrder(startsOn === undefined ? before.startsOn : startsOn, endsOn === undefined ? before.endsOn : endsOn);
        const project = await tx.project.update({ where: { id }, data: { ...dto, startsOn: dayOf(startsOn), endsOn: dayOf(endsOn) } });
        return { ...project, ...daysOf(project) };
      }),
    );
  }

  listCategories(tenantId: string, includeInactive: boolean) {
    return this.prisma.expenseCategory.findMany({
      where: { tenantId, ...(includeInactive ? {} : { active: true }) },
      orderBy: { name: 'asc' },
      select: CATEGORY_SELECT,
    });
  }

  createCategory(tenantId: string, dto: CreateCategoryDto) {
    return this.unique(() => this.prisma.expenseCategory.create({ data: { ...dto, tenantId }, select: CATEGORY_SELECT }));
  }

  updateCategory(actor: AuthUser, id: string, { fields, subcategories, updatedAt, ...dto }: UpdateCategoryDto) {
    const { tenantId } = actor;
    const taken = 'This category already has a sub-category with that name';
    return this.unique(
      () =>
        serializable(this.prisma, async (tx) => {
          await assertStillAdmin(tx, actor);
          const category = await this.exists(tx.expenseCategory.findFirst({ where: { id, tenantId }, include: { subcategories: true } }), 'Category');
          if (updatedAt && category.updatedAt.getTime() !== new Date(updatedAt).getTime()) {
            throw new ConflictException('Someone else has changed this category since you opened it. Open it again to see how it stands');
          }
          if (dto.active === false && (await tx.expenseCategory.count({ where: { tenantId, active: true, id: { not: id } } })) === 0) {
            throw new BadRequestException('Keep at least one category in use');
          }
          // Always written, so that updatedAt moves when only the sub-categories change.
          await tx.expenseCategory.update({
            where: { id },
            data: { ...dto, updatedAt: new Date(), ...(fields && { fields: mergeFields(fieldsOf(category), fields) as unknown as Prisma.InputJsonValue }) },
          });
          if (fields) await this.assertChoicesFree(tx, tenantId, id, fieldsOf(category), fields);
          const known = new Map(category.subcategories.map((s) => [s.id, s]));
          const sent = new Set(subcategories?.map((s) => s.id));
          const others = new Set(category.subcategories.filter((s) => !sent.has(s.id)).map((s) => s.name.toLowerCase()));
          for (const { id: subId, ...data } of subcategories ?? []) {
            if (others.has(data.name.toLowerCase())) throw new ConflictException(taken);
            if (!subId) await tx.expenseSubcategory.create({ data: { ...data, tenantId, categoryId: id } });
            else if (known.has(subId)) await tx.expenseSubcategory.update({ where: { id: subId }, data });
            else throw new BadRequestException('Sub-category not found');
          }
          return tx.expenseCategory.findUniqueOrThrow({ where: { id }, select: CATEGORY_SELECT });
        }),
      taken,
    );
  }

  /** A rule compares the words of a choice. Were one renamed, the rule would stop applying, or refuse everyone, without a sign. */
  private async assertChoicesFree(tx: Prisma.TransactionClient, tenantId: string, categoryId: string, current: CategoryField[], sent: CategoryFieldDto[]) {
    const gone = current.flatMap((f) => {
      const now = sent.find((s) => s.key === f.key);
      return now ? (f.options ?? []).filter((o) => !now.options?.includes(o)).map((option) => ({ key: f.key, label: f.label, option })) : [];
    });
    if (gone.length === 0) return;
    const rules = await tx.policyRule.findMany({ where: { tenantId, categoryId, active: true }, select: { fieldKey: true, answers: true, whenKey: true, whenAnswers: true } });
    const used = gone.find((g) => rules.some((r) => (r.fieldKey === g.key && r.answers.includes(g.option)) || (r.whenKey === g.key && r.whenAnswers.includes(g.option))));
    if (used) throw new ConflictException(`A spending rule uses the choice “${used.option}” of “${used.label}”. Add the new choice, change the rule on the Spending rules page, and then remove this one`);
  }

  private async assertActivePerson(tenantId: string, userId: string, db: Pick<Prisma.TransactionClient, 'user'> = this.prisma) {
    const user = await db.user.findFirst({ where: { id: userId, tenantId } });
    if (!user || user.status !== UserStatus.ACTIVE) throw new BadRequestException('Choose an active person from your company');
  }

  private async exists<T>(query: Promise<T | null>, label: string): Promise<T> {
    const row = await query;
    if (!row) throw new NotFoundException(`${label} not found`);
    return row;
  }

  private async unique<T>(fn: () => Promise<T>, message = 'That code is already in use'): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(message);
      }
      throw e;
    }
  }
}

/** As stored: undefined leaves a day as it is, null clears it. */
const dayOf = (day?: string | null) => (day ? fromDateString(day) : day);
const daysOf = (p: { startsOn: Date | null; endsOn: Date | null }) => ({ startsOn: p.startsOn && toDateString(p.startsOn), endsOn: p.endsOn && toDateString(p.endsOn) });

function assertOrder(startsOn?: string | null, endsOn?: string | null) {
  if (startsOn && endsOn && endsOn < startsOn) throw new BadRequestException('The last day of the project is before its first day');
}

/** The new list, with the ones left out kept at the end, out of use: claims still hold answers to them. */
function mergeFields(current: CategoryField[], sent: CategoryFieldDto[]): CategoryField[] {
  const byKey = new Map(current.map((f) => [f.key, f]));
  const merged = sent.map(({ key, label, type, required, options, active }): CategoryField => {
    const existing = key === undefined ? undefined : byKey.get(key);
    if (key !== undefined && !existing) throw new BadRequestException(`${label}: this field no longer exists. Open the category again`);
    if (existing && existing.type !== type) throw new BadRequestException(`${label}: the kind of a field cannot change. Take it out of use and add a new one`);
    return { key: existing?.key ?? `f_${randomBytes(5).toString('hex')}`, label, type, required, ...(type === 'CHOICE' && { options }), active };
  });
  const keys = merged.map((f) => f.key);
  if (new Set(keys).size !== keys.length) throw new BadRequestException('A field is in the list twice');
  const labels = merged.filter((f) => f.active).map((f) => f.label.toLowerCase());
  if (new Set(labels).size !== labels.length) throw new BadRequestException('Two fields have the same name');
  const all = [...merged, ...current.filter((f) => !keys.includes(f.key)).map((f) => ({ ...f, active: false }))];
  if (all.length > MAX_FIELDS) throw new BadRequestException(TOO_MANY_FIELDS);
  return all;
}
