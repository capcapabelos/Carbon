'use client';

import { useEffect } from 'react';
import { ClerkProvider } from '@clerk/nextjs';
import { DarkModeProvider, useDarkMode } from '@/context/DarkModeContext';

function BodyThemeManager({ children }: { children: React.ReactNode }) {
  const { darkMode } = useDarkMode();

  useEffect(() => {
    // Aplicamos el tema al elemento raíz para mejor compatibilidad con CSS
    if (darkMode) {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    // Ya no necesitas pasar la key manualmente si está en tu .env.local
    <ClerkProvider>
      <DarkModeProvider>
        <BodyThemeManager>
          {children}
        </BodyThemeManager>
      </DarkModeProvider>
    </ClerkProvider>
  );
}