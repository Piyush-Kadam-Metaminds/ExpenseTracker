import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PolicyKind, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { FieldType, fieldsOf } from '../org/category-fields';
import { PrismaService } from '../prisma/prisma.service';
import { inWords } from './policy-check';
import { PolicyRuleDto } from './policy-rules.dto';

const INCLUDE = {
  category: { select: { id: true, name: true, active: true } },
  subcategory: { select: { id: true, name: true, active: true } },
} satisfies Prisma.PolicyRuleInclude;
const MAX_RULES = 200;
const LIMITS: PolicyKind[] = [PolicyKind.CLAIM_LIMIT, PolicyKind.MONTH_LIMIT, PolicyKind.UNIT_LIMIT];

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
  private async checked(tenantId: string, dto: PolicyRuleDto, current?: { subcategoryId: string | null; fieldKey: string | null }) {
    const { kind, effect, active } = dto;
    const data = {
      kind,
      effect,
      active,
      categoryId: dto.categoryId ?? null,
      subcategoryId: dto.subcategoryId ?? null,
      grade: dto.grade ?? null,
      advice: dto.advice || null,
      limit: LIMITS.includes(kind) ? (dto.limit ?? null) : null,
      days: kind === PolicyKind.TOO_OLD ? (dto.days ?? null) : null,
      fieldKey: kind === PolicyKind.UNIT_LIMIT || kind === PolicyKind.ONCE_A_MONTH ? (dto.fieldKey ?? null) : null,
      merchants: kind === PolicyKind.APPROVED_MERCHANTS ? [...new Map((dto.merchants ?? []).map((m) => [inWords(m), m])).values()] : [],
    };
    if (LIMITS.includes(kind) && data.limit === null) throw new BadRequestException('Enter the limit');
    if (kind === PolicyKind.TOO_OLD && data.days === null) throw new BadRequestException('Enter the number of days');
    if (kind === PolicyKind.APPROVED_MERCHANTS && data.merchants.length === 0) throw new BadRequestException('Enter at least one approved merchant');
    if (kind === PolicyKind.UNIT_LIMIT && !data.fieldKey) throw new BadRequestException('Choose the number to divide the amount by');

    const category = data.categoryId ? await this.prisma.expenseCategory.findFirst({ where: { id: data.categoryId, tenantId }, include: { subcategories: true } }) : null;
    if (data.categoryId && !category) throw new BadRequestException('Category not found');
    if (!category && (data.subcategoryId || data.fieldKey || kind === PolicyKind.ONCE_A_MONTH)) throw new BadRequestException('Choose a category for this rule');
    if (data.subcategoryId && !category!.subcategories.some((s) => s.id === data.subcategoryId && (s.active || s.id === current?.subcategoryId))) {
      throw new BadRequestException('Choose a sub-category of this category');
    }
    if (data.fieldKey) {
      const type: FieldType = kind === PolicyKind.UNIT_LIMIT ? 'NUMBER' : 'TEXT';
      if (!fieldsOf(category!).some((f) => f.key === data.fieldKey && f.type === type && (f.active || f.key === current?.fieldKey))) {
        throw new BadRequestException(`Choose a ${type.toLowerCase()} field of this category`);
      }
    }
    return data;
  }
}
