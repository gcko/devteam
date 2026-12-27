import type { ReactNode } from 'react';

export const metadata = { title: 'devteam hub' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
