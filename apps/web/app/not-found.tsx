import { dictionaries } from '@/lib/i18n';

export default function NotFound() {
  const t = dictionaries.ar;
  return (
    <main className="page">
      <section className="card center">
        <h1>{t.notFoundTitle}</h1>
        <p className="muted">{t.notFoundText}</p>
      </section>
    </main>
  );
}
