import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuthUser } from '../common/auth-user';
import { EMAIL_CODE_COOLDOWN_SECONDS, EMAIL_CODE_TTL_MINUTES, LOCKOUT_MINUTES, MAX_WRONG_CODES, RECOVERED_MINUTES, RECOVERY_CODES, sha256Hex, STEP_TTL_MINUTES } from '../common/security';
import { matchTotp, randomBase32 } from '../common/totp';
import { needsTwoSteps, StepMethod } from '../common/two-step';
import { ownedBy, Vault } from '../common/vault';
import { MailService } from '../notifications/mail.service';
import { renderEmail } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';

const ISSUER = 'IT Expense Tracker';
const ago = (ms: number) => new Date(Date.now() - ms);
export const LOCKED = `Too many wrong codes. Try again in ${LOCKOUT_MINUTES} minutes.`;

type Result = 'right' | 'wrong' | 'used';

interface Person {
  id: string;
  tenantId: string;
  name: string;
  email: string;
}

/**
 * The second step of signing in: codes from an authenticator app, or by email for finance and
 * admins without one, and recovery codes for a lost phone. Runs before sign-in too, where the
 * caller has checked the password and runs it with asSystem().
 */
@Injectable()
export class TwoStepService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: Vault,
    private readonly mail: MailService,
  ) {}

  /** Gets ready for a code after the right password: emails one, unless the last is still fresh. */
  async begin(user: Person, method: StepMethod): Promise<void> {
    await this.assertNotLocked(user);
    if (method === 'EMAIL') await this.emailCode(user);
  }

  async assertNotLocked(user: Person): Promise<void> {
    const row = await this.row(user);
    if (row.lockedUntil && row.lockedUntil > new Date()) throw new BadRequestException(LOCKED);
  }

  /** False when the last code was sent less than a minute ago. That one still works. */
  async emailCode(user: Person): Promise<boolean> {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const claimed = await this.prisma.twoStep.updateMany({
      where: { userId: user.id, OR: [{ codeSentAt: null }, { codeSentAt: { lt: ago(EMAIL_CODE_COOLDOWN_SECONDS * 1000) } }] },
      data: { codeHash: this.hash(user, code), codeSentAt: new Date(), codeExpiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60_000) },
    });
    if (claimed.count === 0) return false;
    // It can reach someone who never signed up: anyone can register with any address. So it takes
    // nothing from the person who did, not even a name, and does not say that there is an account.
    await this.tell({ email: user.email }, 'Your sign-in code', [
      `Your code is ${code}. It works once, for ${EMAIL_CODE_TTL_MINUTES} minutes.`,
      'Nobody from your company or from us will ever ask you for it. If you did not ask for this code, you can ignore it. But if you do use IT Expense Tracker, someone else has your password or your work account: change your password, and tell your admin.',
    ]);
    return true;
  }

  /**
   * Accepts one code or fails. Each try is taken before the check, as for passwords, so parallel
   * requests cannot guess more than MAX_WRONG_CODES times. Only a right code gives the tries back.
   * Taking the last try also sets the lock, so nothing that happens in between can leave someone
   * without tries and without an end to it.
   */
  async check(user: Person, method: StepMethod, input: string): Promise<{ recovered: boolean }> {
    await this.row(user);
    const mine = { userId: user.id };
    await this.prisma.twoStep.updateMany({ where: { ...mine, lockedUntil: { lte: new Date() } }, data: { wrongCodes: 0, lockedUntil: null } });
    const take = async (wrongCodes: Prisma.IntFilter | number, lock?: Date) =>
      (await this.prisma.twoStep.updateMany({ where: { ...mine, lockedUntil: null, wrongCodes }, data: { wrongCodes: { increment: 1 }, lockedUntil: lock } })).count === 1;
    const early = await take({ lt: MAX_WRONG_CODES - 1 });
    const last = !early && (await take(MAX_WRONG_CODES - 1, new Date(Date.now() + LOCKOUT_MINUTES * 60_000)));
    if (!early && !last) throw new BadRequestException(LOCKED);

    const code = input.replace(/[\s-]/g, '').toUpperCase();
    const result = method === 'EMAIL' ? await this.useEmailCode(user, code) : code.length === 6 ? await this.useAppCode(user, code) : await this.useRecoveryCode(user, code);
    if (result === 'right') return { recovered: method === 'APP' && code.length !== 6 };
    if (!last) {
      if (result === 'used') throw new BadRequestException('That code was used already. Wait until your app shows the next one.');
      throw new BadRequestException(method === 'EMAIL' ? 'That code is not right or has run out. Use the code from the newest email.' : 'That code is not right. Enter the one your app shows now.');
    }
    await this.tell({ email: user.email }, 'Someone tried to sign in to your account', [
      `Someone entered the right password, then ${MAX_WRONG_CODES} wrong codes. Signing in is blocked for ${LOCKOUT_MINUTES} minutes.`,
      'If you use IT Expense Tracker and it was not you, someone else knows your password: change it now.',
    ]);
    throw new BadRequestException(LOCKED);
  }

  async status(actor: AuthUser) {
    const row = await this.prisma.twoStep.findFirst({ where: { userId: actor.id, tenantId: actor.tenantId }, select: { appSecret: true, recoveryCodes: true } });
    return { app: !!row?.appSecret, asksCode: !!row?.appSecret && !actor.recovered, required: needsTwoSteps(actor.roles), recoveryCodesLeft: row?.recoveryCodes.length ?? 0 };
  }

  /**
   * Before any change here, on top of the password: whoever has an app must prove they still do.
   * Not right after signing in with a recovery code. That was the proof, and it may have been the last.
   */
  async confirmCurrent(actor: AuthUser, code: string | undefined): Promise<void> {
    if (!(await this.status(actor)).asksCode) return;
    if (!code) throw new BadRequestException('Enter a code from your authenticator app, or a recovery code');
    await this.check(actor, 'APP', code);
  }

  /** A new key for an app. It counts only once a code from the app has shown that it arrived. */
  async offerApp(actor: AuthUser) {
    const secret = randomBase32(32);
    await this.row(actor);
    await this.prisma.twoStep.updateMany({
      where: { userId: actor.id, tenantId: actor.tenantId },
      data: { newSecret: this.vault.seal(ownedBy.authenticator(actor.tenantId, actor.id), { secret }), newSecretAt: new Date(), newTries: 0 },
    });
    const label = `${ISSUER}:${actor.email}`;
    return { secret, uri: `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}` };
  }

  /** Turns the app on and gives the recovery codes, which are shown only this once. */
  async acceptApp(actor: AuthUser, code: string): Promise<string[]> {
    const over = new BadRequestException('This key has run out. Start again.');
    const mine = { userId: actor.id, tenantId: actor.tenantId };
    const row = await this.row(actor);
    const secret = row.newSecret && row.newSecretAt && row.newSecretAt > ago(STEP_TTL_MINUTES * 60_000) ? this.secretIn(actor, row.newSecret) : null;
    if (!secret) throw over;
    // This asks for no password, so a stolen session must not be able to guess its way in.
    const tried = await this.prisma.twoStep.updateMany({ where: { ...mine, newSecret: row.newSecret, newTries: { lt: MAX_WRONG_CODES } }, data: { newTries: { increment: 1 } } });
    if (tried.count === 0) throw over;
    const counter = matchTotp(secret, code.replace(/\s/g, ''));
    if (counter === null) throw new BadRequestException("That code is not right. Enter the one your app shows now, and check that your phone's clock is set automatically.");
    const codes = recoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.twoStep.updateMany({
        where: { ...mine, newSecret: row.newSecret },
        data: { appSecret: row.newSecret, newSecret: null, newSecretAt: null, lastCounter: counter, recoveryCodes: codes.map((c) => hashRecovery(c)), codeHash: null, changedAt: new Date() },
      });
      if (res.count !== 1) throw over;
      await this.forgetDevices(tx, actor);
    });
    await this.tell(actor, 'Your authenticator app is set up', ['From now on, signing in needs a code from your authenticator app. Other devices have been signed out.', 'If it was not you, tell your admin now.']);
    return codes;
  }

  async renewRecoveryCodes(actor: AuthUser): Promise<string[]> {
    const codes = recoveryCodes();
    const res = await this.prisma.twoStep.updateMany({ where: { userId: actor.id, tenantId: actor.tenantId, appSecret: { not: null } }, data: { recoveryCodes: codes.map((c) => hashRecovery(c)) } });
    if (res.count !== 1) throw new BadRequestException('Set up an authenticator app first');
    await this.tell(actor, 'New recovery codes', ['Your account has new recovery codes. The old ones no longer work.', 'If it was not you, tell your admin now.']);
    return codes;
  }

  async removeApp(actor: AuthUser): Promise<void> {
    await this.prisma.$transaction((tx) => this.forgetApp(tx, actor));
    await this.tell(actor, 'Your authenticator app was removed', [
      needsTwoSteps(actor.roles) ? 'Signing in now needs a code that we email to you.' : 'Signing in now needs only your password.',
      'If it was not you, tell your admin now.',
    ]);
  }

  /** For someone who lost their phone and recovery codes. Ends their sessions, and approving from the lost phone. */
  async reset(actor: AuthUser, id: string): Promise<void> {
    const user = await this.prisma.user.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true, tenantId: true, name: true, email: true, roles: true, twoStep: { select: { appSecret: true } } } });
    if (!user) throw new NotFoundException('Employee not found');
    if (id === actor.id) throw new BadRequestException('Change your own sign-in on your account page');
    if (!user.twoStep?.appSecret) throw new BadRequestException('This person has no authenticator app');
    await this.prisma.$transaction((tx) => this.forgetApp(tx, user));
    await this.tell(user, 'Your authenticator app was removed', [
      `${actor.name} removed the authenticator app from your account, and signed you out everywhere. ${needsTwoSteps(user.roles) ? 'Signing in now needs a code that we email to you.' : 'Signing in now needs only your password.'}`,
      'You can set up an app again on your account page. If you did not ask for this, tell your company now.',
    ]);
  }

  private async forgetApp(tx: Prisma.TransactionClient, user: { id: string; tenantId: string }): Promise<void> {
    await this.forgetDevices(tx, user);
    await tx.twoStep.updateMany({
      where: { userId: user.id, tenantId: user.tenantId },
      data: { appSecret: null, newSecret: null, newSecretAt: null, recoveryCodes: [], wrongCodes: 0, lockedUntil: null, changedAt: new Date() },
    });
  }

  /** Signing out everywhere includes approving from a notification, which needs no sign-in. */
  private async forgetDevices(tx: Prisma.TransactionClient, user: { id: string; tenantId: string }): Promise<void> {
    await tx.pushDevice.deleteMany({ where: { tenantId: user.tenantId, userId: user.id } });
  }

  private async useEmailCode(user: Person, code: string): Promise<Result> {
    const res = await this.prisma.twoStep.updateMany({
      where: { userId: user.id, codeHash: this.hash(user, code), codeExpiresAt: { gt: new Date() } },
      data: { codeHash: null, codeSentAt: null, wrongCodes: 0, lockedUntil: null },
    });
    return res.count === 1 ? 'right' : 'wrong';
  }

  private async useAppCode(user: Person, code: string): Promise<Result> {
    const row = await this.prisma.twoStep.findUnique({ where: { userId: user.id } });
    const secret = row?.appSecret && this.secretIn(user, row.appSecret);
    const counter = secret ? matchTotp(secret, code, row.lastCounter) : null;
    if (counter === null) return secret && matchTotp(secret, code) !== null ? 'used' : 'wrong';
    // Compared again in the update, so the same code in two requests works once.
    const res = await this.prisma.twoStep.updateMany({ where: { userId: user.id, appSecret: row!.appSecret, lastCounter: { lt: counter } }, data: { lastCounter: counter, wrongCodes: 0, lockedUntil: null } });
    return res.count === 1 ? 'right' : 'used';
  }

  private async useRecoveryCode(user: Person, code: string): Promise<Result> {
    const row = await this.prisma.twoStep.findUnique({ where: { userId: user.id } });
    const hash = hashRecovery(code);
    if (!row?.recoveryCodes.includes(hash)) return 'wrong';
    const left = row.recoveryCodes.filter((h) => h !== hash);
    const res = await this.prisma.twoStep.updateMany({ where: { userId: user.id, recoveryCodes: { equals: row.recoveryCodes } }, data: { recoveryCodes: left, wrongCodes: 0, lockedUntil: null } });
    if (res.count !== 1) return 'wrong';
    await this.tell(user, 'A recovery code was used', [`Someone used one of your recovery codes. ${left.length === 0 ? 'None are' : `${left.length} ${left.length === 1 ? 'is' : 'are'}`} left. If you lost your phone, set up the app on a new one now: for ${RECOVERED_MINUTES} minutes after signing in with a recovery code, your account page asks only for your password.`, 'If it was not you, change your password and tell your admin now.']);
    return 'right';
  }

  private secretIn(user: { id: string; tenantId: string }, sealed: string): string | null {
    return this.vault.open<{ secret: string }>(ownedBy.authenticator(user.tenantId, user.id), sealed)?.secret ?? null;
  }

  /** Keyed, because a plain hash of six digits is found by trying them all. */
  private hash(user: { id: string }, code: string): string {
    return this.vault.fingerprint(`sign-in-code:${user.id}:${code}`);
  }

  private async row(user: { id: string; tenantId: string }) {
    await this.prisma.twoStep.createMany({ data: [{ userId: user.id, tenantId: user.tenantId }], skipDuplicates: true });
    return this.prisma.twoStep.findUniqueOrThrow({ where: { userId: user.id } });
  }

  private tell(user: { email: string; name?: string }, subject: string, lines: string[]): Promise<void> {
    return this.mail.send({ to: user.email, subject, ...renderEmail({ heading: subject, lines: user.name ? [`Hi ${user.name},`, ...lines] : lines }) });
  }
}

/** 80 random bits each, so a plain hash is enough and they outlive a lost encryption key. */
const recoveryCodes = () => Array.from({ length: RECOVERY_CODES }, () => randomBase32(16).replace(/(.{4})(?=.)/g, '$1-'));
const hashRecovery = (code: string) => sha256Hex(code.replace(/-/g, ''));
