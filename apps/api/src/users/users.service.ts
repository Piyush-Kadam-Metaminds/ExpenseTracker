import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { assertFinanceCoverage } from '../approvals/finance-coverage';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { serializable } from '../common/serializable';
import { assertStillAdmin } from '../common/still-admin';
import { INVITE_TTL_DAYS, newToken } from '../common/security';
import { APP_ENV, AppEnv } from '../config/env';
import { MailService } from '../notifications/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { renderEmail } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto, UpdateUserDto } from './users.dto';

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  employeeCode: true,
  designation: true,
  grade: true,
  roles: true,
  status: true,
  phone: true,
  costCenter: { select: { id: true, code: true, name: true } },
  department: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  createdAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(actor: AuthUser) {
    const people = await this.prisma.user.findMany({
      where: { tenantId: actor.tenantId },
      select: { ...USER_SELECT, twoStep: { select: { appSecret: true } }, projects: { select: { project: { select: { id: true, code: true, name: true } } }, orderBy: { project: { code: 'asc' } } } },
      orderBy: { name: 'asc' },
    });
    return people.map(({ twoStep, projects, ...p }) => ({ ...p, projects: projects.map((m) => m.project), authenticatorApp: !!twoStep?.appSecret }));
  }

  /** Creates an invited employee and returns a one-time link for them to set a password. */
  async create(actor: AuthUser, dto: CreateUserDto) {
    await this.assertRefs(actor.tenantId, null, dto.departmentId, dto.managerId);
    const invite = newToken();
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        if (dto.costCenterId) await this.assertCostCenter(tx, actor.tenantId, dto.costCenterId);
        const created = await tx.user.create({
          data: {
            tenantId: actor.tenantId,
            name: dto.name,
            email: dto.email,
            roles: dto.roles ?? [Role.EMPLOYEE],
            employeeCode: dto.employeeCode || null,
            designation: dto.designation,
            grade: dto.grade || null,
            departmentId: dto.departmentId,
            managerId: dto.managerId,
            phone: dto.phone,
            costCenterId: dto.costCenterId,
            status: UserStatus.INVITED,
            inviteTokenHash: invite.hash,
            inviteExpiresAt: this.inviteExpiry(),
          },
          select: USER_SELECT,
        });
        if (dto.managerId) await this.ensureManagerRole(tx, actor.tenantId, dto.managerId);
        if (dto.projectIds) await this.setProjects(tx, actor.tenantId, created.id, dto.projectIds);
        return created;
      });
      await this.sendInvites(actor, [{ email: user.email, name: user.name, token: invite.token }]);
      return { user, inviteUrl: this.inviteUrl(invite.token) };
    } catch (e) {
      throw this.mapUniqueError(e);
    }
  }

  async update(actor: AuthUser, id: string, dto: UpdateUserDto) {
    await this.findInTenant(actor.tenantId, id);
    if (id === actor.id && dto.roles && !dto.roles.includes(Role.ADMIN)) {
      throw new BadRequestException('You cannot remove your own admin role');
    }
    try {
      return await serializable(this.prisma, async (tx) => {
        await assertStillAdmin(tx, actor);
        const existing = await this.findInTenant(actor.tenantId, id, tx);
        await this.assertRefs(actor.tenantId, id, dto.departmentId, dto.managerId, tx);
        if (dto.costCenterId) await this.assertCostCenter(tx, actor.tenantId, dto.costCenterId);
        const losesFinance = existing.roles.includes(Role.FINANCE) && dto.roles !== undefined && !dto.roles.includes(Role.FINANCE);
        if (losesFinance) await assertFinanceCoverage(tx, actor.tenantId, existing.id);
        const updated = await tx.user.update({
          where: { id: existing.id },
          data: {
            name: dto.name,
            roles: dto.roles,
            employeeCode: dto.employeeCode === undefined ? undefined : dto.employeeCode || null,
            designation: dto.designation,
            grade: dto.grade === undefined ? undefined : dto.grade || null,
            departmentId: dto.departmentId,
            managerId: dto.managerId,
            phone: dto.phone,
            costCenterId: dto.costCenterId,
          },
          select: USER_SELECT,
        });
        if (dto.managerId) await this.ensureManagerRole(tx, actor.tenantId, dto.managerId);
        if (dto.projectIds) await this.setProjects(tx, actor.tenantId, existing.id, dto.projectIds);
        return updated;
      });
    } catch (e) {
      throw this.mapUniqueError(e);
    }
  }

  /**
   * Blocks sign-in and new claims. Expenses waiting on this person's approval move to their
   * own manager. Deactivation is refused rather than leaving any expense with no one able to
   * approve it: when that manager is missing or inactive, or filed one of the waiting expenses.
   */
  async deactivate(actor: AuthUser, id: string) {
    if (id === actor.id) throw new BadRequestException('You cannot deactivate your own account');
    let user = await this.findInTenant(actor.tenantId, id);
    if (user.status === UserStatus.DEACTIVATED) return this.get(actor.tenantId, id);

    let moved: { to: string; count: number } | undefined;
    let ended: Prisma.DelegationGetPayload<{
      include: { delegator: { select: { id: true; name: true } }; delegate: { select: { id: true; name: true } } };
    }>[] = [];
    const result = await serializable(this.prisma, async (tx) => {
      moved = undefined;
      ended = [];
      await assertStillAdmin(tx, actor);
      user = await this.findInTenant(actor.tenantId, id, tx);
      if (user.status === UserStatus.DEACTIVATED) return tx.user.findFirstOrThrow({ where: { id, tenantId: actor.tenantId }, select: USER_SELECT });
      const pendingWhere = { tenantId: actor.tenantId, approverId: id, status: ExpenseStatus.SUBMITTED };
      const pending = await tx.expense.findMany({ where: pendingWhere, select: { userId: true } });
      // Steps later in a chain that this person would have approved.
      const laterWhere = {
        tenantId: actor.tenantId,
        approverId: id,
        status: ApprovalStepStatus.WAITING,
        expense: { status: ExpenseStatus.SUBMITTED },
      };
      const later = await tx.expenseApproval.findMany({ where: laterWhere, select: { expense: { select: { userId: true } } } });
      const owners = [...pending.map((e) => e.userId), ...later.map((step) => step.expense.userId)];
      if (owners.length > 0) {
        const target = user.managerId
          ? await tx.user.findFirst({ where: { id: user.managerId, tenantId: actor.tenantId } })
          : null;
        if (!target || target.status !== UserStatus.ACTIVE) {
          throw new ConflictException(
            `${owners.length} expense(s) are waiting for this person's approval. Give them an active manager first so the approvals can move there.`,
          );
        }
        if (owners.includes(target.id)) {
          throw new ConflictException(
            `One of the expenses waiting for this person's approval was filed by ${target.name}, who cannot approve their own claim. Give this person a different manager first.`,
          );
        }
        // Moving a step to someone already in the same chain would skip a level of review.
        const stepsWhere = {
          tenantId: actor.tenantId,
          approverId: id,
          status: { in: [ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING] },
          expense: { status: ExpenseStatus.SUBMITTED },
        };
        const affected = await tx.expenseApproval.findMany({ where: stepsWhere, select: { expenseId: true } });
        const clashes = await tx.expenseApproval.count({
          where: {
            tenantId: actor.tenantId,
            expenseId: { in: affected.map((step) => step.expenseId) },
            OR: [
              { approverId: target.id, status: { in: [ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING, ApprovalStepStatus.APPROVED] } },
              // Approved while covering for someone else.
              { decidedById: target.id, status: ApprovalStepStatus.APPROVED },
            ],
          },
        });
        if (clashes > 0) {
          throw new ConflictException(
            `${target.name} already approves another step of ${clashes} of the claims waiting on this person, so moving them would skip a level of review. Give this person a different manager first.`,
          );
        }
        await tx.expense.updateMany({ where: pendingWhere, data: { approverId: target.id } });
        await tx.expenseApproval.updateMany({
          where: {
            tenantId: actor.tenantId,
            approverId: id,
            status: { in: [ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING] },
            expense: { status: ExpenseStatus.SUBMITTED },
          },
          data: { approverId: target.id, note: `Moved from ${user.name}, who was deactivated` },
        });
        // The new approver gets the full time to decide.
        await tx.expenseApproval.updateMany({
          where: {
            tenantId: actor.tenantId,
            approverId: target.id,
            status: ApprovalStepStatus.PENDING,
            expenseId: { in: affected.map((step) => step.expenseId) },
          },
          data: { pendingSince: new Date(), remindedAt: null, overdueAt: null },
        });
        if (pending.length > 0) moved = { to: target.id, count: pending.length };
        // The manager may have been the person a later finance step needed.
        await assertFinanceCoverage(tx, actor.tenantId, id, affected.map((step) => step.expenseId));
      }
      if (user.roles.includes(Role.FINANCE)) await assertFinanceCoverage(tx, actor.tenantId, id);
      const open = { tenantId: actor.tenantId, cancelledAt: null, endDate: { gte: await this.today(tx, actor.tenantId) } };
      ended = await tx.delegation.findMany({
        where: { ...open, OR: [{ delegatorId: id }, { delegateId: id }] },
        include: { delegator: { select: { id: true, name: true } }, delegate: { select: { id: true, name: true } } },
      });
      await tx.delegation.updateMany({ where: { tenantId: actor.tenantId, id: { in: ended.map((d) => d.id) } }, data: { cancelledAt: new Date() } });
      return tx.user.update({
        where: { id },
        data: { status: UserStatus.DEACTIVATED, inviteTokenHash: null, inviteExpiresAt: null },
        select: USER_SELECT,
      });
    });
    if (moved && moved.to !== actor.id) await this.notifications.approvalsReassigned(actor.tenantId, moved.to, moved.count, user.name);
    for (const d of ended) {
      await this.notifications.delegationChanged(
        actor,
        { ...d, startDate: toDateString(d.startDate), endDate: toDateString(d.endDate) },
        'cancelled',
      );
    }
    return result;
  }

  async reinvite(actor: AuthUser, id: string) {
    const user = await this.findInTenant(actor.tenantId, id);
    if (user.status !== UserStatus.INVITED) {
      throw new BadRequestException('Only people who have not yet accepted their invite can be re-invited');
    }
    const invite = newToken();
    await this.prisma.user.update({
      where: { id },
      data: { inviteTokenHash: invite.hash, inviteExpiresAt: this.inviteExpiry() },
    });
    await this.sendInvites(actor, [{ email: user.email, name: user.name, token: invite.token }]);
    return { inviteUrl: this.inviteUrl(invite.token) };
  }

  private get(tenantId: string, id: string) {
    return this.prisma.user.findFirstOrThrow({ where: { id, tenantId }, select: USER_SELECT });
  }

  private async findInTenant(tenantId: string, id: string, db: Pick<Prisma.TransactionClient, 'user'> = this.prisma) {
    const user = await db.user.findFirst({ where: { id, tenantId } });
    if (!user) throw new NotFoundException('Employee not found');
    return user;
  }

  private async assertRefs(
    tenantId: string,
    selfId: string | null,
    departmentId?: string | null,
    managerId?: string | null,
    db: Pick<Prisma.TransactionClient, 'user' | 'department'> = this.prisma,
  ) {
    if (departmentId) {
      const dept = await db.department.findFirst({ where: { id: departmentId, tenantId } });
      if (!dept) throw new BadRequestException('Department not found');
    }
    if (managerId) {
      if (managerId === selfId) throw new BadRequestException('A person cannot be their own manager');
      const manager = await db.user.findFirst({ where: { id: managerId, tenantId } });
      if (!manager || manager.status === UserStatus.DEACTIVATED) {
        throw new BadRequestException('Manager not found or deactivated');
      }
    }
  }

  private async today(tx: Prisma.TransactionClient, tenantId: string) {
    const { timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    return fromDateString(todayIn(timezone));
  }

  private async ensureManagerRole(tx: Prisma.TransactionClient, tenantId: string, managerId: string) {
    const manager = await tx.user.findFirstOrThrow({ where: { id: managerId, tenantId } });
    if (!manager.roles.includes(Role.MANAGER)) {
      await tx.user.update({ where: { id: managerId }, data: { roles: { push: Role.MANAGER } } });
    }
  }

  private async assertCostCenter(tx: Prisma.TransactionClient, tenantId: string, id: string) {
    if (!(await tx.costCenter.findFirst({ where: { id, tenantId } }))) throw new BadRequestException('Cost centre not found');
  }

  /** Leaves the ones that stay alone, so the audit log has only what changed. */
  private async setProjects(tx: Prisma.TransactionClient, tenantId: string, userId: string, projectIds: string[]) {
    if ((await tx.project.count({ where: { tenantId, id: { in: projectIds } } })) !== projectIds.length) throw new BadRequestException('Project not found');
    await tx.projectMember.deleteMany({ where: { tenantId, userId, projectId: { notIn: projectIds } } });
    await tx.projectMember.createMany({ data: projectIds.map((projectId) => ({ tenantId, userId, projectId })), skipDuplicates: true });
  }

  private mapUniqueError(e: unknown): unknown {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const target = String((e.meta?.target as string[] | string | undefined) ?? '');
      return new ConflictException(
        target.includes('employeeCode')
          ? 'Another employee already has this employee code'
          : 'An account with this email already exists',
      );
    }
    return e;
  }

  inviteExpiry() {
    return new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60_000);
  }

  /** Someone invited alone: the admin also gets the link back, to share another way if the email does not arrive. */
  async sendInvites(actor: AuthUser, people: { email: string; name: string; token: string }[], { bulk = false } = {}): Promise<void> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { name: true } });
    for (const { email, name, token } of people) {
      const { text, html } = renderEmail({
        heading: `${actor.name} invited you to ${tenant.name} on IT Expense Tracker`,
        lines: [`Hi ${name},`, `Set a password to start filing expenses. The link works once and expires in ${INVITE_TTL_DAYS} days.`],
        action: { label: 'Set your password', url: this.inviteUrl(token) },
      });
      await this.mail.send({ to: email, subject: `You're invited to ${tenant.name} on IT Expense Tracker`, text, html }, { bulk });
    }
  }

  private inviteUrl(token: string) {
    return `${this.env.webAppUrl}/accept-invite?token=${encodeURIComponent(token)}`;
  }
}
