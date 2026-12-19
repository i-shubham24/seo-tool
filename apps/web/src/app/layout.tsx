import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SEO & GEO Intelligence Platform',
  description: 'Self-hosted multi-tenant SEO & AI Visibility agency platform',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F6F7F9] text-[#111827] antialiased">
        {children}
      </body>
    </html>
  );
}
