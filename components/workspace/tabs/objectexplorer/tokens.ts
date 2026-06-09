// components/workspace/tabs/objectexplorer/tokens.ts
// Shared visual tokens for the Object Explorer app (landing + exploration).

import { useMemo } from 'react';

export const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
  return String(n);
}

export function explorerTokens(dark: boolean) {
  return dark ? {
    pageBg: 'var(--ws-bg, #161618)',
    bar: '#202023',
    surface: '#202023',
    surfaceAlt: '#1a1a1c',
    border: 'rgba(255,255,255,0.1)',
    borderSoft: 'rgba(255,255,255,0.06)',
    text: '#e9e9ec',
    textMuted: 'rgba(255,255,255,0.55)',
    textFaint: 'rgba(255,255,255,0.38)',
    hover: 'rgba(255,255,255,0.06)',
    hoverSoft: 'rgba(255,255,255,0.04)',
    accent: '#818cf8',
    accentSolid: '#6366f1',
    accentBg: 'rgba(99,102,241,0.16)',
    track: 'rgba(255,255,255,0.08)',
    segBg: 'rgba(255,255,255,0.05)',
  } : {
    pageBg: 'var(--ws-bg, #f7f8fa)',
    bar: '#f0f1f3',
    surface: '#ffffff',
    surfaceAlt: '#fbfbfc',
    border: 'rgba(17,20,24,0.12)',
    borderSoft: 'rgba(17,20,24,0.07)',
    text: '#1b2733',
    textMuted: '#5c6b7a',
    textFaint: '#8a94a0',
    hover: 'rgba(17,20,24,0.045)',
    hoverSoft: 'rgba(17,20,24,0.03)',
    accent: '#6366f1',
    accentSolid: '#6366f1',
    accentBg: 'rgba(99,102,241,0.1)',
    track: 'rgba(17,20,24,0.08)',
    segBg: 'rgba(17,20,24,0.04)',
  };
}

export type Tokens = ReturnType<typeof explorerTokens>;

export function useExplorerTokens(dark: boolean): Tokens {
  return useMemo(() => explorerTokens(dark), [dark]);
}
