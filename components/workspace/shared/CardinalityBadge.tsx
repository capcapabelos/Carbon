// components/workspace/shared/CardinalityBadge.tsx
// ═══════════════════════════════════════════════════════════════════
// The canonical cardinality glyph — a regulation Blueprint cardinality
// icon (one-to-one / one-to-many / many-to-one / many-to-many) wrapped in
// the regulation dark tooltip that names it. Single visual SSOT for every
// ontology surface that displays a link's cardinality; replaces the legacy
// "1 : 1 / 1 : N / N : 1 / N : N" shorthand.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import DarkTooltip from './DarkTooltip';
import { cardinalityIconName, CARDINALITY_LABEL } from '@/lib/ontology/cardinality';

export default function CardinalityBadge({
  card,
  size = 14,
  color = 'var(--ws-text-tertiary, #8b949e)',
  style,
}: {
  card: string;
  size?: number;
  color?: string;
  style?: React.CSSProperties;
}) {
  return (
    <DarkTooltip label={CARDINALITY_LABEL[card] || card} style={style}>
      <span style={{ display: 'inline-flex', alignItems: 'center', color }}>
        {renderIconByName(cardinalityIconName(card), size, color)}
      </span>
    </DarkTooltip>
  );
}
