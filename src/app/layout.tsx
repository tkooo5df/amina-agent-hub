import type { Metadata } from 'next';
import { Cairo, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const cairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-cairo'
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jakarta'
});

export const metadata: Metadata = {
  title: 'Amina Agent Hub | GHAEXPLORE',
  description: 'Dedicated Vercel AI Agent Management Console, Model Quotas, Credits & Connected Platforms'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={`${cairo.variable} ${jakarta.variable}`}>
      <body className="font-sans antialiased bg-[var(--canvas-2)] text-[var(--ink)]">{children}</body>
    </html>
  );
}
