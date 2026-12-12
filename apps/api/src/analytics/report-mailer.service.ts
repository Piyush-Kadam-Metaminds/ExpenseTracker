import { BadRequestException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ReportFrequency, ReportKind, ReportSchedule, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, todayIn } from '../common/dates';
import { Job } from '../common/job';
import { APP_ENV, AppEnv } from '../config/env';
import { Mail, MailService } from '../notifications/mail.service';
import { renderEmail } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, asTenant } from '../prisma/tenant-context';
import { PDF, XLSX } from './file-types';
import { dayText, withoutControls } from './report';
import { ReportsService } from './reports.service';
import { latestSending, nextSending, periodBefore } from './schedule-dates';
import { Range } from './slice';
import { ReportTurns } from './turns';

/** Reports go out from this hour in the company's time zone. */
const SEND_FROM_HOUR = 7;
/** How long to wait after each failed attempt. The last attempt has no wait: the report is given up. */
const WAITS = [15, 60, 240, 720];
/** One attempt takes far less, so after this long the instance that made it must have stopped. */
const ATTEMPT_MINUTES = 15;
/** Many mail servers refuse more than this once it is encoded, which adds a third. */
const MAX_ATTACHMENT = 10 * 1024 * 1024;

const NAME: Record<ReportKind, string> = { SUMMARY: 'spend summary', EXPENSES: 'expense register', REIMBURSEMENTS: 'reimbursement register' };
const OFTEN: Record<ReportFrequency, string> = { WEEKLY: 'weekly', MONTHLY: 'monthly' };

interface Company {
  id: string;
  name: string;
  timezone: string;
}

/** Nodemailer's codes for one refused address or message. Every other mail error concerns the server itself. */
const ONE_MESSAGE = ['EENVELOPE', 'EMESSAGE'];
/** The mail server could not be reached or refused us, so there is no use in trying other messages now. */
class NoMailServer extends Error {}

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
    const companies = await asSystem(() => this.prisma.tenant.findMany({ where: { emailReports: { some: {} } }, select: { id: true, name: true, timezone: true } }));
    for (const company of companies) {
      try {
        await asTenant(company.id, () => this.sendDue(company, now));
      } catch (e) {
        this.logger.error(`Sending reports for company ${company.id} stopped: ${String(e)}`);
        if (e instanceof NoMailServer) return;
      }
    }
  }

  private async sendDue(company: Company, now: Date) {
    const today = todayIn(company.timezone, now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: company.timezone }).format(now));
    const due = await this.prisma.reportSchedule.findMany({
      where: {
        tenantId: company.id,
        nextOn: { [hour >= SEND_FROM_HOUR ? 'lte' : 'lt']: fromDateString(today) },
        user: { status: UserStatus.ACTIVE },
        OR: [{ tryAfter: null }, { tryAfter: { lte: now } }],
      },
      orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }],
    });
    for (const schedule of due) await this.attempt(company, schedule, today, now);
  }

  private async attempt(company: Company, s: ReportSchedule, today: string, now: Date) {
    const started = Date.now();
    const tries = s.tries + 1;
    const { count } = await this.prisma.reportSchedule.updateMany({
      where: { id: s.id, tenantId: company.id, nextOn: s.nextOn, tries: s.tries },
      data: { tries, tryAfter: after(now, ATTEMPT_MINUTES) },
    });
    if (count === 0) return;

    // After a long stop only the latest period is sent, not every one that was missed.
    const sendingDate = latestSending(s.frequency, today);
    const mine = { id: s.id, tenantId: company.id, nextOn: s.nextOn, tries };
    const done = { nextOn: fromDateString(nextSending(s.frequency, sendingDate)), tries: 0, tryAfter: null };
    try {
      const mail = await this.compose(company, s, periodBefore(s.frequency, sendingDate));
      if (mail) await this.deliver(mail);
      await this.prisma.reportSchedule.updateMany({ where: mine, data: { ...done, ...(mail && { sentAt: now, missedOn: null }) } });
    } catch (e) {
      const wait = WAITS[tries - 1];
      const took = (Date.now() - started) / 60_000;
      this.logger.error(`Report ${s.id} could not be sent (attempt ${tries}${wait === undefined ? ', given up' : ''}): ${String(e)}`);
      await this.prisma.reportSchedule.updateMany({
        where: mine,
        data: wait === undefined ? { ...done, missedOn: fromDateString(sendingDate) } : { tryAfter: after(now, took + wait) },
      });
      if (e instanceof NoMailServer) throw e;
    }
  }

  private async deliver(mail: Mail) {
    try {
      await this.mail.deliver(mail);
    } catch (e) {
      throw ONE_MESSAGE.includes((e as { code?: string }).code ?? '') ? e : new NoMailServer(String(e));
    }
  }

  /** The mail with its report, or nothing if the person has left meanwhile. */
  private async compose(company: Company, s: ReportSchedule, range: Range): Promise<Mail | undefined> {
    const giveBack = await this.turns.take(s.userId);
    try {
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
        secondary: { label: 'Stop or change these emails', url: `${this.env.webAppUrl}/account#reports` },
      });
      const extension = s.format.toLowerCase();
      return {
        to: user.email,
        subject: withoutControls(`Your ${OFTEN[s.frequency]} ${name}, ${period}`),
        text,
        html,
        ...(file.content && {
          attachments: [{ filename: `${name.replace(/ /g, '-')}-${range.from}-to-${range.to}.${extension}`, content: file.content, contentType: s.format === 'PDF' ? PDF : XLSX }],
        }),
      };
    } finally {
      giveBack();
    }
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
