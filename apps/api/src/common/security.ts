import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const INVITE_TTL_DAYS = 7;
export const RESET_TTL_MINUTES = 60;
/** How long the Approve link in an email works. */
export const APPROVAL_LINK_DAYS = 3;
/** One reset email per account per this many seconds, so the form cannot be used to flood an inbox. */
export const RESET_COOLDOWN_SECONDS = 60;
/** How long someone has to enter the second step after their password. */
export const STEP_TTL_MINUTES = 15;
export const EMAIL_CODE_TTL_MINUTES = 10;
export const EMAIL_CODE_COOLDOWN_SECONDS = 60;
export const MAX_WRONG_CODES = 5;
export const RECOVERY_CODES = 10;
/** How long after signing in with a recovery code the app can be replaced with the password alone. */
export const RECOVERED_MINUTES = 15;
const BCRYPT_COST = 12;

export function assertPasswordPolicy(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new BadRequestException(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  // bcrypt reads only the first 72 bytes; refuse longer input rather than silently truncating it.
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new BadRequestException('Password must be at most 72 bytes');
  }
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/** Random URL-safe token; only its SHA-256 hash is stored. */
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256Hex(token) };
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
