// components/sources/OrphanIndicator.tsx
//
// Single source of truth for the "orphaned" visual marker that appears
// next to datasets and syncs whose source has been permanently removed.
//
// Renders a small orange BP `warning-sign` icon with a tooltip. Returns
// `null` when not orphaned, so callers can drop it inline without an
// extra conditional. Use the same component in every dataset list /
// picker / sidebar across the app so the visual language stays uniform.

'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

interface Props {
  /** Computed by the caller — true when the item should be marked as orphaned. */
  orphaned: boolean | null | undefined;
  /** BP icon size in pixels. Defaults to 14 (matches Project & Files file rows). */
  size?: number;
  /** Optional className to add layout/spacing on top of the inline defaults. */
  className?: string;
  /** Optional inline style override (merged into the defaults). */
  style?: React.CSSProperties;
  /** Override the default tooltip — useful when the noun is "sync" instead of "dataset". */
  title?: string;
}

/** The canonical "warnings orange" used across the app. */
export const ORPHAN_ORANGE = '#C87619';

const DEFAULT_TITLE =
  'Orphaned — source has been removed. This item is read-only.';

export default function OrphanIndicator({
  orphaned,
  size = 14,
  className,
  style,
  title,
}: Props) {
  if (!orphaned) return null;
  return (
    <span
      className={className}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, ...style }}
      title={title || DEFAULT_TITLE}
      aria-label="Orphaned: source removed"
    >
      {renderIconByName('warning-sign', size, ORPHAN_ORANGE)}
    </span>
  );
}
