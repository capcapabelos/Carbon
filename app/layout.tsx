import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import { Toaster } from 'sonner';
import type { Metadata } from 'next';
import { BRAND_NAME } from '@/lib/brand/wordmark';

const inter = Inter({ subsets: ['latin'] });

// Configuración completa de metadatos para optimizar el logo en la pestaña
export const metadata: Metadata = {
  // Sale de `wordmark.ts` para que el nombre de la pestaña no sea el único
  // sitio del producto donde la marca se quedó sin renombrar.
  title: BRAND_NAME,
  description: 'Plataforma de gestión de datos',
  icons: {
    // El SVG va PRIMERO: es la marca de verdad (la misma que el footer) y
    // escala sin pixelarse. Los PNG se quedan detrás como respaldo para los
    // navegadores que no aceptan favicon vectorial.
    icon: [
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
      {
        url: '/icon.png',
        sizes: '32x32',
        type: 'image/png',
      },
      {
        url: '/icon.png',
        sizes: '128x128',
        type: 'image/png',
      },
      {
        url: '/icon.png',
        sizes: '192x192',
        type: 'image/png',
      },
    ],
    shortcut: '/icon.svg',
    apple: [
      {
        url: '/icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning> 
      <body className={inter.className}>
        {/* Sistema de notificaciones optimizado */}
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
        
        {/* Providers envuelve la app (Clerk, Theme, QueryClient, etc.) */}
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}
