import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { hkdfSync } from 'node:crypto';
import { answersFor } from '../budgets/budget-usage';
import { AuthUser, issuedBefore, JwtPayload } from '../common/auth-user';
import {
  assertPasswordPolicy,
  hashPassword,
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGINS,
  newToken,
  RESET_COOLDOWN_SECONDS,
  RESET_TTL_MINUTES,
  sha256Hex,
  STEP_TTL_MINUTES,
  verifyPassword,
} from '../common/security';
import { StepMethod, stepFor } from '../common/two-step';
import { delegatorsCoveredBy } from '../delegations/active-delegations';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, setRequestActor } from '../prisma/tenant-context';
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
import { createDefaultCategories } from '../org/default-categories';
import { MailService } from '../notifications/mail.service';
import { renderEmail } from '../notifications/templates';
import { TwoStepService } from './two-step.service';

// Compared against when the email is unknown, so a miss costs the same time as a wrong password.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword('not-a-real-password-for-timing'));

export const LOGIN_FAILED = `Email or password is incorrect. After ${MAX_FAILED_LOGINS} failed attempts the account is locked for ${LOCKOUT_MINUTES} minutes.`;

/** A session, or with `step` a token that only lets its holder enter that code. */
export interface SignIn {
  token: string;
  userId: string;
  step?: StepMethod;
}

