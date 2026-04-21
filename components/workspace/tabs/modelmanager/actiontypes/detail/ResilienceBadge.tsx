// ═══════════════════════════════════════════════════════════════════
// ResilienceBadge.tsx
//
// Fase 3.8 — Pills reusables que anuncian eventos de resiliencia en
// una ejecución: retries, recovery, circuit breaker, rate limit y
// retry-budget exhausted.
//
// Tonos
// ─────
//   retried       → hubo N reintentos (delegate o worker)       — ámbar
//   recovered     → un retry logró lo que 1er intento no pudo   — verde
//   cb-blocked    → circuit breaker rechazó la ejecución        — magenta
//   rate-limited  → rate limiter local rechazó la ejecución     — teal
//   exhausted     → retry budget agotado, fallo final           — rojo
//
// Diseño consistente con VersionBadge / IdempotencyBadge.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';

export type ResilienceTone =
  | 'retried'
  | 'recovered'
  | 'cb-blocked'
  | 'rate-limited'
  | 'exhausted';

interface Props {
  tone: ResilienceTone;
  /** Para tonos con contador: N. Se oculta si undefined o ≤1 en tonos boolean. */
  count?: number;
  title?: string;
  size?: 'sm' | 'md';
}

const PALETTE: Record<ResilienceTone, { bg: string; color: string; border: string; icon: string }> = {
  retried: {
    bg:     'rgba(154,103,0,0.10)',
    color:  '#7a5200',
    border: 'rgba(154,103,0,0.24)',
    icon:   'repeat',
  },
  recovered: {
    bg:     'rgba(26,127,55,0.10)',
    color:  '#166a2d',
    border: 'rgba(26,127,55,0.24)',
    icon:   'tick-circle',
  },
  'cb-blocked': {
    bg:     'rgba(184,50,128,0.10)',
    color:  '#8e276a',
    border: 'rgba(184,50,128,0.24)',
    icon:   'disable',
  },
  'rate-limited': {
    bg:     'rgba(0,139,148,0.10)',
    color:  '#006670',
    border: 'rgba(0,139,148,0.24)',
    icon:   'time',
  },
  exhausted: {
    bg:     'rgba(205,66,70,0.10)',
    color:  '#a3282b',
    border: 'rgba(205,66,70,0.24)',
    icon:   'warning-sign',
  },
};

const LABEL: Record<ResilienceTone, (count?: number) => string> = {
  retried:        (n) => n && n > 1 ? `retried ${n}×` : 'retried',
  recovered:      ()  => 'recovered',
  'cb-blocked':   (n) => n && n > 1 ? `cb blocked ${n}×` : 'cb blocked',
  'rate-limited': (n) => n && n > 1 ? `rate limited ${n}×` : 'rate limited',
  exhausted:      ()  => 'exhausted',
};

export default function ResilienceBadge({ tone, count, title, size = 'sm' }: Props) {
  const palette = PALETTE[tone];
  const label   = LABEL[tone](count);

  const fontSize = size === 'sm' ? 10 : 11;
  const paddingY = size === 'sm' ? 1  : 2;
  const paddingX = size === 'sm' ? 6  : 8;
  const iconSize = size === 'sm' ? 9  : 10;

  return (
    <span
      title={title}
      style={{
        display:       'inline-flex',
        alignItems:    'center',
        gap:           4,
        padding:       `${paddingY}px ${paddingX}px`,
        borderRadius:  10,
        fontSize,
        fontWeight:    600,
        letterSpacing: '0.02em',
        background:    palette.bg,
        color:         palette.color,
        border:        `1px solid ${palette.border}`,
        fontFamily:    "'SF Mono','Cascadia Code','Menlo',monospace",
        whiteSpace:    'nowrap',
        lineHeight:    1.2,
      }}
    >
      {renderIconByName(palette.icon, iconSize, palette.color)}
      <span>{label}</span>
    </span>
  );
}
