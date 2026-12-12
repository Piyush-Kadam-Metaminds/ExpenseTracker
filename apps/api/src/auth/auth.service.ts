import { BadRequestException, ConflictException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { answersFor } from '../budgets/budget-usage';
import { AuthUser, JwtPayload } from '../common/auth-user';
import {
  assertPasswordPolicy,
  hashPassword,
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGINS,
  newToken,
  RESET_COOLDOWN_SECONDS,
  RESET_TTL_MINUTES,
  sha256Hex,
  verifyPassword,
} from '../common/security';
import { delegatorsCoveredBy } from '../delegations/active-delegations';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem } from '../prisma/tenant-context';
import {
  AcceptInviteDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  isSupportedTimezone,
  LoginDto,
  RegisterCompanyDto,
  ResetPasswordDto,
} from './auth.dto';
import { APP_ENV, AppEnv } from '../config/env';
import { MailService } from '../notifications/mail.service';
import { renderEmail } from '../notifications/templates';
import { DEFAULT_CATEGORIES } from './default-categories';

// Compared against when the email is unknown, so a miss costs the same time as a wrong password.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password-for-timing'));

export const LOGIN_FAILED = `Email or password is incorrect. After ${MAX_FAILED_LOGINS} failed attempts the account is locked for ${LOCKOUT_MINUTES} minutes.`;

export interface SessionResult {
  token: string;
  userId: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** Creates a company, its first admin and the default categories in one transaction. */
  // Runs before anyone is signed in, so it looks across tenants.
  registerCompany(dto: RegisterCompanyDto): Promise<SessionResult> {
    return asSystem(() => this.registerCompanyUnscoped(dto));
  }