const REGISTRATION_CLOSED = 'New companies cannot register here. Ask the person who runs this app';
const STEP_OVER = 'Too much time has passed, or your sign-in changed. Enter your password again.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly stepSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly twoStep: TwoStepService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {
    // Its own key, so the token between the two steps can never pass for a session, nor the other way round.
    this.stepSecret = Buffer.from(hkdfSync('sha256', env.jwtSecret, '', 'sign-in-step', 32)).toString('hex');
  }

  /** Creates a company, its first admin and the default categories in one transaction. */
  // Runs before anyone is signed in, so it looks across tenants.
  registerCompany(dto: RegisterCompanyDto): Promise<SignIn> {
    return asSystem(() => this.registerCompanyUnscoped(dto));
  }

  /** Whether the sign-in page offers to register a company. */
  registrationOpen(): Promise<boolean> {
    return asSystem(() => this.canRegister(this.prisma));
  }

  private async canRegister(db: Pick<Prisma.TransactionClient, 'tenant'>): Promise<boolean> {
    if (this.env.registration === 'first') return (await db.tenant.findFirst({ select: { id: true } })) === null;
    return this.env.registration === 'open';
  }

  private async registerCompanyUnscoped(dto: RegisterCompanyDto): Promise<SignIn> {
    // Before the costly part, and again below.
    if (!(await this.canRegister(this.prisma))) throw new ForbiddenException(REGISTRATION_CLOSED);
    assertPasswordPolicy(dto.password);
    if (dto.timezone && !isSupportedTimezone(dto.timezone)) {
      throw new BadRequestException('Unknown timezone');
    }
    const passwordHash = await hashPassword(dto.password);

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        if (this.env.registration === 'first') {
          // Two at the same moment: the second waits here, and then finds the first.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('first company'))`;
          if (!(await this.canRegister(tx))) throw new ForbiddenException(REGISTRATION_CLOSED);
        }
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
        await createDefaultCategories(tx, tenant);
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
      return await this.enter(user);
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
  login(dto: LoginDto): Promise<SignIn> {
    return asSystem(() => this.loginUnscoped(dto));
  }

  private async loginUnscoped(dto: LoginDto): Promise<SignIn> {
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
    return this.enter(user);
  }

  /** Sets the password for an invited employee and activates the account. The token works once. */
  // Runs before anyone is signed in, so it looks across tenants.
  acceptInvite(dto: AcceptInviteDto): Promise<SignIn> {
    return asSystem(() => this.acceptInviteUnscoped(dto));
  }

  private async acceptInviteUnscoped(dto: AcceptInviteDto): Promise<SignIn> {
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
    return this.enter({ ...user, passwordHash });
  }

  /**
   * Google or Microsoft vouched for this person, from where their company allows (see SsoService). Accepts a
   * pending invite on the way, as setting a password would. Runs inside asSystem.
   */
  async enterFromProvider(userId: string): Promise<SignIn | 'inactive'> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.status === UserStatus.DEACTIVATED) return 'inactive';
    if (user.status === UserStatus.INVITED) {
      if (!user.inviteExpiresAt || user.inviteExpiresAt < new Date()) return 'inactive';
      const accepted = await this.prisma.user.updateMany({
        where: { id: user.id, status: UserStatus.INVITED },
        data: { status: UserStatus.ACTIVE, inviteTokenHash: null, inviteExpiresAt: null },
      });
      if (accepted.count !== 1) return 'inactive';
    }
    return this.enter(user);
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
        tenant: { select: { id: true, name: true, baseCurrency: true, timezone: true, fiscalYearStartMonth: true, setupDoneAt: true } },
      },
    });
    const actor = { ...user, tenantId };
    const { setupDoneAt, ...tenant } = user.tenant;
    const needsSetup = !setupDoneAt && user.roles.includes(Role.ADMIN);
    return { ...user, tenant, needsSetup, approves: await this.approves(actor), seesBudgets: await this.seesBudgets(actor), needsBankDetails: await this.needsBankDetails(actor) };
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
  async changePassword(actor: AuthUser, dto: ChangePasswordDto): Promise<SignIn> {
    const user = await this.confirmPassword(actor.id, actor.tenantId, dto.currentPassword);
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
    return { token: await this.sign(user, actor.secondStep === true), userId: user.id };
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

  sign(user: { id: string; tenantId: string }, secondStep: boolean, recovered = false): Promise<string> {
    const payload: JwtPayload = { sub: user.id, tid: user.tenantId, ...(secondStep && { mfa: true }), ...(recovered && { rec: true }) };
    return this.jwt.signAsync(payload);
  }

  /** They have proved who they are. Until here the audit log says nobody was signed in. */
  private async startSession(user: { id: string; tenantId: string }, secondStep: boolean, recovered = false): Promise<SignIn> {
    setRequestActor(user.id);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastSignInAt: new Date() } });
    return { token: await this.sign(user, secondStep, recovered), userId: user.id };
  }

  /** The password, invite or registration was right. Starts a session, or the second step. */
  private async enter(user: { id: string; tenantId: string; passwordHash: string | null }): Promise<SignIn> {
    const person = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { twoStep: true } });
    // Checking a password takes a moment, in which it can be changed to lock out whoever is signing in.
    if (person.passwordHash !== user.passwordHash) throw new UnauthorizedException(STEP_OVER);
    const step = stepFor(person);
    if (!step) return this.startSession(user, false);
    await this.twoStep.begin(person, step);
    return { token: await this.jwt.signAsync({ sub: user.id, tid: user.tenantId }, { secret: this.stepSecret, expiresIn: `${STEP_TTL_MINUTES}m` }), userId: user.id, step };
  }

  // These run before anyone is signed in, so they look across tenants.
  pendingStep(token: string | undefined) {
    return asSystem(async () => {
      const { user, step } = await this.waiting(token);
      return { step, email: user.email };
    });
  }

  finishStep(token: string | undefined, code: string): Promise<SignIn> {
    return asSystem(async () => {
      const { user, step } = await this.waiting(token);
      const { recovered } = await this.twoStep.check(user, step, code);
      return this.startSession(user, true, recovered);
    });
  }

  resendCode(token: string | undefined): Promise<void> {
    return asSystem(async () => {
      const { user, step } = await this.waiting(token);
      if (step !== 'EMAIL') throw new BadRequestException('Enter the code from your authenticator app');
      await this.twoStep.assertNotLocked(user);
      if (!(await this.twoStep.emailCode(user))) throw new BadRequestException('We sent you a code less than a minute ago. Wait a moment before asking for another.');
    });
  }

  /** Whoever holds this token has entered the right password, and nothing has changed since. */
  private async waiting(token: string | undefined) {
    const over = new UnauthorizedException(STEP_OVER);
    if (!token) throw over;
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token, { secret: this.stepSecret });
    } catch {
      throw over;
    }
    const user = await this.prisma.user.findFirst({ where: { id: payload.sub, tenantId: payload.tid }, include: { twoStep: true } });
    if (!user || user.status !== UserStatus.ACTIVE || issuedBefore(payload, user.passwordChangedAt) || issuedBefore(payload, user.twoStep?.changedAt)) throw over;
    const step = stepFor(user);
    // They left finance in the meantime: the password alone will do, so they enter it again.
    if (!step) throw over;
    return { user, step };
  }
}
