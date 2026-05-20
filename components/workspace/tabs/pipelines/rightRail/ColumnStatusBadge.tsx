// components/workspace/tabs/pipelines/rightRail/ColumnStatusBadge.tsx
// One badge that maps a ColumnStatus → BP icon + colour + tooltip.
// Used in both detail views' column / property rows so the visual
// language is identical (and updates in one place).
//
// Two visual configurations:
//   - `mode='solo'`   ← the badge replaces the static check icon
//                       (renders as a single coloured glyph).
//   - `mode='stacked'`← `unsupported` cases render BOTH the warning
//                       and the excluded chevron (matches Foundry —
//                       cap 3: amber warning + red disable). Used in
//                       the property/column list rows where the X
//                       removal button sits next to the badge.

import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import type { ColumnStatus } from './columnValidation';
import styles from './columnStatusBadge.module.css';

interface Props {
  status: ColumnStatus;
  /** Render size for the BP icon (px). */
  size?: number;
}

// Foundry-aligned palette. Greens / ambers / reds match the role-
// badge family in PropertyRoleBadges + base-types.ts colour tokens.
const OK_GREEN   = '#0d8050';
const WARN_AMBER = '#d9822b';
const ERROR_RED  = '#c23030';

export function ColumnStatusBadge({ status, size = 14 }: Props) {
  if (status.kind === 'ok') {
    // No tooltip on OK — "Valid" is noise. The visual (green check)
    // is self-evident.
    return (
      <span className={styles.badge}>
        {renderIconByName('tick-circle', size, OK_GREEN)}
      </span>
    );
  }

  if (status.kind === 'unsupported') {
    // Two-glyph variant: amber warning explains WHY + red disable
    // shows the FINAL outcome (the column is auto-excluded). The
    // user can't re-include unsupported types — the writer would
    // reject them anyway. One tooltip wraps both glyphs so the user
    // gets the full reason regardless of which they hover.
    return (
      <Tooltip content={status.reason} placement="top">
        <span className={styles.badgePair}>
          {renderIconByName('warning-sign', size, WARN_AMBER)}
          {renderIconByName('disable', size, ERROR_RED)}
        </span>
      </Tooltip>
    );
  }

  if (status.kind === 'mismatch') {
    return (
      <Tooltip content={status.reason} placement="top">
        <span className={styles.badge}>
          {renderIconByName('error', size, ERROR_RED)}
        </span>
      </Tooltip>
    );
  }

  if (status.kind === 'unmatched') {
    // Same red `error` glyph as mismatch — both block deploy and
    // the tooltip carries the "added column without upstream
    // source" wording so the user knows the cause.
    return (
      <Tooltip content={status.reason} placement="top">
        <span className={styles.badge}>
          {renderIconByName('error', size, ERROR_RED)}
        </span>
      </Tooltip>
    );
  }

  // excluded
  return (
    <Tooltip content={status.reason} placement="top">
      <span className={styles.badge}>
        {renderIconByName('disable', size, ERROR_RED)}
      </span>
    </Tooltip>
  );
}
