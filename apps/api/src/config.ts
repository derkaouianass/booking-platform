import { existsSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Loads the first .env found (current folder, then the repository root).
 * Variables already set in the environment always win.
 */
function loadDotEnv() {
  const appRoot = join(import.meta.dirname, '..'); // apps/api (from src/ or dist/)
  for (const file of [resolve(process.cwd(), '.env'), join(appRoot, '..', '..', '.env')]) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return file;
    }
  }
  return null;
}
export const loadedEnvFile = loadDotEnv();

/** Local development default: Postgres from docker-compose, published on port 5433. */
const LOCAL_DATABASE_URL = 'postgres://booking:booking@localhost:5433/booking';

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? LOCAL_DATABASE_URL,
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  otpPepper: process.env.OTP_PEPPER ?? 'dev-only-pepper-change-me',
  /** Default market: Morocco. */
  defaultCountry: 'MA' as const,
  defaultTimezone: 'Africa/Casablanca',
  /** Granularity of bookable start times. */
  slotStepMinutes: 15,
  otpTtlSeconds: 300,
  otpMaxAttempts: 5,
  isProduction: process.env.NODE_ENV === 'production',

  messaging: {
    /** 'whatsapp' sends through WhatsApp Business Cloud API; 'console' only logs (development / closed pilot). */
    provider: (process.env.MESSAGING_PROVIDER ?? 'console') as 'whatsapp' | 'console',
    /** SMS fallback. 'none' disables it until a Moroccan SMS provider is wired in. */
    smsProvider: (process.env.SMS_PROVIDER ?? 'none') as 'none' | 'console',
    whatsapp: {
      apiVersion: process.env.WHATSAPP_API_VERSION ?? 'v27.0',
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
      accessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
      templates: {
        otp: process.env.WHATSAPP_TEMPLATE_OTP ?? 'otp_code',
        reminder_24h: process.env.WHATSAPP_TEMPLATE_REMINDER_24H ?? 'booking_reminder_24h',
        reminder_2h: process.env.WHATSAPP_TEMPLATE_REMINDER_2H ?? 'booking_reminder_2h',
      },
    },
  },

  /** How often the outbox relay and the reminder dispatcher poll. 0 disables polling (tests drive them by hand). */
  outboxPollMs: Number(process.env.OUTBOX_POLL_MS ?? 1000),
  reminderPollMs: Number(process.env.REMINDER_POLL_MS ?? 30_000),
};

/** Fail fast instead of running production with development secrets. */
if (config.isProduction) {
  for (const key of ['JWT_SECRET', 'OTP_PEPPER', 'DATABASE_URL'] as const) {
    if (!process.env[key]) throw new Error(`${key} must be set in production`);
  }
  if (config.messaging.provider === 'whatsapp') {
    for (const key of ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN'] as const) {
      if (!process.env[key]) throw new Error(`${key} must be set when MESSAGING_PROVIDER=whatsapp`);
    }
  } else if (process.env.MESSAGING_PROVIDER !== 'console') {
    throw new Error('Set MESSAGING_PROVIDER=whatsapp in production (or MESSAGING_PROVIDER=console only for a closed pilot)');
  }
}
