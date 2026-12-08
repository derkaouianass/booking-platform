import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { config } from './config.js';
import { migrate } from './shared/database/migrate.js';

async function main() {
  if (process.env.MIGRATE_ON_START !== 'false') await migrate();
  const app = configureApp(await NestFactory.create(AppModule));
  await app.listen(config.port);
  console.log(`API listening on :${config.port}`);
}
await main();
