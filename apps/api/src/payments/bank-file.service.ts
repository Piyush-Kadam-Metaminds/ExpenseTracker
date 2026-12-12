import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PayoutMode, Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { BankAccountDto } from '../bank-details/bank-details.dto';
import { BankDetails } from '../bank-details/bank-details.service';
import { AuthUser } from '../common/auth-user';
import { toDateString, todayIn } from '../common/dates';
import { ownedBy, Vault } from '../common/vault';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { BankFileField, BankFileLayout, BankFilePayment, DEFAULT_LAYOUT, renderBankFile, REQUIRED_FIELDS } from './bank-file';
import { SaveSetupDto } from './bank-file.dto';

type Tx = Prisma.TransactionClient;
type CompanyAccount = Pick<BankAccountDto, 'accountNumber' | 'ifsc'>;

const FIELD_LABEL: Record<BankFileField, string> = {
  NAME: 'account holder name',
  ACCOUNT_NUMBER: 'account number',
  IFSC: 'IFSC',
  AMOUNT: 'amount',
  MODE: 'payment mode',
  PAY_DATE: 'payment date',
  DEBIT_ACCOUNT: 'company account',
  REFERENCE: 'reference',
  NARRATION: 'narration',
  SERIAL: 'line number',
  EMPLOYEE_CODE: 'employee ID',
  EMAIL: 'email',
  TEXT: 'fixed text',
};

/** Would let one account stand in for everyone's: a run of digits as long as an account number, or an IFSC. */
function looksLikeAccount(text: string): boolean {
  const plain = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plain.replace(/[^0-9]/g, '').length >= 8 || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(plain);
}

