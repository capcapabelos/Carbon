'use client';

import { useEffect } from 'react';
import { ClerkProvider } from '@clerk/nextjs';
import { LanguageProvider } from '@/context/LanguageContext';
import { DarkModeProvider, useDarkMode } from '@/context/DarkModeContext';
import LanguageSetter from './LanguageSetter';

function BodyThemeManager({ children }: { children: React.ReactNode }) {
  const { darkMode } = useDarkMode();

  useEffect(() => {
    if (darkMode) {
      document.body.setAttribute('data-theme', 'dark');
    } else {
      document.body.removeAttribute('data-theme');
    }
  }, [darkMode]);

  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider
      publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY}
      // @ts-expect-error: __clerk_domain no está tipado pero sí soportado
      __clerk_domain="storelyai.com"
    >
      <LanguageProvider>
        <DarkModeProvider>
          <BodyThemeManager>
            <LanguageSetter>
              {children}
            </LanguageSetter>
          </BodyThemeManager>
        </DarkModeProvider>
      </LanguageProvider>
    </ClerkProvider>
  );
}
