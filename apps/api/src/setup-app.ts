import { INestApplication, ValidationError, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { Express, Request } from 'express';
import helmet from 'helmet';
import { isIP } from 'node:net';
import { APP_ENV, AppEnv } from './config/env';
import { runWithDbContext } from './prisma/tenant-context';

/**
 * Nest puts the path before messages about nested fields. That suits "gst.cgst must be a number"
 * and tells which item of a list is meant, but not a sentence of our own: "gst.That is not …".
 */
class AppValidationPipe extends ValidationPipe {
  protected override prependConstraintsWithParentProp(parentPath: string, error: ValidationError): ValidationError {
    const named = super.prependConstraintsWithParentProp(parentPath, error);
    if (parentPath.split('.').some((part) => /^\d+$/.test(part))) return named;
    const own = Object.entries(error.constraints ?? {}).filter(([, message]) => /^[A-Z]/.test(message));
    return { ...named, constraints: { ...named.constraints, ...Object.fromEntries(own) } };
  }
}

/** The caller's address for the audit log. A proxy may pass on anything, so only a real address is kept. */
function addressOf(req: Request): string {
  const ip = (req.ip ?? '').replace(/^::ffff:(?=\d+\.)/, '').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
  return isIP(ip) ? ip : 'unknown';
}

/** Shared by main.ts and the e2e tests, so tests run the same pipes and middleware as production. */
export function setupApp(app: INestApplication): void {
  (app.getHttpAdapter().getInstance() as Express).set('trust proxy', app.get<AppEnv>(APP_ENV).trustedProxies);
  app.use(helmet());
  app.use(cookieParser());
  // Each request gets its own database context; the auth guard fills in the tenant.
  app.use((req: Request, _res: unknown, next: () => void) => runWithDbContext(next, addressOf(req)));
  app.useGlobalPipes(
    new AppValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.enableShutdownHooks();
}
