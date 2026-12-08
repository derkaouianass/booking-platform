/** Turns common local-setup database errors into an actionable message. */
export function explainDatabaseError(err: any, databaseUrl: string): string | null {
  let target = databaseUrl;
  try {
    const u = new URL(databaseUrl);
    target = `${u.username}@${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {}
  const code = err?.code ?? err?.errors?.[0]?.code;
  if (code === '28P01') {
    return `Database login failed for ${target}.\n` +
      `- Using Docker? Run "pnpm db:up" and keep the default DATABASE_URL (port 5433).\n` +
      `- Using your own PostgreSQL? Put its real user/password in DATABASE_URL inside .env.`;
  }
  if (code === 'ECONNREFUSED') {
    return `Cannot reach PostgreSQL at ${target}. Start it with "pnpm db:up" (Docker Desktop must be running), ` +
      `or set DATABASE_URL in .env to your own PostgreSQL.`;
  }
  if (code === '3D000') {
    return `Database does not exist (${target}). Create it, or use "pnpm db:up" which creates it for you.`;
  }
  return null;
}
