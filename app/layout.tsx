import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import Script from 'next/script';
import { Toaster } from 'sonner'; // 1. Importamos el componente de Sonner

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
        
        {/* SCRIPT DE SHOPIFY */}
        <Script
          src="https://cdn.shopify.com/app-bridge/app-bridge.js"
          strategy="beforeInteractive" 
        />

        {/* 2. Añadimos el Toaster. 
            'richColors' habilita los colores verde/rojo para éxito/error.
            'closeButton' permite al usuario cerrar el toast manualmente.
            'position' define dónde aparecerá (puedes usar top-right, bottom-right, etc.)
        */}
        <Toaster richColors closeButton position="top-right" expand={true} />

        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}