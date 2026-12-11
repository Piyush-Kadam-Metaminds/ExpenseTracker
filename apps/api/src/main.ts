import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { APP_ENV, AppEnv } from './config/env';
import { setupApp } from './setup-app';

async function bootstrap() {
  // No CORS: the web app reaches the API through its own origin (Next.js rewrites /api/*).
  const app = await NestFactory.create(AppModule);
  setupApp(app);
  const env = app.get<AppEnv>(APP_ENV);
  await app.listen(env.port);
}

void bootstrap();
