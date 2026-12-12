import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, isRealDate, toDateString, todayIn } from '../common/dates';
import { FILERS } from '../common/roles';
import { serializable } from '../common/serializable';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDelegationDto } from './delegations.dto';

const SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  delegator: { select: { id: true, name: true } },
  delegate: { select: { id: true, name: true } },
} satisfies Prisma.DelegationSelect;

type Row = Prisma.DelegationGetPayload<{ select: typeof SELECT }>;
const view = (d: Row) => ({ ...d, startDate: toDateString(d.startDate), endDate: toDateString(d.endDate) });

@Injectable()
export class DelegationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Current and upcoming delegations, soonest first. */
  async list(actor: AuthUser, scope: 'mine' | 'all') {
    if (scope === 'all' && !actor.roles.includes(Role.ADMIN) && !actor.roles.includes(Role.AUDITOR)) {
      throw new ForbiddenException('Only admins and auditors can see every delegation');
    }
    const rows = await this.prisma.delegation.findMany({
      where: {
        tenantId: actor.tenantId,
        cancelledAt: null,
        endDate: { gte: fromDateString(await this.today(actor.tenantId)) },
        ...(scope === 'mine' ? { OR: [{ delegatorId: actor.id }, { delegateId: actor.id }] } : {}),
      },
      select: SELECT,
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(view);
  }

  /** Active people who can take on approvals. The list holds names only, because any employee can read it. */
  candidates(actor: AuthUser) {
    return this.prisma.user.findMany({
      where: { tenantId: actor.tenantId, status: UserStatus.ACTIVE, roles: { hasSome: FILERS } },
      select: { id: true, name: true, designation: true },
      orderBy: { name: 'asc' },
    });
  }

  async create(actor: AuthUser, dto: CreateDelegationDto) {
    const delegatorId = dto.delegatorId ?? actor.id;
    if (delegatorId !== actor.id && !actor.roles.includes(Role.ADMIN)) {
      throw new ForbiddenException("Only an admin can delegate someone else's approvals");
    }
    if (dto.delegateId === delegatorId) throw new BadRequestException('Choose someone else to cover these approvals');
    if (!isRealDate(dto.startDate) || !isRealDate(dto.endDate)) throw new BadRequestException('Enter real dates');
    if (dto.endDate < dto.startDate) throw new BadRequestException('The last day cannot be before the first day');
    if (dto.startDate < (await this.today(actor.tenantId))) throw new BadRequestException('A delegation cannot start in the past');

    // Serializable, so two overlapping delegations cannot both pass the checks.
    const created = await serializable(this.prisma, async (tx) => {
      const people = await tx.user.findMany({
        where: { tenantId: actor.tenantId, id: { in: [delegatorId, dto.delegateId] }, status: UserStatus.ACTIVE },
      });
      const delegate = people.find((p) => p.id === dto.delegateId);
      if (!people.some((p) => p.id === delegatorId)) throw new BadRequestException('Choose an active person whose approvals need cover');
      if (!delegate || !delegate.roles.some((r) => FILERS.includes(r))) {
        throw new BadRequestException('Choose an active person from your company to cover. Auditors are read-only.');
      }
      const overlapping = {
        tenantId: actor.tenantId,
        cancelledAt: null,
        startDate: { lte: fromDateString(dto.endDate) },
        endDate: { gte: fromDateString(dto.startDate) },
      };
      if (await tx.delegation.count({ where: { ...overlapping, delegatorId } })) {
        throw new ConflictException('These approvals are already delegated for some of those days. Cancel that delegation first.');
      }
      if (await tx.delegation.count({ where: { ...overlapping, delegatorId: dto.delegateId } })) {
        throw new ConflictException(`${delegate.name} has delegated their own approvals for some of those days. Choose someone else.`);
      }
      return tx.delegation.create({
        data: {
          tenantId: actor.tenantId,
          delegatorId,
          delegateId: dto.delegateId,
          startDate: fromDateString(dto.startDate),
          endDate: fromDateString(dto.endDate),
          createdById: actor.id,
        },
        select: SELECT,
      });
    });
    const result = view(created);
    await this.notifications.delegationChanged(actor, result, 'created');
    // Going away while covering others is allowed, but the people relying on them should know.
    const reliant = await this.prisma.delegation.findMany({
      where: { tenantId: actor.tenantId, cancelledAt: null, delegateId: delegatorId, startDate: { lte: created.endDate }, endDate: { gte: created.startDate } },
      select: { delegatorId: true },
    });
    await this.notifications.coverIsAway(actor.tenantId, created.delegator, [...new Set(reliant.map((d) => d.delegatorId))]);
    return result;
  }

  /** Ends it now. The row is kept, so who covered whom stays on record. */
  async cancel(actor: AuthUser, id: string) {
    const row = await this.prisma.delegation.findFirst({ where: { id, tenantId: actor.tenantId }, select: { ...SELECT, cancelledAt: true } });
    const isAdmin = actor.roles.includes(Role.ADMIN);
    if (!row || (!isAdmin && row.delegator.id !== actor.id && row.delegate.id !== actor.id)) {
      throw new NotFoundException('Delegation not found');
    }
    if (!isAdmin && row.delegator.id !== actor.id) {
      throw new ForbiddenException('Only the person who delegated, or an admin, can cancel this');
    }
    const { cancelledAt, ...rest } = row;
    const ended = cancelledAt !== null || toDateString(row.endDate) < (await this.today(actor.tenantId));
    const res = ended
      ? { count: 0 }
      : await this.prisma.delegation.updateMany({ where: { id, tenantId: actor.tenantId, cancelledAt: null }, data: { cancelledAt: new Date() } });
    if (res.count !== 1) throw new ConflictException('This delegation has already ended');
    await this.notifications.delegationChanged(actor, view(rest), 'cancelled');
  }

  private async today(tenantId: string) {
    const { timezone } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    return todayIn(timezone);
  }
}
