import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, Public_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
});

const publicSans = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-public',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Shopee Flash Sale Assistant',
  description:
    'Konsol kendali dan arsitektur Python + Rust + ADB untuk membantu persiapan dan eksekusi pembelian flash sale Shopee secara terawasi, terukur, dan patuh aturan.',
  openGraph: {
    title: 'Shopee Flash Sale Assistant',
    description:
      'Konsol kendali dan arsitektur Python + Rust + ADB untuk membantu persiapan dan eksekusi pembelian flash sale Shopee secara terawasi, terukur, dan patuh aturan.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Shopee Flash Sale Assistant',
    description:
      'Konsol kendali dan arsitektur Python + Rust + ADB untuk membantu persiapan dan eksekusi pembelian flash sale Shopee secara terawasi, terukur, dan patuh aturan.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="id"
      className={`${plusJakartaSans.variable} ${publicSans.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="font-sans bg-[#F8FAFC] text-slate-900 antialiased selection:bg-[#EE4D2D]/15 selection:text-[#EE4D2D]"
      >
        {children}
      </body>
    </html>
  );
}
