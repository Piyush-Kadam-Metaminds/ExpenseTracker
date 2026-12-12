import { setTimeout } from 'node:timers/promises';
import { BadRequestException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, ReportFrequency, ReportKind, ReportSchedule, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { Job } from '../common/job';
import { APP_ENV, AppEnv } from '../config/env';
import { isAboutOneMessage, Mail, MailService } from '../notifications/mail.service';
import { renderEmail } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, asTenant } from '../prisma/tenant-context';
import { PDF, XLSX } from './file-types';
import { dayText, withoutControls } from './report';
import { ReportsService } from './reports.service';
import { latestSending, nextSending, periodBefore } from './schedule-dates';
import { Range } from './slice';
import { ReportTurns } from './turns';

/** Reports go out from this hour until midnight in the company's time zone. */
const SEND_FROM_HOUR = 7;
/**
 * How long to wait after each failed attempt; after the last one the report is given up. A little
 * less than 15 minutes, 1, 4 and 12 hours, so the check at that time finds it ready.
 */
const WAITS = [10, 55, 235, 715];
const MAX_TRIES = WAITS.length + 1;
/** An attempt that takes longer than this has been cut off, by the API stopping or crashing. */
const ATTEMPT_MINUTES = 60;
/** Many mail servers refuse more than this once it is encoded, which adds a third. */
const MAX_ATTACHMENT = 10 * 1024 * 1024;
/** A message may upset a server that is otherwise fine, so only several failures in a row end a check. */
const TROUBLES = { company: 2, all: 4 };

const NAME: Record<ReportKind, string> = { SUMMARY: 'spend summary', EXPENSES: 'expense register', REIMBURSEMENTS: 'reimbursement register' };
const OFTEN: Record<ReportFrequency, string> = { WEEKLY: 'weekly', MONTHLY: 'monthly' };

interface Company {
  id: string;
  name: string;
  timezone: string;
}

/** One attempt, as recorded on its schedule. */
type Mine = { id: string; tenantId: string; nextOn: Date; tries: number };

/** One check of everything that is due. */
interface Check {
  /** The time, moved along with the real clock: a check with many reports can take long. */
  clock: () => Date;
  /** How many messages in a row the mail server failed on. */
  troubles: number;
}

/**
 * Emails the reports people asked for, each covering the week or month that just ended. What a
 * report holds is decided when it is sent, so a role taken away yesterday counts today. Each
 * attempt is first recorded on the schedule, only if nobody else did, so several API instances can
 * run this at once.
 */
