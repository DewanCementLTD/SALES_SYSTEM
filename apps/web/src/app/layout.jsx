import { Inter } from 'next/font/google';
import { Providers } from './providers';
import { THEME_SCRIPT } from '@/lib/theme-script';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata = {
  title: { default: 'DCL Sales', template: '%s · DCL Sales' },
  description: 'Dewan Cement Limited — Sales & Dispatch',
  robots: { index: false, follow: false },
};

export const viewport = { themeColor: '#092747' };

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* applies the saved light / dark choice before the first paint */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
