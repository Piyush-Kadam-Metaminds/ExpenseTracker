/** Reads and validates the API's environment once at startup, so a bad config fails fast. */
export interface AppEnv {
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  port: number;
  receiptStorageDir: string;
  webAppUrl: string;
  isProduction: boolean;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const missing = ['DATABASE_URL', 'JWT_SECRET'].filter((k) => !source[k]);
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
    port: Number(source.PORT ?? 3001),
    receiptStorageDir: source.RECEIPT_STORAGE_DIR ?? 'storage/receipts',
    webAppUrl: (source.WEB_APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    isProduction: source.NODE_ENV === 'production',
  };
}

export const APP_ENV = Symbol('APP_ENV');
