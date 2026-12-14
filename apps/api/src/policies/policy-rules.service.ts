import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PolicyKind, PolicyRule, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { CategoryField, FieldType, fieldsOf } from '../org/category-fields';
import { PrismaService } from '../prisma/prisma.service';
import { inWords } from './policy-check';
import { PolicyRuleDto } from './policy-rules.dto';

const INCLUDE = {
  category: { select: { id: true, name: true, active: true } },
  subcategory: { select: { id: true, name: true, active: true } },
} satisfies Prisma.PolicyRuleInclude;
const MAX_RULES = 200;
const LIMITS: PolicyKind[] = [PolicyKind.CLAIM_LIMIT, PolicyKind.DAY_LIMIT, PolicyKind.MONTH_LIMIT, PolicyKind.YEAR_LIMIT, PolicyKind.UNIT_LIMIT];
/** The kinds that use one of the category's own fields, and what type it has. */
const FIELD_TYPE: Partial<Record<PolicyKind, FieldType[]>> = {
  DAY_LIMIT: ['NUMBER'],
  UNIT_LIMIT: ['NUMBER'],
  YEAR_LIMIT: ['TEXT'],
  ONCE_A_MONTH: ['TEXT'],
  MONTH_JUMP: ['TEXT'],
  TIME_OF_DAY: ['TIME'],
  ALLOWED_ANSWERS: ['TEXT', 'CHOICE'],
};
/** These add up or compare claims, so a rule for some answers only would have to count only those too. */
const COMPARES: PolicyKind[] = [PolicyKind.DAY_LIMIT, PolicyKind.MONTH_LIMIT, PolicyKind.YEAR_LIMIT, PolicyKind.ONCE_A_MONTH, PolicyKind.MONTH_JUMP];
const typeNames = (types: FieldType[]) => types.map((t) => t.toLowerCase()).join(' or ');
const distinct = (lines: string[] | null | undefined) => [...new Map((lines ?? []).map((m) => [inWords(m), m])).values()];

/** The spending rules that admins set. Claims already submitted keep what was found then. */
@Injectable()
export class PolicyRulesService {
  constructor(private readonly prisma: PrismaService) {}

