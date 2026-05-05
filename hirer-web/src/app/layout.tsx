import type { Metadata } from 'next';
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
          /* Prevent copy/paste and text selection on all screens */
          * {
            -webkit-user-select: none;
            -moz-user-select: none;
            -ms-user-select: none;
            user-select: none;
          }
          /* Allow selection only in form inputs */
          input, textarea, [contenteditable] {
            -webkit-user-select: text;
            -moz-user-select: text;
            -ms-user-select: text;
            user-select: text;
          }
        `}</style>
      </head>
      <body className="bg-gray-50 text-gray-900 antialiased" style={{ margin: 0, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
