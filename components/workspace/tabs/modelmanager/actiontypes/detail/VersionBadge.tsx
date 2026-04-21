// ═══════════════════════════════════════════════════════════════════
// VersionBadge.tsx
//
// Fase 1.6 — Pill reusable que anuncia la versión snapshotted de un
// action_type. Dos variantes:
//
//   · tone='current'   → versión activa (azul vibrante + subrayado)
//   · tone='historic'  → versión histórica (gris subtle)
//   · tone='null'      → fallback (ejecución pre-backfill o corrupta)
//
// Se usa en:
//   · ExecutionHistoryPanel (chip compacto por fila)
//   · ExecutionTimelineView (header del waterfall)
//   · ExecutionChainBanner (swim lanes)
//   · VersionHistoryPanel (selector de versiones)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';

export type VersionBadgeTone = 'current' | 'historic' | 'null';

interface Props {
  versionNumber: number | null | undefined;
  /** Por defecto 'historic'. Pasa 'current' si esta versión es la activa. */
  tone?: VersionBadgeTone;
  /** Shows versión + hash truncado. Útil en timeline header. */
  hash?: string | null;
  /** Permite compactar el chip en listados densos. */
  size?: 'sm' | 'md';
  /** Tooltip opcional (ej. "Created 2 days ago by foo@..."). */
  title?: string;
}

const PALETTE: Record<VersionBadgeTone, { bg: string; color: string; border: string }> = {
  current: {
    bg:     'rgba(45,114,210,0.10)',
    color:  '#215db0',
    border: 'rgba(45,114,210,0.22)',
  },
  historic: {
    bg:     'var(--ws-bg-hover, rgba(0,0,0,0.04))',
    color:  'var(--ws-text-secondary, #57606a)',
    border: 'var(--ws-border, rgba(0,0,0,0.06))',
  },
  null: {
    bg:     'rgba(154,103,0,0.08)',
    color:  '#9A6700',
    border: 'rgba(154,103,0,0.18)',
  },
};

export default function VersionBadge({
  versionNumber,
  tone = 'historic',
  hash,
  size = 'sm',
  title,
}: Props) {
  const resolvedTone: VersionBadgeTone =
    versionNumber == null || versionNumber <= 0 ? 'null' : tone;
  const palette = PALETTE[resolvedTone];

  const label = versionNumber == null || versionNumber <= 0
    ? 'no version'
    : `v${versionNumber}`;

  const fontSize = size === 'sm' ? 10 : 11;
  const paddingY = size === 'sm' ? 1 : 2;
  const paddingX = size === 'sm' ? 6 : 8;

  return (
    <span
      title={title}
      style={{
        display:    'inline-flex',
        alignItems: 'center',
        gap:        4,
        padding:    `${paddingY}px ${paddingX}px`,
        borderRadius: 10,
        fontSize,
        fontWeight: 600,
        letterSpacing: '0.02em',
        background: palette.bg,
        color:      palette.color,
        border:     `1px solid ${palette.border}`,
        fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
        whiteSpace: 'nowrap',
        lineHeight: 1.2,
      }}
    >
      <span>{label}</span>
      {resolvedTone === 'current' && (
        <span style={{
          width: 4, height: 4, borderRadius: '50%',
          background: '#215db0',
          boxShadow: '0 0 0 2px rgba(45,114,210,0.15)',
        }} />
      )}
      {hash && (
        <span style={{
          opacity: 0.65,
          fontWeight: 500,
          fontSize: fontSize - 1,
          marginLeft: 2,
        }}>
          {hash.slice(0, 6)}
        </span>
      )}
    </span>
  );
}
