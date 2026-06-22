// components/workspace/shared/TypeBadge.tsx
// ═══════════════════════════════════════════════════════════════════
// Shared column type badge — canonical base-type icon + label.
//
// Single visual for rendering a column's data type across the
// workspace (datasets tab, dashboard builder, row editors, etc.).
// Normalises any raw DB type through the platform's closed base-type
// list (lib/types/base-types) and reuses the same icon + color.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { getTypeMeta, getTypeLabel, normalizeDbType } from '@/lib/types/base-types';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useDarkMode } from '@/context/DarkModeContext';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';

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
  /** Wrap the badge in the regulation black hover tooltip showing the full
   *  base-type name (and suppress the native title). */
  darkTooltip?: boolean;
}

export default function TypeBadge({
  type,
  compact = true,
  title,
  iconSize,
  style,
  darkTooltip = false,
}: TypeBadgeProps) {
  const { darkMode } = useDarkMode();
  const canonical = normalizeDbType(type || '');
  const meta = getTypeMeta(canonical);
  const display = getTypeLabel(canonical);
  const size = iconSize ?? ICON_SIZE_BY_NAME[meta.icon] ?? DEFAULT_ICON_SIZE;
  const label = compact && display.length > 6 ? display.slice(0, 5) : display;
  // Dark mode: the base palette is tuned for light backgrounds, so lift the
  // colour toward white and raise opacity to keep icon + name legible.
  const color = darkMode ? `color-mix(in srgb, ${meta.color} 58%, #ffffff)` : meta.color;
  const badge = (
    <span
      title={darkTooltip ? '' : (title ?? type)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        fontSize: 9.5,
        fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace",
        fontWeight: 600,
        opacity: darkMode ? 0.92 : 0.7,
        textTransform: 'lowercase',
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        color,
        ...style,
      }}
    >
      {renderDataTypeIcon(canonical, size, color)}
      {label}
    </span>
  );
  return darkTooltip ? <DarkTooltip label={display}>{badge}</DarkTooltip> : badge;
}
