// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphCanvasToolbar.tsx
// ═══════════════════════════════════════════════════════════════════
// Floating action pill that lives at the top-center of GraphCanvas.
// Holds the small set of canvas-level operations the user reaches for
// constantly: spawn an isolated node, clear selection, fit the view,
// delete selected. Purely presentational — every action is a callback
// owned by the parent so the canvas refs stay the source of truth.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './graphCanvasToolbar.module.css';

export interface GraphCanvasToolbarProps {
  onAddNode: () => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onZoomToFit: () => void;

  // ── New construction actions ────────────────────────────────────
  /** Toggle interactive linking mode. When active the next two node
   *  clicks on the canvas create a directed edge between them. */
  onToggleLinking: () => void;
  /** Reactive flag — drives the link button's active visual state. */
  linkingMode: boolean;

  /** Number of currently selected nodes — drives enabled/disabled state. */
  selectedCount: number;
  /** Whether a single edge is currently selected. Edges live in their
   *  own slot (not in the node selection set), so the toolbar tracks
   *  this separately to enable Delete / Clear from the edge path. */
  hasEdgeSelection?: boolean;
}

export default function GraphCanvasToolbar({
  onAddNode,
  onClearSelection,
  onDeleteSelected,
  onZoomToFit,
  onToggleLinking,
  linkingMode,
  selectedCount,
  hasEdgeSelection = false,
}: GraphCanvasToolbarProps) {
  const hasNodeSelection = selectedCount > 0;
  // Anything-selected — drives the Clear / Delete affordances which
  // don't care whether the picked thing is a node or an edge.
  const hasAnySelection = hasNodeSelection || hasEdgeSelection;

  return (
    <div className={styles.root} role="toolbar" aria-label="Canvas tools">
      <ToolButton
        icon="new-object"
        title="Add node"
        ariaLabel="Add isolated node at the centre of the view"
        onClick={onAddNode}
      />

      <ToolButton
        icon="select"
        title={
          hasNodeSelection
            ? `Clear selection (${selectedCount})`
            : hasEdgeSelection
            ? 'Clear edge selection'
            : 'Selection'
        }
        ariaLabel="Clear selection"
        onClick={onClearSelection}
        active={hasAnySelection}
        disabled={!hasAnySelection}
      />

      <ToolButton
        icon="zoom-to-fit"
        title="Fit view"
        ariaLabel="Fit graph in viewport"
        onClick={onZoomToFit}
      />

      <span className={styles.divider} aria-hidden />

      {/* ── Construction group ─────────────────────────────────── */}
      <ToolButton
        icon="one-to-one"
        iconSize={20}
        iconRotate={45}
        badgeIcon="symbol-cross"
        title={
          linkingMode
            ? 'Linking — click source then target (or click empty canvas to cancel)'
            : 'Create a relationship'
        }
        ariaLabel="Toggle interactive linking mode"
        onClick={onToggleLinking}
        active={linkingMode}
      />

      <span className={styles.divider} aria-hidden />

      <ToolButton
        icon="trash"
        title={
          hasNodeSelection
            ? `Delete selected (${selectedCount})`
            : hasEdgeSelection
            ? 'Delete edge'
            : 'Delete'
        }
        ariaLabel="Delete selection"
        onClick={onDeleteSelected}
        disabled={!hasAnySelection}
        danger
      />

    </div>
  );
}

// ─── Single icon button ──────────────────────────────────────────
function ToolButton({
  icon,
  title,
  ariaLabel,
  onClick,
  disabled,
  active,
  danger,
  iconSize = 16,
  iconRotate = 0,
  badgeIcon,
}: {
  icon: string;
  title: string;
  ariaLabel: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  /** Override icon pixel size (default 16). */
  iconSize?: number;
  /** Optional rotation in degrees applied to the icon glyph only. */
  iconRotate?: number;
  /** Optional small BP icon overlaid in the bottom-right as a badge. */
  badgeIcon?: string;
}) {
  const cls = [
    styles.btn,
    active ? styles.btnActive : '',
    danger ? styles.btnDanger : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Wrap the icon so transform/rotation only affects the glyph, never
  // the button hit-area or layout.
  const iconWrapStyle: React.CSSProperties = {
    display: 'inline-flex',
    transform: iconRotate ? `rotate(${iconRotate}deg)` : undefined,
    transformOrigin: 'center',
  };

  return (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
    >
      <span style={iconWrapStyle}>
        {renderIconByName(icon, iconSize, 'currentColor')}
      </span>
      {badgeIcon && (
        <span className={styles.badge} aria-hidden>
          {renderIconByName(badgeIcon, 11, 'currentColor')}
        </span>
      )}
    </button>
  );
}
