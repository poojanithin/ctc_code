import type { Metadata } from 'next';
import Providers from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'CutTheCrap — Hirer',
  description: 'Hire without the noise.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <style>{`
          * {
            -webkit-user-select: none;
            -moz-user-select: none;
            -ms-user-select: none;
            user-select: none;
          }
          input, textarea, select, [contenteditable] {
            -webkit-user-select: text;
            -moz-user-select: text;
            -ms-user-select: text;
            user-select: text;
          }
        `}</style>
      </head>
      <body className="font-figtree bg-[var(--bg-tertiary)] text-gray-900 antialiased" style={{ margin: 0 }}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
