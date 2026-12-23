import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'HOOD PRO — Music Production Studio',
  description: 'A multitrack music production studio for recording, mixing and exporting audio.',
  applicationName: 'HOOD PRO',
  appleWebApp: { capable: true, title: 'HOOD PRO', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#0b0c12',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