@Injectable()
export class ReportMailerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportMailerService.name);
  private readonly job = new Job('Sending reports', () => this.runOnce());

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly turns: ReportTurns,
    private readonly mail: MailService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  onModuleInit() {
    this.job.start(this.env.reportCheckMinutes);
  }

  onModuleDestroy() {
    this.job.stop();
  }

  /** Sends whatever is due once. `now` is a parameter so tests can move time forward. */
  async runOnce(now = new Date()): Promise<void> {
    const began = Date.now();
    const check: Check = { clock: () => new Date(now.getTime() + Date.now() - began), troubles: 0 };
    const companies = await asSystem(() => this.prisma.tenant.findMany({ where: { emailReports: { some: {} } }, select: { id: true, name: true, timezone: true } }));
    for (const company of companies) {
      try {
        await asTenant(company.id, () => this.sendDue(company, check));
      } catch (e) {
        this.logger.error(`Sending reports for company ${company.id} stopped: ${String(e)}`);
      }
      if (check.troubles >= TROUBLES.all) return this.logger.error('The mail server is not working. Sending reports goes on at the next check.');
    }
  }

  private async sendDue(company: Company, check: Check) {
    const now = check.clock();
    const today = todayIn(company.timezone, now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: company.timezone }).format(now));
    if (hour < SEND_FROM_HOUR) return;
    const due = await this.prisma.reportSchedule.findMany({
      where: {
        tenantId: company.id,
        nextOn: { lte: fromDateString(today) },
        user: { status: UserStatus.ACTIVE },
        OR: [{ tryAfter: null }, { tryAfter: { lte: now } }],
      },
      orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }],
    });
    const before = check.troubles;
    for (const schedule of due) {
      await this.attempt(company, schedule, today, check);
      if (check.troubles >= Math.min(before + TROUBLES.company, TROUBLES.all)) return;
    }
  }

  private async attempt(company: Company, s: ReportSchedule, today: string, check: Check) {
    // After a long stop only the latest period is sent. It starts with all its attempts, and the one before counts as missed.
    const sendingDate = latestSending(s.frequency, today);
    const range = periodBefore(s.frequency, sendingDate);
    const nextOn = fromDateString(sendingDate);
    const late = s.nextOn < nextOn;
    const tries = late ? 1 : s.tries + 1;
    const missedOn = late ? fromDateString(range.from) : s.missedOn;
    if (late) this.logger.warn(`Report ${s.id} was not sent for ${toDateString(s.nextOn)}; going on with ${sendingDate}`);

    // Waiting for a turn is not a failed attempt, so the attempt is recorded after it.
    const giveBack = await this.turns.take(s.userId);
    const mine = { id: s.id, tenantId: company.id, nextOn, tries };
    const done = { nextOn: fromDateString(nextSending(s.frequency, sendingDate)), tries: 0, tryAfter: null };
    const givenUp = { ...done, missedOn: nextOn };
    let mail: Mail | undefined;
    try {
      const { count } = await this.prisma.reportSchedule.updateMany({
        where: { id: s.id, tenantId: company.id, nextOn: s.nextOn, tries: s.tries },
        data: tries > MAX_TRIES ? givenUp : { nextOn, tries, missedOn, tryAfter: after(check.clock(), ATTEMPT_MINUTES) },
      });
      if (count === 0) return;
      if (tries > MAX_TRIES) return this.logger.error(`Report ${s.id} was cut off ${MAX_TRIES} times and is given up`);
      mail = await this.compose(company, s, range);
    } catch (e) {
      return await this.failed(mine, givenUp, check, e);
    } finally {
      giveBack();
    }

    try {
      if (mail) await this.mail.deliver(mail, { patient: true });
      check.troubles = 0;
    } catch (e) {
      check.troubles = isAboutOneMessage(e) ? 0 : check.troubles + 1;
      return this.failed(mine, givenUp, check, e);
    }
    // The last period stays listed as missed until another one has been sent after it.
    const stillMissed = missedOn?.getTime() === Date.parse(`${range.from}T00:00:00Z`) ? missedOn : null;
    await this.record(mine, { ...done, ...(mail && { sentAt: check.clock(), missedOn: stillMissed }) });
  }

  private async failed(mine: Mine, givenUp: Prisma.ReportScheduleUpdateManyMutationInput, check: Check, e: unknown) {
    const wait = WAITS[mine.tries - 1];
    this.logger.error(`Report ${mine.id} could not be sent (attempt ${mine.tries}${wait === undefined ? ', given up' : ''}): ${String(e)}`);
    await this.record(mine, wait === undefined ? givenUp : { tryAfter: after(check.clock(), wait) });
  }

  /** Tries a few times, because a report that was sent but not recorded is sent again. */
  private async record(mine: Mine, data: Prisma.ReportScheduleUpdateManyMutationInput) {
    for (let left = 3; ; left--) {
      try {
        await this.prisma.reportSchedule.updateMany({ where: mine, data });
        return;
      } catch (e) {
        if (left === 0) throw e;
        await setTimeout(1_000);
      }
    }
  }

  /** The mail with its report, or nothing if the person has left meanwhile. */
  private async compose(company: Company, s: ReportSchedule, range: Range): Promise<Mail | undefined> {
    // Read now, not with the list, so the report holds what they may see at this moment.
    const user: AuthUser | null = await this.prisma.user.findFirst({
      where: { id: s.userId, tenantId: company.id, status: UserStatus.ACTIVE },
      select: { id: true, tenantId: true, roles: true, name: true, email: true },
    });
    if (!user) return undefined;
    const name = NAME[s.report];
    const period = `${dayText(range.from)} to ${dayText(range.to)}`;
    const file = await this.file(user, s, range);
    const { text, html } = renderEmail({
      heading: `Your ${OFTEN[s.frequency]} ${name}`,
      lines: [
        file.content ? `The ${name} of ${company.name} for ${period} is attached.` : `The ${name} of ${company.name} for ${period} could not be attached. ${file.why}`,
        'It covers the claims you can see on the Analytics page. Please keep it as safe as the app itself: anyone you forward it to can read it.',
      ],
      action: { label: 'Open Analytics', url: `${this.env.webAppUrl}/analytics?period=custom&from=${range.from}&to=${range.to}` },
      secondary: { label: 'Stop these emails', url: `${this.env.webAppUrl}/account#reports` },
    });
    return {
      to: user.email,
      subject: withoutControls(`Your ${OFTEN[s.frequency]} ${name}, ${period}`),
      text,
      html,
      ...(file.content && {
        attachments: [{ filename: `${name.replace(/ /g, '-')}-${range.from}-to-${range.to}.${s.format.toLowerCase()}`, content: file.content, contentType: s.format === 'PDF' ? PDF : XLSX }],
      }),
    };
  }

  private async file(user: AuthUser, { report, format }: ReportSchedule, range: Range): Promise<{ content: Buffer; why?: undefined } | { content?: undefined; why: string }> {
    const pdf = format === 'PDF';
    try {
      const q = { ...range, report: report === 'REIMBURSEMENTS' ? ('reimbursements' as const) : ('expenses' as const) };
      const content =
        report === 'SUMMARY'
          ? await (pdf ? this.reports.summaryPdf(user, range) : this.reports.summaryXlsx(user, range))
          : await (pdf ? this.reports.registerPdf(user, q) : this.reports.registerXlsx(user, q));
      return content.length <= MAX_ATTACHMENT ? { content } : { why: 'The file is too large for email. You can download it on the Analytics page.' };
    } catch (e) {
      // Too many claims: trying again would not help.
      if (e instanceof BadRequestException) return { why: e.message };
      throw e;
    }
  }
}

const after = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000);
