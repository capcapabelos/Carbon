// app/layout.tsx
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import Script from 'next/script'; // ¡Sigue siendo necesario!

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
        
        {/* ✨ SCRIPT CORREGIDO: Usando el dominio directo de la CDN ✨ */}
        <Script
          src="https://cdn.shopify.com/app-bridge/app-bridge.js" // URL correcta y simplificada
          strategy="beforeInteractive" 
        />

        {/* Los Providers (que contienen Clerk, DarkMode, etc.) envuelven todo el contenido */}
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}