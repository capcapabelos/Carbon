// ═══════════════════════════════════════════════════════════════════
// ContractBadge.tsx
//
// Fase 8.5 — Pill reusable que anuncia el contract de un action_type.
// Espejo del pattern de VersionBadge.tsx.
//
// El label, la descripción y la paleta de colores derivan de la
// `ContractUiCopy` (lib/executors/actiontype/contract.ts) — single
// source of truth para el vocabulario user-facing. El componente
// solo resuelve los colores concretos por tone.
//
// Uso:
//   · Detail view sidebar — declara el contract del action_type
//   · Mapping step header — feedback del contract activo durante el edit
//   · History rows — diagnóstico rápido del tipo de acción
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { contractUiCopy } from '@/lib/executors/actiontype/contract';
import type { Contract } from '@/lib/executors/actiontype/types';

interface Props {
  contract: Contract;
  /** Variante compacta para listados densos vs. banner para headers. */
  size?: 'sm' | 'md';
  /** Override del tooltip. Default: description user-facing del contract. */
  title?: string;
  /** Oculta el punto de color (útil en chips ultra compactos). */
  hideDot?: boolean;
}

// Paleta por tone (desacoplada del enum `Contract` para permitir
// futuros remaps visuales sin tocar la semántica del contract).
const PALETTE: Record<
  'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed',
  { bg: string; color: string; border: string; dot: string }
> = {
  // Q1 — azul: bi-sync, "unity"
  reciprocal: {
    bg:     'rgba(45,114,210,0.10)',
    color:  '#215db0',
    border: 'rgba(45,114,210,0.22)',
    dot:    '#215db0',
  },
  // Q3 — verde: service → OT, "growth/inflow"
  inbound: {
    bg:     'rgba(34,139,66,0.10)',
    color:  '#1f7a3a',
    border: 'rgba(34,139,66,0.22)',
    dot:    '#1f7a3a',
  },
  // Q2 — ámbar: OT → service, "outbound energy"
  outbound: {
    bg:     'rgba(208,124,0,0.10)',
    color:  '#b06a00',
    border: 'rgba(208,124,0,0.22)',
    dot:    '#b06a00',
  },
  // Q4 — púrpura: workflow-scoped, "orthogonal"
  stepped: {
    bg:     'rgba(124,58,237,0.10)',
    color:  '#6d28d9',
    border: 'rgba(124,58,237,0.22)',
    dot:    '#6d28d9',
  },
  // Fase 8.7 — grafito: governance-only, tono institucional neutro
  // para distinguirlo visualmente de la matriz ontológica Q1-Q4.
  governed: {
    bg:     'rgba(71,85,105,0.10)',
    color:  '#334155',
    border: 'rgba(71,85,105,0.24)',
    dot:    '#475569',
  },
};

export default function ContractBadge({
  contract,
  size  = 'sm',
  title,
  hideDot = false,
}: Props) {
  const copy    = contractUiCopy(contract);
  const palette = PALETTE[copy.tone];

  const fontSize = size === 'sm' ? 10 : 11;
  const paddingY = size === 'sm' ? 1 : 2;
  const paddingX = size === 'sm' ? 6 : 8;
  const dotSize  = size === 'sm' ? 5 : 6;

  return (
    <span
      title={title ?? copy.description}
      style={{
        display:       'inline-flex',
        alignItems:    'center',
        gap:           5,
        padding:       `${paddingY}px ${paddingX}px`,
        borderRadius:  10,
        fontSize,
        fontWeight:    600,
        letterSpacing: '0.01em',
        background:    palette.bg,
        color:         palette.color,
        border:        `1px solid ${palette.border}`,
        fontFamily:    "'Inter','SF Pro',system-ui,sans-serif",
        whiteSpace:    'nowrap',
        lineHeight:    1.2,
      }}
    >
      {!hideDot && (
        <span style={{
          width:  dotSize,
          height: dotSize,
          borderRadius: '50%',
          background: palette.dot,
          flexShrink: 0,
        }} />
      )}
      <span>{copy.shortLabel}</span>
    </span>
  );
}