  private async registerCompanyUnscoped(dto: RegisterCompanyDto): Promise<SessionResult> {
    assertPasswordPolicy(dto.password);
    if (dto.timezone && !isSupportedTimezone(dto.timezone)) {
      throw new BadRequestException('Unknown timezone');
    }
    const passwordHash = await hashPassword(dto.password);

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: {
            name: dto.companyName,
            legalName: dto.legalName,
            gstin: dto.gstin,
            baseCurrency: dto.baseCurrency ?? 'INR',
            fiscalYearStartMonth: dto.fiscalYearStartMonth ?? 4,
            timezone: dto.timezone ?? 'Asia/Kolkata',
          },
        });
        await tx.expenseCategory.createMany({
          data: DEFAULT_CATEGORIES.map((c) => ({ ...c, tenantId: tenant.id })),
        });
        return tx.user.create({
          data: {
            tenantId: tenant.id,
            name: dto.adminName,
            email: dto.email,
            passwordHash,
            roles: [Role.ADMIN, Role.FINANCE, Role.EMPLOYEE],
            status: UserStatus.ACTIVE,
          },
        });
      });
      return { token: await this.sign(user.id, user.tenantId), userId: user.id };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('An account with this email already exists');
      }
      throw e;
    }
  }

  /**
   * Each attempt first reserves one of the allowed tries with an atomic update, so parallel
   * requests cannot run more than MAX_FAILED_LOGINS password checks before the account locks.
   * Every failure, including a locked account or unknown email, gets the same message.
   */
  // Runs before anyone is signed in, so it looks across tenants.
  login(dto: LoginDto): Promise<SessionResult> {
    return asSystem(() => this.loginUnscoped(dto));
  }

  private async loginUnscoped(dto: LoginDto): Promise<SessionResult> {
    const invalid = new UnauthorizedException(LOGIN_FAILED);
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !user.passwordHash) {
      await verifyPassword(dto.password, await getDummyHash());
      throw invalid;
    }

    if (!(await this.reserveTry(user.id))) {
      await verifyPassword(dto.password, await getDummyHash());
      throw invalid;
    }

    if (!(await verifyPassword(dto.password, user.passwordHash))) {
      await this.lockIfOutOfTries(user.id);
      throw invalid;
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    if (user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('This account is not active');
    }
    return { token: await this.sign(user.id, user.tenantId), userId: user.id };
  }

  /** Sets the password for an invited employee and activates the account. The token works once. */
  // Runs before anyone is signed in, so it looks across tenants.
  acceptInvite(dto: AcceptInviteDto): Promise<SessionResult> {
    return asSystem(() => this.acceptInviteUnscoped(dto));
  }

  private async acceptInviteUnscoped(dto: AcceptInviteDto): Promise<SessionResult> {
    assertPasswordPolicy(dto.password);
    const user = await this.prisma.user.findUnique({ where: { inviteTokenHash: sha256Hex(dto.token) } });
    if (
      !user ||
      user.status !== UserStatus.INVITED ||
      !user.inviteExpiresAt ||
      user.inviteExpiresAt < new Date()
    ) {
      throw new BadRequestException('This invite link is invalid or has expired. Ask your admin for a new one.');
    }
    const passwordHash = await hashPassword(dto.password);
    const updated = await this.prisma.user.updateMany({
      where: { id: user.id, status: UserStatus.INVITED, inviteTokenHash: user.inviteTokenHash },
      data: { passwordHash, status: UserStatus.ACTIVE, inviteTokenHash: null, inviteExpiresAt: null },
    });
    if (updated.count !== 1) {
      throw new BadRequestException('This invite link has already been used');
    }
    return { token: await this.sign(user.id, user.tenantId), userId: user.id };
  }

  async me(userId: string, tenantId: string) {
    const user = await this.prisma.user.findFirstOrThrow({
      where: { id: userId, tenantId },
      select: {
        id: true,
        name: true,
        email: true,
        roles: true,
        designation: true,
        department: { select: { id: true, name: true } },
        manager: { select: { id: true, name: true } },
        tenant: { select: { id: true, name: true, baseCurrency: true, timezone: true, fiscalYearStartMonth: true } },
      },
    });
    const actor = { ...user, tenantId };
    return { ...user, approves: await this.approves(actor), seesBudgets: await this.seesBudgets(actor), needsBankDetails: await this.needsBankDetails(actor) };
  }

  /** The company pays by bank file and this person, who can file claims, has not said where to pay them. */
  private async needsBankDetails(user: AuthUser): Promise<boolean> {
    if (user.roles.every((r) => r === Role.AUDITOR)) return false;
    if ((await this.prisma.bankFileSetup.count({ where: { tenantId: user.tenantId } })) === 0) return false;
    return (await this.prisma.bankAccount.count({ where: { tenantId: user.tenantId, userId: user.id } })) === 0;
  }

  /** Whether the Budgets page is of use to this person: by role, or because they answer for a budget. */
  private async seesBudgets(user: AuthUser): Promise<boolean> {
    if (user.roles.some((r) => r !== Role.EMPLOYEE)) return true;
    return (await this.prisma.budget.count({ where: { tenantId: user.tenantId, OR: answersFor(user.id) } })) > 0;
  }

  /** Whether the Approvals page is of use to this person: by role, by covering someone, or by a claim waiting on them. */
  private async approves(user: AuthUser): Promise<boolean> {
    if (user.roles.some((r) => r === Role.MANAGER || r === Role.ADMIN || r === Role.FINANCE)) return true;
    if ((await delegatorsCoveredBy(this.prisma, user)).length > 0) return true;
    const waiting = await this.prisma.expense.count({ where: { tenantId: user.tenantId, approverId: user.id, status: ExpenseStatus.SUBMITTED } });
    return waiting > 0;
  }

  /**
   * Emails a reset link when the address belongs to an active account. The caller is answered
   * before any lookup runs, so neither the reply nor its timing reveals who has an account.
   * One email per account per minute.
   */
  forgotPassword(dto: ForgotPasswordDto): void {
    this.lastReset = asSystem(() => this.sendResetLink(dto)).catch((e: unknown) => this.logger.error(`Password reset failed: ${String(e)}`));
  }

  /** The most recent background reset, so tests can wait for it. */
  lastReset: Promise<void> = Promise.resolve();

  private async sendResetLink(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || user.status !== UserStatus.ACTIVE || !user.passwordHash) return;
    const reset = newToken();
    const cooldownStart = new Date(Date.now() - RESET_COOLDOWN_SECONDS * 1000);
    const claimed = await this.prisma.user.updateMany({
      where: { id: user.id, OR: [{ resetRequestedAt: null }, { resetRequestedAt: { lt: cooldownStart } }] },
      data: {
        resetTokenHash: reset.hash,
        resetExpiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
        resetRequestedAt: new Date(),
      },
    });
    if (claimed.count === 0) return;
    const { text, html } = renderEmail({
      heading: 'Reset your IT Expense Tracker password',
      lines: [
        `Hi ${user.name},`,
        `Someone asked to reset the password for ${user.email}. The link works once and expires in ${RESET_TTL_MINUTES} minutes.`,
        'If it was not you, ignore this email: your password stays the same.',
      ],
      action: { label: 'Choose a new password', url: `${this.env.webAppUrl}/reset-password?token=${encodeURIComponent(reset.token)}` },
    });
    await this.mail.send({ to: user.email, subject: 'Reset your IT Expense Tracker password', text, html });
  }

  /** Sets a new password from a reset link. The link works once; every older session ends. */
  // Runs before anyone is signed in, so it looks across tenants.
  resetPassword(dto: ResetPasswordDto): Promise<void> {
    return asSystem(() => this.resetPasswordUnscoped(dto));
  }

  private async resetPasswordUnscoped(dto: ResetPasswordDto): Promise<void> {
    assertPasswordPolicy(dto.password);
    const invalid = new BadRequestException('This reset link is invalid or has expired. Ask for a new one.');
    const tokenHash = sha256Hex(dto.token);
    const user = await this.prisma.user.findUnique({ where: { resetTokenHash: tokenHash } });
    if (!user || user.status !== UserStatus.ACTIVE || !user.resetExpiresAt || user.resetExpiresAt < new Date()) {
      throw invalid;
    }
    const passwordHash = await hashPassword(dto.password);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.user.updateMany({
        where: { id: user.id, resetTokenHash: tokenHash, status: UserStatus.ACTIVE },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          resetTokenHash: null,
          resetExpiresAt: null,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      if (res.count !== 1) throw invalid;
      await this.forgetDevices(tx, user);
    });
  }

  /** Changes the signed-in user's password. Other sessions end; the caller gets a fresh one. */
  async changePassword(userId: string, tenantId: string, dto: ChangePasswordDto): Promise<SessionResult> {
    const user = await this.confirmPassword(userId, tenantId, dto.currentPassword);
    assertPasswordPolicy(dto.newPassword);
    if (await verifyPassword(dto.newPassword, user.passwordHash)) {
      throw new BadRequestException('Choose a password different from your current one');
    }
    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          resetTokenHash: null,
          resetExpiresAt: null,
          failedLoginCount: 0,
        },
      });
      await this.forgetDevices(tx, user);
    });
    return { token: await this.sign(user.id, user.tenantId), userId: user.id };
  }

  /** A new password also turns notifications off on every device: a lost phone must not keep receiving claims to approve. */
  private async forgetDevices(tx: Prisma.TransactionClient, user: { id: string; tenantId: string }): Promise<void> {
    await tx.pushDevice.deleteMany({ where: { tenantId: user.tenantId, userId: user.id } });
  }

  /** Takes one of the allowed password tries before the slow check runs. False when none are left. */
  private async reserveTry(userId: string): Promise<boolean> {
    // A lock that has run out starts a fresh set of tries.
    await this.prisma.user.updateMany({
      where: { id: userId, lockedUntil: { lte: new Date() } },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    const reserved = await this.prisma.user.updateMany({
      where: { id: userId, lockedUntil: null, failedLoginCount: { lt: MAX_FAILED_LOGINS } },
      data: { failedLoginCount: { increment: 1 } },
    });
    return reserved.count > 0;
  }

  private async lockIfOutOfTries(userId: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id: userId, lockedUntil: null, failedLoginCount: { gte: MAX_FAILED_LOGINS } },
      data: { lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000) },
    });
  }

  /**
   * Asks for the password again before a sensitive change. It shares sign-in's tries, reserved
   * the same way, so a stolen session cannot guess the password without limit.
   */
  async confirmPassword(userId: string, tenantId: string, password: string) {
    const user = await this.prisma.user.findFirstOrThrow({ where: { id: userId, tenantId } });
    if (!(await this.reserveTry(user.id))) {
      throw new BadRequestException(`Too many wrong attempts. Try again in ${LOCKOUT_MINUTES} minutes.`);
    }
    if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      await this.lockIfOutOfTries(user.id);
      throw new BadRequestException('Your current password is incorrect');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    return { ...user, passwordHash: user.passwordHash };
  }

  private sign(userId: string, tenantId: string): Promise<string> {
    const payload: JwtPayload = { sub: userId, tid: tenantId };
    return this.jwt.signAsync(payload);
  }
}
