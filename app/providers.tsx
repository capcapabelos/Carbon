'use client';

import { useEffect, useState } from 'react';
import { ClerkProvider } from '@clerk/nextjs';
import { dark } from '@clerk/themes';
import { DarkModeProvider, useDarkMode } from '@/context/DarkModeContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';

// ─────────────────────────────────────────────────────────────────
// React Query — global defaults
// ─────────────────────────────────────────────────────────────────
//
// Factory lives outside the component so the defaults are defined
// once and read-only.  The QueryClient instance itself is created
// inside Providers via useState(() => …) to guarantee exactly one
// instance per browser tab (safe for React 18 strict-mode double-
// mount).

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Data is considered fresh for 5 s.  Within this window
        // React Query serves the cache without re-fetching.
        staleTime: 5_000,
        // Retry once on transient failure (network blip).
        retry: 1,
        // Disable — the notebook iframe frequently steals/returns
        // focus, which would cause unnecessary refetches.
        refetchOnWindowFocus: false,
      },
      mutations: {
        // Mutations are NOT retried — they may cause side-effects
        // (create model, publish version) that must not repeat.
        retry: 0,
      },
    },
  });
}

function BodyThemeManager({ children }: { children: React.ReactNode }) {
  const { darkMode } = useDarkMode();

  useEffect(() => {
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
  // useState ensures the QueryClient is created ONCE per tab and
  // never re-created on re-render.
  const [queryClient] = useState(() => makeQueryClient());

  return (
    <ClerkProvider
      appearance={{
        baseTheme: dark,
        variables: {
          colorPrimary: '#4B83F0',
          colorBackground: '#1a1d23',
          colorInputBackground: '#1a1d23',
          colorInputText: '#e2e8f0',
          colorText: '#e2e8f0',
          colorTextSecondary: '#94a3b8',
          colorDanger: '#ef4444',
          borderRadius: '0.5rem',
          fontFamily: 'inherit',
        },
        elements: {
          // Card principal
          card: {
            backgroundColor: '#1e2028',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '0.75rem',
            boxShadow: '0 4px 24px rgba(0, 0, 0, 0.4)',
          },
          // Header del formulario
          headerTitle: {
            color: '#f1f5f9',
            fontSize: '1.25rem',
            fontWeight: '600',
          },
          headerSubtitle: {
            color: '#94a3b8',
          },
          // Campos de entrada
          formFieldInput: {
            backgroundColor: '#151720',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            color: '#e2e8f0',
            borderRadius: '0.5rem',
            '&:focus': {
              borderColor: '#4B83F0',
              boxShadow: '0 0 0 2px rgba(75, 131, 240, 0.25)',
            },
          },
          formFieldLabel: {
            color: '#94a3b8',
            fontSize: '0.875rem',
          },
          // Botón principal
          formButtonPrimary: {
            backgroundColor: '#4B83F0',
            color: '#ffffff',
            fontWeight: '500',
            borderRadius: '0.5rem',
            '&:hover': {
              backgroundColor: '#3b6fd4',
            },
          },
          // Botones sociales (Google, GitHub, etc.)
          socialButtonsBlockButton: {
            backgroundColor: '#151720',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            color: '#e2e8f0',
            borderRadius: '0.5rem',
            '&:hover': {
              backgroundColor: '#1a1d27',
              borderColor: 'rgba(255, 255, 255, 0.15)',
            },
          },
          // Links / footer
          footerActionLink: {
            color: '#4B83F0',
            '&:hover': {
              color: '#6B9CF0',
            },
          },
          footerActionText: {
            color: '#64748b',
          },
          // Divider ("or")
          dividerLine: {
            borderColor: 'rgba(255, 255, 255, 0.08)',
          },
          dividerText: {
            color: '#64748b',
          },
          // Identifiers
          identityPreviewEditButton: {
            color: '#4B83F0',
          },
          identityPreview: {
            backgroundColor: '#151720',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: '0.5rem',
          },
          identityPreviewText: {
            color: '#e2e8f0',
          },
          // Alerta de error
          alert: {
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.2)',
            borderRadius: '0.5rem',
          },
          // Ocultar branding de Clerk
          footer: {
            '& > *:last-child': {
              display: 'none',
            },
          },
        },
      }}
    >
      <DarkModeProvider>
        <BodyThemeManager>
          <QueryClientProvider client={queryClient}>
            {children}
            {/* DevTools — dev only, docked to the right so the floating
                button + open panel never overlap the workspace shell's
                left sidebar. The default ('bottom') docked the panel
                full-width across the bottom, which covered the sidebar
                icons and made the rail unclickable. */}
            {process.env.NODE_ENV === 'development' && (
              <ReactQueryDevtools
                initialIsOpen={false}
                buttonPosition="bottom-right"
                position="right"
              />
            )}
          </QueryClientProvider>
        </BodyThemeManager>
      </DarkModeProvider>
    </ClerkProvider>
  );
}