/** The company's bank file layout, and the files made from it. */
@Injectable()
export class BankFileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: Vault,
    private readonly notifications: NotificationsService,
  ) {}

  async getSetup(actor: AuthUser) {
    const setup = await this.prisma.bankFileSetup.findFirst({
      where: { tenantId: actor.tenantId },
      include: { updatedBy: { select: { id: true, name: true } } },
    });
    const account = setup && this.companyAccount(actor.tenantId, setup.sealedAccount);
    return {
      saved: setup !== null,
      layout: setup ? layoutOf(setup) : DEFAULT_LAYOUT,
      account: account ? { ending: account.accountNumber.slice(-4), ifsc: account.ifsc } : null,
      updatedAt: setup?.updatedAt ?? null,
      updatedBy: setup?.updatedBy ?? null,
    };
  }

  async saveSetup(actor: AuthUser, dto: SaveSetupDto) {
    const { tenantId } = actor;
    this.assertLayout(dto.layout);
    const account = dto.account && { accountNumber: dto.account.accountNumber, ifsc: dto.account.ifsc };
    const sealedAccount = dto.account === undefined ? undefined : account ? this.vault.seal(ownedBy.company(tenantId), account) : null;
    const layout = JSON.parse(JSON.stringify(dto.layout)) as BankFileLayout;
    const notices = await this.prisma.$transaction(async (tx) => {
      const current = await tx.bankFileSetup.findFirst({ where: { tenantId } });
      const savedAccount = this.companyAccount(tenantId, current?.sealedAccount ?? null);
      const hasAccount = sealedAccount === undefined ? savedAccount !== null : sealedAccount !== null;
      if (!hasAccount && (dto.layout.modeText.sameBank || dto.layout.columns.some((c) => c.field === 'DEBIT_ACCOUNT'))) {
        throw new BadRequestException("This layout uses your company's account, so enter its account number and IFSC");
      }
      const layoutChanged = !current || !isDeepStrictEqual(current.layout, layout);
      const accountChanged = sealedAccount !== undefined && !isDeepStrictEqual(savedAccount, account);
      if (!layoutChanged && !accountChanged) return [];
      const data = { layout: layout as unknown as Prisma.InputJsonValue, sealedAccount, updatedById: actor.id };
      await tx.bankFileSetup.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
      // A layout decides which account the bank reads, so a change is never silent.
      return this.notifications.bankFileLayoutChanged(tx, actor, [
        ...(layoutChanged ? [`Columns now: ${layout.columns.map(describeColumn).join(', ')}.`] : []),
        ...(accountChanged ? [account ? `Company account now: ending ${account.accountNumber.slice(-4)}.` : 'The company account was removed.'] : []),
      ]);
    });
    void this.notifications.emailAll(notices);
    return this.getSetup(actor);
  }

  /** The layout filled with made-up people, to compare with the bank's sample. */
  preview(layout: BankFileLayout) {
    this.assertLayout(layout);
    const company = { accountNumber: '000111222333', ifsc: 'DEMO0000001' };
    const person = (n: number, holderName: string, ifsc: string, amount: string): BankFilePayment => ({
      payoutId: `${n}`.repeat(8),
      holderName,
      accountNumber: `00123456789${n}`,
      ifsc,
      amount: new Prisma.Decimal(amount),
      employeeCode: `E00${n}`,
      email: `person${n}@example.com`,
    });
    const payments = [person(1, 'Sample Person', 'ABCD0123456', '1250.5'), person(2, 'Same Bank Person', company.ifsc, '480')];
    return { content: renderBankFile({ layout, company, number: 12, mode: 'NEFT', payDate: '2026-04-09', payments }) };
  }

  /** Builds the file for a batch as it is now, or says why that is not possible. */
  async compose(tx: Tx, tenantId: string, batchId: string) {
    const batch = await tx.paymentBatch.findFirstOrThrow({
      where: { id: batchId, tenantId },
      include: {
        payouts: {
          include: { user: { select: { name: true, employeeCode: true, email: true, bankAccount: { select: { sealed: true } } } } },
          // By name then ID, so the same batch always gives the same file.
          orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
        },
      },
    });
    if (batch.mode !== PayoutMode.NEFT && batch.mode !== PayoutMode.IMPS) {
      throw new BadRequestException('Bank files are for batches paid by NEFT or IMPS. Change how this batch is paid first.');
    }
    if (batch.currency !== 'INR') throw new BadRequestException('NEFT and IMPS pay in INR only, so there is no bank file for this batch');
    const setup = await tx.bankFileSetup.findFirst({ where: { tenantId } });
    if (!setup) throw new ConflictException('An admin needs to set up the bank file layout first');
    const layout = layoutOf(setup);
    const company = this.companyAccount(tenantId, setup.sealedAccount);
    if (!company && (layout.modeText.sameBank || layout.columns.some((c) => c.field === 'DEBIT_ACCOUNT'))) {
      throw new ConflictException("An admin needs to enter the company's account in the bank file layout again");
    }

    const missing: string[] = [];
    const payments: BankFilePayment[] = [];
    for (const p of batch.payouts) {
      const details = p.user.bankAccount && this.vault.open<BankDetails>(ownedBy.person(tenantId, p.userId), p.user.bankAccount.sealed);
      if (details) payments.push({ payoutId: p.id, ...details, amount: p.amount, employeeCode: p.user.employeeCode, email: p.user.email });
      else missing.push(p.user.name);
    }
    if (missing.length > 0) {
      const names = missing.length > 5 ? `${missing.slice(0, 5).join(', ')} and ${missing.length - 5} more` : missing.join(', ');
      throw new ConflictException(`No bank details yet: ${names}. Ask them to add their account, or take them out of the batch.`);
    }
    const content = renderBankFile({ layout, company, number: batch.number, mode: batch.mode, payDate: toDateString(batch.payDate), payments });
    return {
      content,
      record: {
        people: payments.length,
        total: payments.reduce((acc, p) => acc.add(p.amount), new Prisma.Decimal(0)),
        fingerprint: this.vault.fingerprint(content),
        layout: setup.layout as Prisma.InputJsonValue,
        sealedAccount: setup.sealedAccount,
      },
    };
  }

  /** Banks refuse a payment date that has passed. */
  async assertPayDateAhead(tx: Tx, tenantId: string, payDate: Date) {
    const { timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    if (toDateString(payDate) < todayIn(timezone)) throw new ConflictException('The expected payment date has passed. Change it first.');
  }

  private companyAccount(tenantId: string, sealed: string | null): CompanyAccount | null {
    return sealed ? this.vault.open<CompanyAccount>(ownedBy.company(tenantId), sealed) : null;
  }

  private assertLayout(layout: BankFileLayout) {
    const missing = REQUIRED_FIELDS.filter((f) => !layout.columns.some((c) => c.field === f));
    if (missing.length > 0) throw new BadRequestException(`The layout needs a column for: ${missing.map((f) => FIELD_LABEL[f]).join(', ')}`);
    const texts = [...layout.columns.flatMap((c) => [c.heading, c.text ?? '']), ...Object.values(layout.modeText)];
    if (texts.some((t) => t.includes(layout.delimiter))) {
      throw new BadRequestException(`Headings, fixed text and mode codes cannot contain the separator (${layout.delimiter})`);
    }
    if (texts.some(looksLikeAccount)) {
      throw new BadRequestException('Headings, fixed text and mode codes cannot hold an account number or IFSC. For the account the money leaves from, use the company account column.');
    }
  }
}

const describeColumn = (c: BankFileLayout['columns'][number]) => `${FIELD_LABEL[c.field]}${c.text ? ` "${c.text}"` : ''}${c.heading ? ` (${c.heading})` : ''}`;

const layoutOf = (setup: { layout: Prisma.JsonValue }) => setup.layout as unknown as BankFileLayout;
