'use client';

import { useEffect } from 'react';
import { ClerkProvider } from '@clerk/nextjs';
import { DarkModeProvider, useDarkMode } from '@/context/DarkModeContext';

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
    <ClerkProvider publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY}>
      <DarkModeProvider>
        <BodyThemeManager>
          {children}
        </BodyThemeManager>
      </DarkModeProvider>
    </ClerkProvider>
  );
}