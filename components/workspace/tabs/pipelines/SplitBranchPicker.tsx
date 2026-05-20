'use client';

// components/workspace/tabs/pipelines/SplitBranchPicker.tsx
// ═══════════════════════════════════════════════════════════════════
// Mini-island that asks "which branch?" before opening the regular
// HoverActionIsland on a Split artifact. A Split exposes two outputs
// (matched / unmatched, surfaced as True / False on the canvas) so
// any downstream action needs to disambiguate which branch is the
// source.
//
// Visual contract intentionally matches `.srcMenu` (the same compact
// → expanded pill the hover island uses) so the two steps feel like
// a single fluid interaction: the picker fades in compact, expands
// on hover, and on click it's replaced in place by the action menu.
//
// Reused later by the Join prompt when the user selects a Split as
// the right-side input — same picker, different consumer.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './pipelineCanvas.module.css';

export type SplitBranch = 'matched' | 'unmatched';

interface Props {
  /** Whether the picker is in compact (icons only) or expanded
   *  (icons + labels) state. Owned by the parent so a single
   *  hover-state-machine governs the picker AND the island it
   *  transitions into — no flicker on swap. */
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  /** Fired with the selected branch. The parent stores it and swaps
   *  this picker out for the HoverActionIsland anchored on that
   *  branch's output dataset. */
  onPick: (branch: SplitBranch) => void;
  /** Each branch is gated: if the corresponding output dataset id
   *  is null (Split not yet applied / failed mid-Apply), the option
   *  is disabled instead of hidden so the user still sees both
   *  possibilities. */
  matchedAvailable: boolean;
  unmatchedAvailable: boolean;
}

// True = matched branch (affirmative partition) — paints in the
// split family green so the picker reads as part of the same family.
// False = unmatched (negative partition) — red, classic mismatch.
const TRUE_COLOR  = '#15803d'; // green-700
const FALSE_COLOR = '#dc2626'; // red-600

export default function SplitBranchPicker({
  expanded, onExpandedChange, onPick,
  matchedAvailable, unmatchedAvailable,
}: Props) {
  return (
    <div
      className={`${styles.srcMenu} ${expanded ? styles.srcMenuExpanded : ''}`}
      onMouseEnter={() => onExpandedChange(true)}
      onMouseLeave={() => onExpandedChange(false)}
      // Same marker contract as HoverActionIsland — the document-level
      // mousedown listener in PipelineCanvas uses
      // `closest('[data-hover-island]')` to keep the picker open while
      // the user clicks inside it. Picking a branch immediately swaps
      // this node for the real island, but in the meantime the marker
      // prevents the click from dismissing both.
      data-hover-island
      role="menu"
      aria-label="Select split branch"
    >
      <button
        type="button"
        className={styles.srcMenuItem}
        role="menuitem"
        disabled={!matchedAvailable}
        aria-label="True branch"
        title={expanded ? undefined : 'True'}
        onClick={(e) => { e.stopPropagation(); onPick('matched'); }}
      >
        <span className={styles.srcMenuIcon}>
          {renderIconByName('tick', 14, TRUE_COLOR)}
        </span>
        {expanded && (
          <span className={styles.srcMenuLabel} style={{ color: TRUE_COLOR }}>True</span>
        )}
      </button>
      <button
        type="button"
        className={styles.srcMenuItem}
        role="menuitem"
        disabled={!unmatchedAvailable}
        aria-label="False branch"
        title={expanded ? undefined : 'False'}
        onClick={(e) => { e.stopPropagation(); onPick('unmatched'); }}
      >
        <span className={styles.srcMenuIcon}>
          {renderIconByName('cross', 14, FALSE_COLOR)}
        </span>
        {expanded && (
          <span className={styles.srcMenuLabel} style={{ color: FALSE_COLOR }}>False</span>
        )}
      </button>
    </div>
  );
}
