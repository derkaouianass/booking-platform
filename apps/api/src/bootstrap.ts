import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Shared app configuration for main.ts and e2e tests. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  return app;
}
