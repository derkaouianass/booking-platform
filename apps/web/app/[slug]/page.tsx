import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchPublicPage } from '@/lib/api';
import { dictionaries, pickLang } from '@/lib/i18n';
import BookingFlow from './booking-flow';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const res = await fetchPublicPage(slug);
  if (!res.ok) return {};
  return {
    title: `${dictionaries.ar.bookAt} ${res.page.tenant.name}`,
    manifest: `/${slug}/manifest.webmanifest`,
  };
}

export default async function BookingPage({ params, searchParams }: Props) {
  const [{ slug }, { lang: rawLang }] = await Promise.all([params, searchParams]);
  const lang = pickLang(rawLang);
  const res = await fetchPublicPage(slug);
  if (!res.ok && res.reason === 'not-found') notFound();
  if (!res.ok) {
    return (
      <main className="page" dir={dictionaries[lang].dir} lang={lang}>
        <section className="card center"><p>{dictionaries[lang].apiDown}</p></section>
      </main>
    );
  }
  return <BookingFlow page={res.page} lang={lang} />;
}
