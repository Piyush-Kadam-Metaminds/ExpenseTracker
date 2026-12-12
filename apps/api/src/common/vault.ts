import { Inject, Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { APP_ENV, AppEnv } from '../config/env';

const VERSION = 'v1';

/**
 * Encrypts bank details before they reach the database (AES-256-GCM, key from BANK_DETAILS_KEY).
 * Each value is tied to its owner, so one person's sealed text copied onto another person's row
 * does not open.
 */
@Injectable()
export class Vault {
  private readonly logger = new Logger(Vault.name);

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  seal(owner: string, value: object): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.env.bankDetailsKey, iv);
    cipher.setAAD(Buffer.from(owner));
    const text = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [VERSION, ...[iv, cipher.getAuthTag(), text].map((b) => b.toString('base64url'))].join('.');
  }

  /** Null when it cannot be opened (wrong key or altered data): the same as having no details, so they can be entered again. */
  open<T extends object>(owner: string, sealed: string): T | null {
    try {
      const [version, iv, tag, text] = sealed.split('.');
      if (version !== VERSION) throw new Error(`unknown version ${version}`);
      const decipher = createDecipheriv('aes-256-gcm', this.env.bankDetailsKey, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(owner));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(text, 'base64url')), decipher.final()]).toString('utf8')) as T;
    } catch (e) {
      this.logger.error(`Bank details of ${owner} could not be opened: ${e instanceof Error ? e.message : 'unknown error'}`);
      return null;
    }
  }
}

/** Who a sealed value belongs to. */
export const ownedBy = {
  person: (tenantId: string, userId: string) => `person:${tenantId}:${userId}`,
  company: (tenantId: string) => `company:${tenantId}`,
};
