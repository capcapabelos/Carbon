// app/(app)/[slug]/warehouse/components/TierBadge.tsx
// Medallion tier chip (bronze/silver/gold) — Carbon `Tag` as the correct
// container (padding, type scale, high-contrast mode) with a color accent
// driven by TIER_META (lib/datasets/tier.ts), the same SSOT the legacy
// components/workspace/shared/TierBadge.tsx already reads from. Carbon's
// `Tag` has no bronze/silver/gold hue, and forcing magenta/purple/teal
// would misrepresent a metaphor users already associate with these exact
// colors elsewhere in the app — so the shell is Carbon-native, the accent
// isn't.
//
// Only rendered for kind==='table' — volumes/unstructured/views never
// carry a tier badge, matching legacy WarehouseTab.tsx's exact gating.
'use client';

import type { CSSProperties } from 'react';
import { Tag } from '@carbon/react';
import { tierOrNull, TIER_META } from '@/lib/datasets/tier';
import type { DatasetTier, WarehouseItemKind } from '../types';
import styles from '../warehouse.module.css';

interface TierBadgeProps {
  tier: DatasetTier | string | null | undefined;
  kind: WarehouseItemKind;
}

export default function TierBadge({ tier, kind }: TierBadgeProps) {
  if (kind !== 'table') return null;
  const t = tierOrNull(tier);
  if (!t) return null;

  const { color, label, description } = TIER_META[t];

  return (
    <Tag
      type="gray"
      size="sm"
      title={`${label} — ${description}`}
      className={styles.tierBadge}
      style={{ '--tier-color': color } as CSSProperties}
    >
      {label}
    </Tag>
  );
}
