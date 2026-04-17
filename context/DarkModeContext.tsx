// @/context/DarkModeContext.tsx
'use client';

import { createContext, useContext, useState, useEffect } from 'react';

type DarkModeContextType = {
  darkMode: boolean;
  toggleDarkMode: () => void;
};

const DarkModeContext = createContext<DarkModeContextType | undefined>(undefined);

// ═══════════════════════════════════════════════════════════════════
// DESIGN TOKENS — gris topo dark / clean light
// ═══════════════════════════════════════════════════════════════════

const LIGHT_TOKENS: Record<string, string> = {
  '--ws-bg':              '#f3f3f5',
  '--ws-bg-elevated':     '#ffffff',
  '--ws-bg-subtle':       'rgba(0,0,0,0.025)',
  '--ws-bg-hover':        'rgba(0,0,0,0.04)',
  '--ws-surface':         'rgba(255,255,255,0.55)',
  '--ws-surface-hover':   'rgba(255,255,255,0.75)',
  '--ws-border':          'rgba(0,0,0,0.04)',
  '--ws-border-subtle':   'rgba(0,0,0,0.03)',
  '--ws-border-light':    'rgba(0,0,0,0.06)',
  '--ws-border-strong':   'rgba(0,0,0,0.08)',
  '--ws-text':            '#1d1d1f',
  '--ws-text-secondary':  'rgba(0,0,0,0.55)',
  '--ws-text-tertiary':   'rgba(0,0,0,0.35)',
  '--ws-text-quaternary': 'rgba(0,0,0,0.2)',
  '--ws-text-inverse':    '#f5f5f7',
  '--ws-shadow':          'rgba(0,0,0,0.05)',
  '--ws-shadow-heavy':    'rgba(0,0,0,0.1)',
  '--ws-overlay':         'rgba(0,0,0,0.3)',
  '--ws-tab-bg':          'rgba(246,246,248,0.98)',
  '--ws-tab-active':      'rgba(0,0,0,0.038)',
  '--ws-tab-hover':       'rgba(0,0,0,0.018)',
  '--ws-panel-bg':        'rgba(255,255,255,0.98)',
  '--ws-panel-bg-end':    'rgba(250,250,252,0.99)',
  '--ws-input-bg':        'rgba(0,0,0,0.028)',
  '--ws-input-border':    'rgba(0,0,0,0.05)',
  '--ws-ctx-bg':          'rgba(255,255,255,0.98)',
  '--ws-ctx-border':      'rgba(0,0,0,0.05)',
};

const DARK_TOKENS: Record<string, string> = {
  '--ws-bg':              '#28282a',
  '--ws-bg-elevated':     '#323234',
  '--ws-bg-subtle':       'rgba(255,255,255,0.035)',
  '--ws-bg-hover':        'rgba(255,255,255,0.06)',
  '--ws-surface':         'rgba(255,255,255,0.025)',
  '--ws-surface-hover':   'rgba(255,255,255,0.045)',
  '--ws-border':          'rgba(255,255,255,0.06)',
  '--ws-border-subtle':   'rgba(255,255,255,0.04)',
  '--ws-border-light':    'rgba(255,255,255,0.08)',
  '--ws-border-strong':   'rgba(255,255,255,0.1)',
  '--ws-text':            '#f5f5f7',
  '--ws-text-secondary':  'rgba(255,255,255,0.6)',
  '--ws-text-tertiary':   'rgba(255,255,255,0.35)',
  '--ws-text-quaternary': 'rgba(255,255,255,0.2)',
  '--ws-text-inverse':    '#1d1d1f',
  '--ws-shadow':          'rgba(0,0,0,0.25)',
  '--ws-shadow-heavy':    'rgba(0,0,0,0.45)',
  '--ws-overlay':         'rgba(0,0,0,0.55)',
  '--ws-tab-bg':          'rgba(40,40,42,0.98)',
  '--ws-tab-active':      'rgba(255,255,255,0.06)',
  '--ws-tab-hover':       'rgba(255,255,255,0.03)',
  '--ws-panel-bg':        'rgba(44,44,46,0.98)',
  '--ws-panel-bg-end':    'rgba(38,38,40,0.99)',
  '--ws-input-bg':        'rgba(255,255,255,0.045)',
  '--ws-input-border':    'rgba(255,255,255,0.07)',
  '--ws-ctx-bg':          'rgba(50,50,52,0.98)',
  '--ws-ctx-border':      'rgba(255,255,255,0.08)',
};

function applyTokens(tokens: Record<string, string>) {
  const style = document.body.style;
  for (const [key, value] of Object.entries(tokens)) {
    style.setProperty(key, value);
  }
}

export function DarkModeProvider({ children }: { children: React.ReactNode }) {
  const [darkMode, setDarkMode] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('darkMode');
      if (stored !== null) {
        setDarkMode(stored === 'true');
      } else {
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        setDarkMode(prefersDark);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      // data-theme attribute (for [data-theme="dark"] selectors)
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
      // .dark class (for .dark .xxx selectors in integrations CSS etc.)
      document.body.classList.toggle('dark', darkMode);
      // CSS custom properties
      applyTokens(darkMode ? DARK_TOKENS : LIGHT_TOKENS);
      // Base body styles
      document.body.style.backgroundColor = darkMode ? '#28282a' : '#f3f3f5';
      document.body.style.color = darkMode ? '#f5f5f7' : '#1d1d1f';
      localStorage.setItem('darkMode', String(darkMode));
    }
  }, [darkMode]);

  const toggleDarkMode = () => setDarkMode(prev => !prev);

  return (
    <DarkModeContext.Provider value={{ darkMode, toggleDarkMode }}>
      {children}
    </DarkModeContext.Provider>
  );
}

export function useDarkMode() {
  const context = useContext(DarkModeContext);
  if (!context) {
    throw new Error('useDarkMode must be used within a DarkModeProvider');
  }
  return context;
}
