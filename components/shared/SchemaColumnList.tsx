// components/shared/SchemaColumnList.tsx
//
// Canonical schema/column visual, extracted verbatim from the dataset
// detail view's "Columns" sidebar (DataAssetView) so every surface that
// shows a dataset's columns — the detail sidebar, the Data Connection
// pre-sync preview, the post-build Actions detail view — renders the same
// card treatment: hairline-bordered elevated card, base-type icon + name
// row, lowercase type row with the gold PK key. One source of truth; the
// design changes here once and propagates everywhere.

'use client';

import React from 'react';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { PK_GOLD } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import { getTypeMeta, getTypeLabel } from '@/lib/types/base-types';
import { useDarkMode } from '@/context/DarkModeContext';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';

export interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

// Matches DataAssetView's HAIRLINE so the card border is pixel-identical.
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

interface SchemaColumnListProps {
  columns: SchemaColumn[];
  /** Render the decorative per-column expand glyph, as the dataset detail
   *  sidebar does. Off by default for read-only previews. */
  showExpand?: boolean;
  /** Message rendered in place of the list when there are no columns. When
   *  omitted, an empty list renders nothing. */
  emptyText?: string;
  /** Merged onto the container — use to override the default '8px 0' padding. */
  style?: React.CSSProperties;
}

export default function SchemaColumnList({ columns, showExpand = false, emptyText, style }: SchemaColumnListProps) {
  const { darkMode } = useDarkMode();

  if (!columns.length) {
    return emptyText ? (
      <div style={{ fontSize: 12.5, color: 'var(--ws-text-tertiary)', padding: '10px 0' }}>{emptyText}</div>
    ) : null;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '8px 0', ...style }}>
      {columns.map((c) => {
        const meta = getTypeMeta(c.type);
        // Dark mode: the base palette is tuned for light backgrounds, so lift
        // the type-icon colour toward white to keep it legible on the dark card.
        const iconColor = darkMode ? `color-mix(in srgb, ${meta.color} 58%, #ffffff)` : meta.color;
        return (
          <div key={c.name} style={{ border: LINE, borderRadius: 6, padding: '8px 10px', background: 'var(--ws-bg-elevated)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ color: 'var(--ws-text-tertiary)', fontSize: 9, lineHeight: 1, flexShrink: 0 }}>▸</span>
              <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDataTypeIcon(c.type, 15, iconColor)}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.name}>{c.name}</span>
              {showExpand && (
                <span style={{ color: 'var(--ws-text-quaternary)', display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('maximize', 13, 'currentColor')}</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 4, paddingLeft: 18 }}>
              <DarkTooltip label={getTypeLabel(c.type)} style={{ gap: 5 }}>
                <span style={{ display: 'inline-flex' }}>{renderDataTypeIcon(c.type, 12, 'var(--ws-text-tertiary)')}</span>
                <span style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)' }}>{(c.type || 'string').toLowerCase()}</span>
              </DarkTooltip>
              {c.isPrimaryKey && (
                <DarkTooltip label="Primary key" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                  {renderIconByName('key', 12, PK_GOLD)}
                </DarkTooltip>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
