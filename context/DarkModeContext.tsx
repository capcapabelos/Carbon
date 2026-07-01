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

// Mode-invariant tokens: brand accents, scales, chart palette, motion.
// Kept flat (no nesting) so the dumb applyTokens loop keeps working.
const STATIC_TOKENS: Record<string, string> = {
  // Brand accents
  '--ws-accent-primary':         '#2d72d2',
  '--ws-accent-primary-hover':   '#215db0',
  '--ws-accent-primary-strong':  'rgba(45,114,210,0.9)',
  '--ws-accent-primary-soft':    'rgba(45,114,210,0.12)',
  '--ws-accent-primary-softer':  'rgba(45,114,210,0.08)',
  '--ws-accent-primary-border':  'rgba(45,114,210,0.20)',
  '--ws-accent-success':         '#238551',
  '--ws-accent-success-hover':   '#1c6e42',
  '--ws-accent-success-soft':    'rgba(35,133,81,0.10)',
  '--ws-accent-success-softer':  'rgba(35,133,81,0.08)',
  '--ws-accent-success-border':  'rgba(35,133,81,0.20)',
  '--ws-accent-error':           '#cd4246',
  '--ws-accent-error-hover':     '#a82f32',
  '--ws-accent-error-soft':      'rgba(205,66,70,0.08)',
  '--ws-accent-error-border':    'rgba(205,66,70,0.22)',
  '--ws-accent-warning':         '#ff9500',
  '--ws-accent-warning-soft':    'rgba(255,149,0,0.10)',
  '--ws-accent-info':            '#7c3aed',
  '--ws-accent-info-hover':      '#6d28d9',
  '--ws-accent-info-soft':       'rgba(124,58,237,0.08)',
  '--ws-accent-info-strong':     'rgba(124,58,237,0.15)',
  '--ws-accent-info-border':     'rgba(124,58,237,0.25)',
  '--ws-accent-amber':           '#ca8a04',
  '--ws-accent-amber-softer':    'rgba(202,138,4,0.08)',
  '--ws-accent-amber-border':    'rgba(202,138,4,0.20)',
  '--ws-accent-star':            '#f5c518',
  '--ws-accent-folder':          '#d4a82a',
  // Foreground on any coloured accent surface. Always white — this is
  // the "text on brand" colour, not --ws-text-inverse (which flips mode).
  '--ws-text-on-accent':         '#ffffff',

  // Source-type icon colours (used by SourceCategoryIcon + DataSourcePanel)
  '--ws-icon-dataset':           '#2d8659',
  '--ws-icon-object-type':       '#e07b39',
  '--ws-icon-muted':             '#78909c',

  // Radius
  '--ws-radius-xs':              '2px',
  '--ws-radius-sm':              '3px',
  '--ws-radius-md':              '4px',
  '--ws-radius-lg':              '6px',
  '--ws-radius-xl':              '8px',
  '--ws-radius-2xl':             '12px',

  // Spacing (4px base)
  '--ws-space-0':                '0px',
  '--ws-space-1':                '4px',
  '--ws-space-2':                '8px',
  '--ws-space-3':                '12px',
  '--ws-space-4':                '16px',
  '--ws-space-5':                '20px',
  '--ws-space-6':                '24px',
  '--ws-space-8':                '32px',

  // Typography scale
  '--ws-font-size-xs':           '10px',
  '--ws-font-size-sm':           '11px',
  '--ws-font-size-base':         '12px',
  '--ws-font-size-md':           '13px',
  '--ws-font-size-lg':           '14px',
  '--ws-font-size-xl':           '16px',
  '--ws-font-size-2xl':          '18px',
  '--ws-font-size-3xl':          '22px',
  '--ws-font-weight-regular':    '400',
  '--ws-font-weight-medium':     '500',
  '--ws-font-weight-semibold':   '600',
  '--ws-font-weight-bold':       '700',

  // Motion
  '--ws-transition-fast':        '.12s ease',
  '--ws-transition-base':        '.15s ease',
  '--ws-transition-slow':        '.25s ease',

  // Chart palette — consumed by WidgetChart.COLORS. Extend with care:
  // the order is load-bearing for existing dashboards (chart colours are
  // picked by index), so append never prepend.
  '--ws-chart-1':                '#2d72d2',
  '--ws-chart-2':                '#238551',
  '--ws-chart-3':                '#7c3aed',
  '--ws-chart-4':                '#f59e0b',
  '--ws-chart-5':                '#ef4444',
  '--ws-chart-6':                '#06b6d4',
  '--ws-chart-7':                '#ec4899',
  '--ws-chart-8':                '#84cc16',
  '--ws-chart-9':                '#f97316',
  '--ws-chart-10':               '#6366f1',
  '--ws-chart-11':               '#14b8a6',
  '--ws-chart-12':               '#e11d48',
  '--ws-chart-13':               '#a855f7',
  '--ws-chart-14':               '#0891b2',
  '--ws-chart-15':               '#65a30d',
};

const LIGHT_TOKENS: Record<string, string> = {
  '--ws-bg':              '#f3f3f5',
  '--ws-bg-elevated':     '#ffffff',
  // ─── CANON — platform surface pattern (see DARK_TOKENS for the contract) ───
  // Light analog mirrors dark: chrome = card colour, canvas = home background.
  '--ws-canvas':          '#f3f3f5',
  '--ws-canvas-stripe':   '#ededf0',
  '--ws-chrome':          '#ffffff',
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
  '--ws-bg':              '#0d1120',
  '--ws-bg-elevated':     '#252d38',
  // ─── CANON — platform surface pattern (propagate across detail views) ──────
  // Two roles, painted the same way in every view. To apply the pattern you
  // only decide "is this chrome or content?" — nothing else:
  //   --ws-canvas        → content plane: data cells + the scrollable data
  //                        surface behind them. (navy — the home background)
  //   --ws-chrome        → nav chrome: app top bar, side panels, grid header
  //                        row + row-number gutter. (slate — the card colour)
  //   --ws-canvas-stripe → zebra tone for odd data rows over the canvas.
  '--ws-canvas':          '#0d1120',
  '--ws-canvas-stripe':   '#12182a',
  '--ws-chrome':          '#252d38',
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
  '--ws-tab-bg':          'rgba(13,17,32,0.98)',
  '--ws-tab-active':      'rgba(255,255,255,0.06)',
  '--ws-tab-hover':       'rgba(255,255,255,0.03)',
  '--ws-panel-bg':        'rgba(22,28,48,0.98)',
  '--ws-panel-bg-end':    'rgba(13,17,32,0.99)',
  '--ws-input-bg':        'rgba(255,255,255,0.045)',
  '--ws-input-border':    'rgba(255,255,255,0.07)',
  '--ws-ctx-bg':          'rgba(28,34,56,0.98)',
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
      // CSS custom properties — static first, then mode-specific so a
      // mode token can override a static one if ever needed.
      applyTokens(STATIC_TOKENS);
      applyTokens(darkMode ? DARK_TOKENS : LIGHT_TOKENS);
      // Base body styles
      document.body.style.backgroundColor = darkMode ? '#0d1120' : '#f3f3f5';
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
