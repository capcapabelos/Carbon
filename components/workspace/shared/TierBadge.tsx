// ─────────────────────────────────────────────────────────────────
// components/workspace/shared/TierBadge.tsx
// ─────────────────────────────────────────────────────────────────
// Chip visual del TIER medallion de un dataset (bronze/silver/gold).
// Lee su identidad (color + label) del SSOT lib/datasets/tier.ts — NO
// hardcodea colores. Reutilizable en el árbol del Warehouse y en las
// cabeceras de detalle (DatasetDetailView, SourceDetailView, …).
//
//   <TierBadge tier="silver" />          → pill "● Silver"
//   <TierBadge tier="gold" dot />        → solo el punto de color (compacto)
// ─────────────────────────────────────────────────────────────────
import React from 'react';
import { tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';

export default function TierBadge({
  tier,
  dot = false,
  size = 11,
  style,
}: {
  /** Tier del dataset. Untiered/normal (null) → no renderiza nada. */
  tier: DatasetTier | string | null | undefined;
  /** Solo el punto de color, sin label — para filas muy densas. */
  dot?: boolean;
  /** Tamaño de fuente del label (px). El punto escala con él. */
  size?: number;
  style?: React.CSSProperties;
}) {
  const t = tierOrNull(tier);
  if (!t) return null; // dataset normal (sin capa) → sin badge
  const { color, label, description } = TIER_META[t];
  const dotEl = (
    <span
      style={{
        width: Math.round(size * 0.64),
        height: Math.round(size * 0.64),
        borderRadius: '50%',
        background: color,
        flex: '0 0 auto',
        boxShadow: `0 0 0 2px color-mix(in srgb, ${color} 22%, transparent)`,
      }}
    />
  );

  if (dot) {
    return (
      <span title={`${label} — ${description}`} style={{ display: 'inline-flex', ...style }}>
        {dotEl}
      </span>
    );
  }

  return (
    <span
      title={`${label} — ${description}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: Math.round(size * 0.45),
        padding: `${Math.round(size * 0.18)}px ${Math.round(size * 0.55)}px`,
        borderRadius: 999,
        fontSize: size,
        fontWeight: 600,
        lineHeight: 1,
        letterSpacing: 0.2,
        color,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 34%, transparent)`,
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      {dotEl}
      {label}
    </span>
  );
}
