import type { Metadata } from 'next';
import DashboardShell from './shell';

export const metadata: Metadata = {
  title: 'لوحة التحكم',
  robots: { index: false, follow: false },
};

/** Shop-owner dashboard. Everything below runs in the browser with the owner's session token. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
