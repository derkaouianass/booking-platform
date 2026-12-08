import type { PublicPage } from './types';

/** Where the Next.js server reaches the API. The browser goes through the /api rewrite instead. */
export const API_URL = process.env.API_URL || 'http://localhost:3000';

export type PageResult = { ok: true; page: PublicPage } | { ok: false; reason: 'not-found' | 'unavailable' };

/** Server side: public data for app.com/<slug>. */
export async function fetchPublicPage(slug: string): Promise<PageResult> {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return { ok: false, reason: 'not-found' };
  try {
    const res = await fetch(`${API_URL}/v1/public/tenants/${slug}`, { cache: 'no-store' });
    if (res.status === 404) return { ok: false, reason: 'not-found' };
    if (!res.ok) return { ok: false, reason: 'unavailable' };
    return { ok: true, page: (await res.json()) as PublicPage };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export class ApiError extends Error {
  constructor(public status: number, public code: string | undefined, message: string) { super(message); }
}

/** Browser side: same-origin call, proxied to the API by next.config.ts (no CORS needed). */
export async function apiCall<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? 'GET', headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'network');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.code, typeof data?.message === 'string' ? data.message : '');
  return data as T;
}
