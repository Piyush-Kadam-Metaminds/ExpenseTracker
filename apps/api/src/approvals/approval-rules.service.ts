import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStepKind, Prisma, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { CreateApprovalRuleDto, RuleStepDto, UpdateApprovalRuleDto } from './approval-rules.dto';

const RULE_INCLUDE = {
  category: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  steps: { orderBy: { position: 'asc' }, select: { position: true, kind: true, user: { select: { id: true, name: true } } } },
} satisfies Prisma.ApprovalRuleInclude;

/** Admin-managed rules that decide who approves which claims, and in what order. */
@Injectable()
export class ApprovalRulesService {
  constructor(private readonly prisma: PrismaService) {}

  list(actor: AuthUser) {
    return this.prisma.approvalRule.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      include: RULE_INCLUDE,
    });
  }

  async create(actor: AuthUser, dto: CreateApprovalRuleDto) {
    await this.assertRefs(actor.tenantId, dto, dto.steps);
    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.approvalRule.create({
        data: {
          tenantId: actor.tenantId,
          name: dto.name,
          priority: dto.priority,
          active: dto.active ?? true,
          minAmount: dto.minAmount ?? null,
          categoryId: dto.categoryId ?? null,
          departmentId: dto.departmentId ?? null,
          projectId: dto.projectId ?? null,
          grade: dto.grade ?? null,
        },
      });
      await this.writeSteps(tx, actor.tenantId, rule.id, dto.steps);
      return tx.approvalRule.findUniqueOrThrow({ where: { id: rule.id }, include: RULE_INCLUDE });
    });
  }

  async update(actor: AuthUser, id: string, dto: UpdateApprovalRuleDto) {
    await this.find(actor, id);
    await this.assertRefs(actor.tenantId, dto, dto.steps);
    return this.prisma.$transaction(async (tx) => {
      await tx.approvalRule.update({
        where: { id },
        data: {
          name: dto.name,
          priority: dto.priority,
          active: dto.active,
          minAmount: dto.minAmount,
          categoryId: dto.categoryId,
          departmentId: dto.departmentId,
          projectId: dto.projectId,
          grade: dto.grade,
        },
      });
      if (dto.steps) {
        await tx.approvalRuleStep.deleteMany({ where: { ruleId: id, tenantId: actor.tenantId } });
        await this.writeSteps(tx, actor.tenantId, id, dto.steps);
      }
      return tx.approvalRule.findUniqueOrThrow({ where: { id }, include: RULE_INCLUDE });
    });
  }

  /** Claims already submitted keep the chain they were given. */
  async remove(actor: AuthUser, id: string) {
    await this.find(actor, id);
    await this.prisma.approvalRule.delete({ where: { id } });
  }

  private async find(actor: AuthUser, id: string) {
    const rule = await this.prisma.approvalRule.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!rule) throw new NotFoundException('Approval rule not found');
    return rule;
  }

  private async writeSteps(tx: Prisma.TransactionClient, tenantId: string, ruleId: string, steps: RuleStepDto[]) {
    await tx.approvalRuleStep.createMany({
      data: steps.map((step, position) => ({
        tenantId,
        ruleId,
        position,
        kind: step.kind,
        userId: step.kind === ApprovalStepKind.SPECIFIC_USER ? step.userId : null,
      })),
    });
  }

  private async assertRefs(
    tenantId: string,
    refs: { categoryId?: string | null; departmentId?: string | null; projectId?: string | null },
    steps?: RuleStepDto[],
  ) {
    const checks: [string | null | undefined, () => Promise<unknown>, string][] = [
      [refs.categoryId, () => this.prisma.expenseCategory.findFirst({ where: { id: refs.categoryId!, tenantId } }), 'Category'],
      [refs.departmentId, () => this.prisma.department.findFirst({ where: { id: refs.departmentId!, tenantId } }), 'Department'],
      [refs.projectId, () => this.prisma.project.findFirst({ where: { id: refs.projectId!, tenantId } }), 'Project'],
    ];
    for (const [value, lookup, label] of checks) {
      if (value && !(await lookup())) throw new BadRequestException(`${label} not found`);
    }
    for (const [i, step] of (steps ?? []).entries()) {
      if (step.kind === ApprovalStepKind.SPECIFIC_USER) {
        if (!step.userId) throw new BadRequestException(`Step ${i + 1}: choose who approves`);
        const user = await this.prisma.user.findFirst({ where: { id: step.userId, tenantId } });
        if (!user || user.status !== UserStatus.ACTIVE) {
          throw new BadRequestException(`Step ${i + 1}: choose an active person from your company`);
        }
      } else if (step.userId) {
        throw new BadRequestException(`Step ${i + 1}: only a named-approver step takes a person`);
      }
    }
  }
}
