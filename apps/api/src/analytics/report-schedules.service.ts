import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ReportSchedule } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReportScheduleDto } from './report-schedules.dto';
import { nextSending, periodBefore } from './schedule-dates';

/** People choose reports only for themselves, so nobody is sent figures they may not see. */
@Injectable()
export class ReportSchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser) {
    const rows = await this.prisma.reportSchedule.findMany({ where: { tenantId: actor.tenantId, userId: actor.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return rows.map(shown);
  }

  async create(actor: AuthUser, dto: CreateReportScheduleDto) {
    const { timezone } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { timezone: true } });
    const { report, format, frequency } = dto;
    try {
      return shown(
        await this.prisma.reportSchedule.create({
          data: { tenantId: actor.tenantId, userId: actor.id, report, format, frequency, nextOn: fromDateString(nextSending(frequency, todayIn(timezone))) },
        }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('You already get this report');
      throw e;
    }
  }

  async remove(actor: AuthUser, id: string): Promise<void> {
    const res = await this.prisma.reportSchedule.deleteMany({ where: { id, tenantId: actor.tenantId, userId: actor.id } });
    if (res.count === 0) throw new NotFoundException('Report not found');
  }
}

function shown({ id, report, format, frequency, nextOn, sentAt, missedOn }: ReportSchedule) {
  return { id, report, format, frequency, nextOn: toDateString(nextOn), sentAt, missed: missedOn && periodBefore(frequency, toDateString(missedOn)) };
}
