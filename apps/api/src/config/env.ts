import { createECDH } from 'node:crypto';
/** Reads and validates the API's environment once at startup, so a bad config fails fast. */
export interface AppEnv {
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  /** Encrypts bank details and authenticator app keys. Losing it means everyone sets both up again. */
  bankDetailsKey: Buffer;
  port: number;
  receiptStorageDir: string;
  /** How many servers stand between this API and the proxy that first sees the browser. 1 is the web app. */
  trustedProxies: number;
  webAppUrl: string;
  /** Who can register a company: anyone, only the first company on this installation, or nobody. */
  registration: 'open' | 'first' | 'closed';
  isProduction: boolean;
  /** smtp sends through smtpUrl; log prints mail to the console; memory keeps it for tests. */
  mailTransport: 'smtp' | 'log' | 'memory';
  smtpUrl?: string;
  mailFrom: string;
  /** Keys for notifications on people's devices; without them the feature is off. */
  push?: PushEnv;
  /** How often to look for approvals that need a reminder or escalation; 0 turns it off. */
  approvalCheckMinutes: number;
  /** How often to look for reports to email; 0 turns it off. */
  reportCheckMinutes: number;
  /** A service that speaks like https://api.frankfurter.dev/v2. Without one, people enter converted amounts themselves. */
  ratesUrl?: string;
  /** Reading receipts with Claude. Without it, people fill in claims themselves. */
  receiptReading?: ReceiptReadingEnv;
  /** Apps registered with Google and Microsoft for signing in. Each provider is off without its pair. */
  sso: { google?: SsoClient; microsoft?: SsoClient };
}

export interface SsoClient {
  clientId: string;
  clientSecret: string;
}

export interface ReceiptReadingEnv {
  model: string;
  /** anthropic sends receipts to the Claude API; memory answers from `ReceiptReaderService.replies`, for tests. */
  transport: 'anthropic' | 'memory';
}

export interface PushEnv {
  publicKey: string;
  privateKey: string;
  /** How push services can reach whoever runs this installation: an https or mailto address. */
  subject: string;
  /** web really sends; memory keeps messages for tests. */
  transport: 'web' | 'memory';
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
    trustedProxies: proxies(source),
    webAppUrl: (source.WEB_APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    registration: registration(source),
    isProduction: source.NODE_ENV === 'production',
    mailTransport: mailTransport(source),
    smtpUrl: source.SMTP_URL,
    mailFrom: source.MAIL_FROM ?? 'IT Expense Tracker <no-reply@expense-tracker.local>',
    push: pushEnv(source),
    approvalCheckMinutes: minutes(source, 'APPROVAL_CHECK_MINUTES'),
    reportCheckMinutes: minutes(source, 'REPORT_CHECK_MINUTES'),
    ratesUrl: ratesUrl(source),
    receiptReading: receiptReading(source),
    sso: { google: ssoClient(source, 'GOOGLE'), microsoft: ssoClient(source, 'MICROSOFT') },
  };
}

function ratesUrl(source: NodeJS.ProcessEnv): string | undefined {
  const value = source.EXCHANGE_RATES_URL;
  if (!value) return undefined;
  if (!/^https?:\/\/[^\s?#]+$/.test(value)) throw new Error('EXCHANGE_RATES_URL must be an http(s) address without ? or #');
  return value.replace(/\/+$/, '');
}

function ssoClient(source: NodeJS.ProcessEnv, name: 'GOOGLE' | 'MICROSOFT'): SsoClient | undefined {
  const clientId = source[`${name}_CLIENT_ID`];
  const clientSecret = source[`${name}_CLIENT_SECRET`];
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret) throw new Error(`${name}_CLIENT_ID and ${name}_CLIENT_SECRET go together`);
  if (!/^[\w.-]{8,200}$/.test(clientId)) throw new Error(`${name}_CLIENT_ID does not look like a client ID`);
  return { clientId, clientSecret };
}

function receiptReading(source: NodeJS.ProcessEnv): ReceiptReadingEnv | undefined {
  const transport = source.RECEIPT_READING || 'off';
  if (transport === 'off') return undefined;
  if (transport !== 'anthropic' && transport !== 'memory') throw new Error('RECEIPT_READING must be off, anthropic or memory');
  if (transport === 'anthropic' && !source.ANTHROPIC_API_KEY) throw new Error('RECEIPT_READING=anthropic needs ANTHROPIC_API_KEY');
  const model = source.RECEIPT_READING_MODEL || 'claude-opus-5-5';
  if (!/^[a-z0-9][a-z0-9.-]{2,63}$/.test(model)) throw new Error('RECEIPT_READING_MODEL must be a model name such as claude-opus-5-5');
  return { model, transport };
}

function registration(source: NodeJS.ProcessEnv): AppEnv['registration'] {
  const value = source.COMPANY_REGISTRATION || 'open';
  if (value !== 'open' && value !== 'first' && value !== 'closed') throw new Error('COMPANY_REGISTRATION must be open, first or closed');
  return value;
}

function proxies(source: NodeJS.ProcessEnv): number {
  const value = source.TRUSTED_PROXIES || '1';
  if (!/^\d$/.test(value)) throw new Error('TRUSTED_PROXIES must be a whole number from 0 to 9');
  return Number(value);
}

function encryptionKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('BANK_DETAILS_KEY must be 32 random bytes in base64. Generate one with: openssl rand -base64 32');
  return key;
}

function isKeyPair(publicKey = '', privateKey = ''): boolean {
  // Without = at the end, which web-push refuses.
  if (!/^[\w-]{87}$/.test(publicKey) || !/^[\w-]{43}$/.test(privateKey)) return false;
  const ecdh = createECDH('prime256v1');
  try {
    ecdh.setPrivateKey(privateKey, 'base64url');
  } catch {
    return false;
  }
  return ecdh.getPublicKey('base64url') === publicKey;
}

function pushEnv(source: NodeJS.ProcessEnv): PushEnv | undefined {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = source;
  if (!publicKey && !privateKey) return undefined;
  if (!isKeyPair(publicKey, privateKey)) {
    throw new Error('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be a pair. Generate one with: npx web-push generate-vapid-keys');
  }
  if (!subject || !/^(https:\/\/|mailto:)\S+$/.test(subject)) throw new Error('VAPID_SUBJECT must be an https:// or mailto: address');
  const transport = source.PUSH_TRANSPORT ?? 'web';
  if (transport !== 'web' && transport !== 'memory') throw new Error('PUSH_TRANSPORT must be web or memory');
  return { publicKey: publicKey!, privateKey: privateKey!, subject, transport };
}

function minutes(source: NodeJS.ProcessEnv, name: string): number {
  const n = source[name] ? Number(source[name]) : 15;
  // A day at most: longer would overflow the timer or miss deadlines.
  if (!Number.isFinite(n) || n < 0 || n > 1440) throw new Error(`${name} must be a number from 0 to 1440`);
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
