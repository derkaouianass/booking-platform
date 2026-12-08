import { fetchPublicPage } from '@/lib/api';

/** One installable app per shop: "Add to home screen" opens straight on that shop's booking page. */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const res = await fetchPublicPage(slug);
  if (!res.ok) return new Response('Not found', { status: 404 });
  const manifest = {
    name: res.page.tenant.name,
    short_name: res.page.tenant.name.slice(0, 12),
    start_url: `/${slug}`,
    scope: `/${slug}`,
    display: 'standalone',
    dir: 'rtl',
    lang: 'ar',
    background_color: '#f6f7f9',
    theme_color: '#0f766e',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  return Response.json(manifest, { headers: { 'Content-Type': 'application/manifest+json' } });
}
