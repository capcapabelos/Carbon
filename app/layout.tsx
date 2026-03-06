import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import { Toaster } from 'sonner';

const inter = Inter({ subsets: ['latin'] });

export const metadata = {
  title: 'Node',
  description: 'Plataforma de gestion de datos',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning> 
      {/* suppressHydrationWarning ayuda cuando cambias temas (dark/light) al cargar */}
      <body className={inter.className}>
        <Toaster
          richColors
          closeButton
          position="top-right"
          expand={true}
          visibleToasts={6}
          toastOptions={{
            style: {
              zIndex: 99999,
              borderRadius: '12px',
            },
          }}
        />
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}