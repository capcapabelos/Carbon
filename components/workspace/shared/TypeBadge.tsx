// components/workspace/shared/TypeBadge.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared column type badge — canonical base-type icon + label.
//
// Single visual for rendering a column's data type across the
// workspace (datasets tab, dashboard builder, row editors, etc.).
// Normalises any raw DB type through the platform's closed base-type
// list (lib/types/base-types) and reuses the same icon + color.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { getTypeMeta, getTypeLabel, normalizeDbType } from '@/lib/types/base-types';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

const ICON_SIZE_BY_NAME: Record<string, number> = {
  numerical: 22, // compensates for visual weight of the default numeric glyph
};
const DEFAULT_ICON_SIZE = 14;

interface TypeBadgeProps {
  /** Raw column type (e.g. 'bigint', 'varchar', 'timestamp') — normalised internally. */
  type: string;
  /** When true, truncate the label to 5 chars if the canonical name is longer. */
  compact?: boolean;
  /** Optional title override for the tooltip (defaults to the raw type string). */
  title?: string;
  /** Optional size override for the icon. */
  iconSize?: number;
  /** Optional style overrides merged onto the root <span>. */
  style?: React.CSSProperties;
}

export default function TypeBadge({
  type,
  compact = true,
  title,
  iconSize,
  style,
}: TypeBadgeProps) {
  const canonical = normalizeDbType(type || '');
  const meta = getTypeMeta(canonical);
  const display = getTypeLabel(canonical);
  const size = iconSize ?? ICON_SIZE_BY_NAME[meta.icon] ?? DEFAULT_ICON_SIZE;
  const label = compact && display.length > 6 ? display.slice(0, 5) : display;
  return (
    <span
      title={title ?? type}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        fontSize: 9.5,
        fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace",
        fontWeight: 600,
        opacity: 0.7,
        textTransform: 'lowercase',
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        color: meta.color,
        ...style,
      }}
    >
      {renderDataTypeIcon(canonical, size)}
      {label}
    </span>
  );
}
