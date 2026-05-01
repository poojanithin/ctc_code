import type { Metadata } from 'next';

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
      <body style={{ margin: 0, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#111827', backgroundColor: '#f9fafb' }}>
        {children}
      </body>
    </html>
  );
}