  list(actor: AuthUser) {
    return this.prisma.policyRule.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: [{ category: { name: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
      include: INCLUDE,
    });
  }

  async create(actor: AuthUser, dto: PolicyRuleDto) {
    const data = await this.checked(actor.tenantId, dto);
    if ((await this.prisma.policyRule.count({ where: { tenantId: actor.tenantId } })) >= MAX_RULES) {
      throw new BadRequestException(`A company can have at most ${MAX_RULES} spending rules. Delete one you no longer need`);
    }
    return this.prisma.policyRule.create({ data: { ...data, tenantId: actor.tenantId }, include: INCLUDE });
  }

  async update(actor: AuthUser, id: string, dto: PolicyRuleDto) {
    const { tenantId } = actor;
    const rule = await this.find(tenantId, id);
    const data = await this.checked(tenantId, dto, rule);
    const res = await this.prisma.policyRule.updateMany({ where: { id, tenantId, updatedAt: dto.updatedAt ? new Date(dto.updatedAt) : rule.updatedAt }, data });
    if (res.count !== 1) throw new ConflictException('Someone else has changed this rule since you opened it. Reload the page to see how it stands');
    return this.prisma.policyRule.findUniqueOrThrow({ where: { id }, include: INCLUDE });
  }

  async remove(actor: AuthUser, id: string) {
    await this.find(actor.tenantId, id);
    await this.prisma.policyRule.deleteMany({ where: { id, tenantId: actor.tenantId } });
  }

  private async find(tenantId: string, id: string) {
    const rule = await this.prisma.policyRule.findFirst({ where: { id, tenantId } });
    if (!rule) throw new NotFoundException('Spending rule not found');
    return rule;
  }

  /** The rule as it will be stored, with only what its kind uses. `current` may keep what has gone out of use since. */
  private async checked(tenantId: string, dto: PolicyRuleDto, current?: Pick<PolicyRule, 'subcategoryId' | 'otherSubcategoryIds' | 'fieldKey' | 'answers' | 'whenKey' | 'whenAnswers'>) {
    const { kind, effect, active } = dto;
    // A page from before these existed leaves them out, and would take them away without anybody seeing it.
    if ((current?.whenKey && dto.whenKey === undefined) || (current?.otherSubcategoryIds.length && dto.otherSubcategoryIds === undefined)) {
      throw new ConflictException('This page is out of date and does not show all of this rule. Reload it and try again');
    }
    const [subcategoryId = null, ...otherSubcategoryIds] = [...new Set([dto.subcategoryId ?? [], dto.otherSubcategoryIds ?? []].flat())];
    const whenKey = COMPARES.includes(kind) ? null : (dto.whenKey ?? null);
    const data = {
      kind,
      effect,
      active,
      categoryId: dto.categoryId ?? null,
      subcategoryId,
      otherSubcategoryIds,
      grade: dto.grade ?? null,
      advice: dto.advice || null,
      limit: LIMITS.includes(kind) ? (dto.limit ?? null) : null,
      days: kind === PolicyKind.TOO_OLD ? (dto.days ?? null) : null,
      percent: kind === PolicyKind.MONTH_JUMP ? (dto.percent ?? null) : null,
      fromTime: kind === PolicyKind.TIME_OF_DAY ? (dto.fromTime ?? null) : null,
      toTime: kind === PolicyKind.TIME_OF_DAY ? (dto.toTime ?? null) : null,
      fieldKey: FIELD_TYPE[kind] ? (dto.fieldKey ?? null) : null,
      merchants: kind === PolicyKind.APPROVED_MERCHANTS ? distinct(dto.merchants) : [],
      answers: kind === PolicyKind.ALLOWED_ANSWERS ? [...new Set(dto.answers ?? [])] : [],
      whenKey,
      whenAnswers: whenKey ? [...new Set(dto.whenAnswers ?? [])] : [],
      whenNot: whenKey !== null && dto.whenNot === true,
    };
    if (LIMITS.includes(kind) && data.limit === null) throw new BadRequestException('Enter the limit');
    if (kind === PolicyKind.TOO_OLD && data.days === null) throw new BadRequestException('Enter the number of days');
    if (kind === PolicyKind.MONTH_JUMP && data.percent === null) throw new BadRequestException('Enter the percentage');
    if (kind === PolicyKind.TIME_OF_DAY && (!data.fromTime || !data.toTime || data.fromTime === data.toTime)) throw new BadRequestException('Enter two different times, from and to');
    if (kind === PolicyKind.TIME_OF_DAY && !data.fieldKey) throw new BadRequestException('Choose the field with the time');
    if (kind === PolicyKind.APPROVED_MERCHANTS && data.merchants.length === 0) throw new BadRequestException('Enter at least one approved merchant');
    if (kind === PolicyKind.UNIT_LIMIT && !data.fieldKey) throw new BadRequestException('Choose the number to divide the amount by');
    if (kind === PolicyKind.ALLOWED_ANSWERS && !data.fieldKey) throw new BadRequestException('Choose the field with the answers');
    if (kind === PolicyKind.ALLOWED_ANSWERS && data.answers.length === 0) throw new BadRequestException('Enter at least one allowed answer');
    if (whenKey && data.whenAnswers.length === 0) throw new BadRequestException('Enter at least one answer that the rule depends on');

    const category = data.categoryId ? await this.prisma.expenseCategory.findFirst({ where: { id: data.categoryId, tenantId }, include: { subcategories: true } }) : null;
    if (data.categoryId && !category) throw new BadRequestException('Category not found');
    if (!category && (data.subcategoryId || data.fieldKey || whenKey || kind === PolicyKind.ONCE_A_MONTH || kind === PolicyKind.MONTH_JUMP)) throw new BadRequestException('Choose a category for this rule');
    const before = [current?.subcategoryId, ...(current?.otherSubcategoryIds ?? [])];
    if (subcategoryId && ![subcategoryId, ...otherSubcategoryIds].every((id) => category!.subcategories.some((s) => s.id === id && (s.active || before.includes(s.id))))) {
      throw new BadRequestException('Choose a sub-category of this category');
    }
    if (data.fieldKey) {
      this.checkField(fieldsOf(category!), data.fieldKey, FIELD_TYPE[kind]!, data.answers, { key: current?.fieldKey, answers: current?.answers });
    }
    if (whenKey) this.checkField(fieldsOf(category!), whenKey, ['TEXT', 'CHOICE'], data.whenAnswers, { key: current?.whenKey, answers: current?.whenAnswers });
    return data;
  }

  private checkField(fields: CategoryField[], key: string, types: FieldType[], answers: string[], before: { key?: string | null; answers?: string[] }) {
    const field = fields.find((f) => f.key === key && types.includes(f.type) && (f.active || f.key === before.key));
    if (!field) throw new BadRequestException(`Choose a ${typeNames(types)} field of this category`);
    if (field.type === 'TEXT' && answers.some((a) => inWords(a).trim() === '')) throw new BadRequestException('Each answer needs a letter or number');
    if (field.type !== 'CHOICE') return;
    const known = [...(field.options ?? []), ...(key === before.key ? (before.answers ?? []) : [])];
    const unknown = answers.find((a) => !known.includes(a));
    if (unknown !== undefined) throw new BadRequestException(`“${unknown}” is not one of the choices of “${field.label}”`);
  }
}
