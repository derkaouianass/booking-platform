import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { config, loadedEnvFile } from './config.js';
import { explainDatabaseError } from './shared/database/explain-error.js';
import { migrate } from './shared/database/migrate.js';

async function main() {
  if (loadedEnvFile) console.log(`Loaded environment from ${loadedEnvFile}`);
  if (process.env.MIGRATE_ON_START !== 'false') await migrate();
  const app = configureApp(await NestFactory.create(AppModule));
  await app.listen(config.port);
  console.log(`API listening on http://localhost:${config.port}  (health: /health)`);
}

main().catch((err) => {
  const hint = explainDatabaseError(err, config.databaseUrl);
  console.error(hint ? `\n${hint}\n` : err);
  process.exit(1);
});
