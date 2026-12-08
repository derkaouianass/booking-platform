export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/booking',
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
};

/** Fail fast instead of running production with development secrets. */
if (config.isProduction) {
  for (const key of ['JWT_SECRET', 'OTP_PEPPER', 'DATABASE_URL'] as const) {
    if (!process.env[key]) throw new Error(`${key} must be set in production`);
  }
}
