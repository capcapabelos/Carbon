import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import Script from 'next/script';
import { Toaster } from 'sonner';

const inter = Inter({ subsets: ['latin'] });

export const metadata = {
  title: 'StorelyAI Dashboard',
  description: 'Your AI-powered e-commerce assistant dashboard',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className={inter.className}>
        
        {/* SCRIPT DE SHOPIFY 
            Se mantiene beforeInteractive para asegurar que App Bridge esté listo 
            antes de que cargue el resto de la lógica del dashboard.
        */}
        <Script
          src="https://cdn.shopify.com/app-bridge/app-bridge.js"
          strategy="beforeInteractive" 
        />

        {/* CONFIGURACIÓN GLOBAL DE SONNER (Mejorada)
            - richColors: Da estilo semántico (verde para éxito, rojo para error).
            - closeButton: Permite cerrar el toast si bloquea algo importante.
            - expand: Muestra varios toasts de forma apilada y clara.
            - toastOptions: Forzamos el z-index a 99999 para que siempre sea visible
              sobre modales y elementos de Shopify.
        */}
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

        {/* PROVIDERS & CHILDREN
            Colocamos el Toaster FUERA de Providers para que su ciclo de vida sea
            independiente y no se vea afectado por cambios de contexto globales.
        */}
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}