import Link from 'next/link';
import { BRAND_NAME } from '@/lib/i18n';

/** Landing page. Every "احجز عبر ..." footer on a free booking page links here. */
export default function Home() {
  return (
    <main className="page">
      <section className="card center">
        <h1>{BRAND_NAME}</h1>
        <p className="lead">رابط حجز خاص بمحلك. زبائنك يحجزون في دقيقة دون اتصال، ويصلهم تذكير على واتساب.</p>
        <p className="muted">للحلاقين والعيادات والمدربين.</p>
        <Link className="btn primary" href="/dashboard">أنشئ صفحة الحجز لمحلك مجانا</Link>
        <Link className="btn" href="/salon-demo">جرب صفحة الحجز التجريبية</Link>
      </section>
    </main>
  );
}
