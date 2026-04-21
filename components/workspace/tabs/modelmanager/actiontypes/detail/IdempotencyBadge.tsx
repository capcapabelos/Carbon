// ═══════════════════════════════════════════════════════════════════
// IdempotencyBadge.tsx
//
// Fase 2.6 — Pill reusable que anuncia la presencia de un
// idempotency key en una ejecución, o un replay vivo.
//
// Tonos
// ─────
//   · tone='armed'   → la ejecución tiene key activo (dedupe disponible)
//   · tone='replay'  → ESTE evento/run es un replay de otra ejecución
//   · tone='hits'    → la ejecución original fue replayada N veces
//
// Paleta: teal #0d8c9c — distinta del azul current-version y del gris
// historic, inconfundible como "dedupe/cache".
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';

export type IdempotencyTone = 'armed' | 'replay' | 'hits';

interface Props {
  tone: IdempotencyTone;
  /** Para tone='hits': número de replays contabilizados. */
  count?: number;
  /** Tooltip opcional — idempotency_key completo o contexto. */
  title?: string;
  size?: 'sm' | 'md';
}

const PALETTE = {
  armed:  { bg: 'rgba(13,140,156,0.08)',  color: '#0a6775', border: 'rgba(13,140,156,0.20)', icon: 'key' },
  replay: { bg: 'rgba(13,140,156,0.14)',  color: '#0a6775', border: 'rgba(13,140,156,0.28)', icon: 'repeat' },
  hits:   { bg: 'rgba(13,140,156,0.10)',  color: '#0a6775', border: 'rgba(13,140,156,0.22)', icon: 'duplicate' },
} as const;

const LABEL: Record<IdempotencyTone, (count?: number) => string> = {
  armed:  ()  => 'idem',
  replay: ()  => 'replay',
  hits:   (n) => n === 1 ? '1 replay' : `${(n ?? 0).toLocaleString()} replays`,
};

export default function IdempotencyBadge({ tone, count, title, size = 'sm' }: Props) {
  const palette = PALETTE[tone];
  const label = LABEL[tone](count);

  const fontSize  = size === 'sm' ? 10 : 11;
  const paddingY  = size === 'sm' ? 1  : 2;
  const paddingX  = size === 'sm' ? 6  : 8;
  const iconSize  = size === 'sm' ? 9  : 10;

  return (
    <span
      title={title}
      style={{
        display:       'inline-flex',
        alignItems:    'center',
        gap:            4,
        padding:        `${paddingY}px ${paddingX}px`,
        borderRadius:   10,
        fontSize,
        fontWeight:     600,
        letterSpacing: '0.02em',
        background:     palette.bg,
        color:          palette.color,
        border:         `1px solid ${palette.border}`,
        fontFamily:     "'SF Mono','Cascadia Code','Menlo',monospace",
        whiteSpace:     'nowrap',
        lineHeight:     1.2,
      }}
    >
      {renderIconByName(palette.icon, iconSize, palette.color)}
      <span>{label}</span>
    </span>
  );
}
