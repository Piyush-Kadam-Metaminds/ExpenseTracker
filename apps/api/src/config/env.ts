/** Reads and validates the API's environment once at startup, so a bad config fails fast. */
export interface AppEnv {
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  /** Encrypts bank details. Losing it means everyone enters them again. */
  bankDetailsKey: Buffer;
  port: number;
  receiptStorageDir: string;
  webAppUrl: string;
  isProduction: boolean;
  /** smtp sends through smtpUrl; log prints mail to the console; memory keeps it for tests. */
  mailTransport: 'smtp' | 'log' | 'memory';
  smtpUrl?: string;
  mailFrom: string;
  /** How often to look for approvals that need a reminder or escalation; 0 turns it off. */
  approvalCheckMinutes: number;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const missing = ['DATABASE_URL', 'JWT_SECRET', 'BANK_DETAILS_KEY'].filter((k) => !source[k]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  const jwtSecret = source.JWT_SECRET as string;
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
  return {
    databaseUrl: source.DATABASE_URL as string,
    jwtSecret,
    jwtExpiresIn: source.JWT_EXPIRES_IN ?? '8h',
    bankDetailsKey: encryptionKey(source.BANK_DETAILS_KEY as string),
    port: Number(source.PORT ?? 3001),
    receiptStorageDir: source.RECEIPT_STORAGE_DIR ?? 'storage/receipts',
    webAppUrl: (source.WEB_APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    isProduction: source.NODE_ENV === 'production',
    mailTransport: mailTransport(source),
    smtpUrl: source.SMTP_URL,
    mailFrom: source.MAIL_FROM ?? 'IT Expense Tracker <no-reply@expense-tracker.local>',
    approvalCheckMinutes: minutes(source.APPROVAL_CHECK_MINUTES, 15),
  };
}

function encryptionKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('BANK_DETAILS_KEY must be 32 random bytes in base64. Generate one with: openssl rand -base64 32');
  return key;
}

function minutes(value: string | undefined, fallback: number): number {
  const n = value === undefined || value === '' ? fallback : Number(value);
  // A day at most: longer would overflow the timer or miss deadlines.
  if (!Number.isFinite(n) || n < 0 || n > 1440) throw new Error('APPROVAL_CHECK_MINUTES must be a number from 0 to 1440');
  return n;
}

function mailTransport(source: NodeJS.ProcessEnv): AppEnv['mailTransport'] {
  const value = source.MAIL_TRANSPORT ?? (source.SMTP_URL ? 'smtp' : 'log');
  if (value !== 'smtp' && value !== 'log' && value !== 'memory') {
    throw new Error('MAIL_TRANSPORT must be smtp, log or memory');
  }
  if (value === 'smtp' && !source.SMTP_URL) throw new Error('MAIL_TRANSPORT=smtp needs SMTP_URL');
  // The log transport prints reset and invite links, so it is for development only.
  if (source.NODE_ENV === 'production' && value !== 'smtp') throw new Error('Production needs SMTP_URL to send email');
  return value;
}

export const APP_ENV = Symbol('APP_ENV');
