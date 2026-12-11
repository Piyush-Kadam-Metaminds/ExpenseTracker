import { INestApplication, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { runWithDbContext } from './prisma/tenant-context';

/** Shared by main.ts and the e2e tests, so tests run the same pipes and middleware as production. */
export function setupApp(app: INestApplication): void {
  app.use(helmet());
  app.use(cookieParser());
  // Each request gets its own database context; the auth guard fills in the tenant.
  app.use((_req: unknown, _res: unknown, next: () => void) => runWithDbContext(next));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.enableShutdownHooks();
}
