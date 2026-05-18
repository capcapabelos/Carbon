'use client';

// components/workspace/tabs/pipelines/HoverActionIsland.tsx
// ═══════════════════════════════════════════════════════════════════
// Reusable hover affordance for dataset + artifact nodes. Two-mode
// island:
//
//   ops      → Transform · Split · Join · Output
//   outputs  → New dataset · New object type · New time series sync
//
// Clicking "Output" in the ops mode FLIPS the island to outputs mode
// (the buttons are replaced in place — no back arrow, no nested
// flyout). The mode resets when the island unmounts (the parent's
// `expanded` flag goes false → the cursor truly left the wrapper),
// so the next hover starts fresh in ops mode.
//
// The component takes no opinion on placement — the caller renders
// it inside its node wrapper conditional on hover state, and the
// `.srcMenu` CSS handles the absolute positioning.
// ═══════════════════════════════════════════════════════════════════

import React, { useState } from 'react';
import { usePipelineActions } from './PipelineCanvas';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './pipelineCanvas.module.css';

// Per-family hues. See PipelineTransformPathNode / PipelineSplitNode /
// PipelineJoinNode / PipelineOutputNode for the full rationale — one
// colour per operation type, used across artifact / canvas action /
// hover island / preview / detail editor so each concept reads as one
// visual family. The label text in each menu item picks up the
// matching colour so the colour-coding is the affordance, not just
// the glyph.
const TRANSFORM_COLOR = '#7C3AED'; // violet-600
const SPLIT_COLOR     = '#166534'; // green-800 ("verde bosque")
const JOIN_COLOR      = '#14B8A6'; // teal-500 ("turquesa")
// Output family — every output subkind (dataset / object_type /
// time_series) shares the same gold while inside the island. The
// kind-specific family colours kick in once the artifact lands on
// the canvas (see PipelineOutputNode); inside the menu the gold reads
// as "this is the output / sink area" without splintering into
// three competing hues at this small size.
const OUTPUT_COLOR    = '#D97706'; // amber-600 ("dorado")

type IslandMode = 'ops' | 'outputs';

interface MenuItem {
  id: string;
  icon: React.ReactNode;
  label: string;
  /** Label colour — applied via inline style so each item can sit in
   *  the same neutral row chrome while reading colour-coded. Falls
   *  back to the row's default text colour when undefined. */
  color?: string;
  onClick?: () => void;
}

interface Props {
  /** The dataset id this island operates on. For artifact nodes,
   *  this is the artifact's output dataset (the user's downstream
   *  attaches off the artifact's output, not its input). */
  datasetId: string;
  /** The CANVAS node id of the source. For dataset nodes this is
   *  the same as `datasetId`; for artifact nodes (transform_path /
   *  pipeline_join / pipeline_split) it's the artifact's node id —
   *  needed because the artifact's output dataset doesn't have its
   *  own canvas node, so output endpoints anchor + edge-wire against
   *  the artifact directly. */
  sourceNodeId: string;
  /** Display label for the Join opener. The Join prompt uses it as
   *  the left-input chip. Pass the artifact's name (or the dataset's
   *  table) — falls back to the bare datasetId in the worst case. */
  displayName: string;
  /** Whether the island is in expanded (labels visible) state. Owned
   *  by the parent so a single hover-state-machine governs both the
   *  node card AND the island. */
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
}

export default function HoverActionIsland({
  datasetId, sourceNodeId, displayName, expanded, onExpandedChange,
}: Props) {
  const [mode, setMode] = useState<IslandMode>('ops');
  const actions = usePipelineActions();

  const opsItems: MenuItem[] = [
    { id: 'transform', icon: renderIconByName('path', 14, TRANSFORM_COLOR), label: 'Transform',
      color: TRANSFORM_COLOR,
      onClick: () => actions?.openTransformForDataset(datasetId) },
    { id: 'split',     icon: renderIconByName('split-columns', 14, SPLIT_COLOR), label: 'Split',
      color: SPLIT_COLOR,
      onClick: () => actions?.openSplitForDataset(datasetId) },
    { id: 'join',      icon: renderIconByName('join-table', 14, JOIN_COLOR), label: 'Join',
      color: JOIN_COLOR,
      onClick: () => actions?.openJoinForDataset(datasetId, displayName) },
    // Output click does NOT call an action — it flips the island
    // into outputs mode. The three downstream output kinds become
    // the new visible set; the user clicks one to actually create.
    { id: 'output',    icon: renderIconByName('add', 14, OUTPUT_COLOR), label: 'Output',
      color: OUTPUT_COLOR,
      onClick: () => setMode('outputs') },
  ];

  // Outputs mode keeps the BP glyphs that mirror PipelineOutputNode
  // but paints them ALL in the output gold — at island scale the
  // kind-specific family colours (green / amber / red) splinter into
  // visual noise; reading the menu as "this whole strip is the
  // output area" works better. Family colours return once the
  // artifact is actually placed on the canvas.
  const outputsItems: MenuItem[] = [
    { id: 'new-dataset',     icon: renderIconByName('th-add', 14, OUTPUT_COLOR), label: 'New dataset',
      color: OUTPUT_COLOR,
      onClick: () => actions?.createDatasetOutput?.(sourceNodeId, datasetId) },
    { id: 'new-object-type', icon: renderIconByName('cube', 14, OUTPUT_COLOR), label: 'New object type',
      color: OUTPUT_COLOR,
      onClick: () => actions?.createObjectTypeOutput?.(sourceNodeId, datasetId) },
    { id: 'new-time-series', icon: renderIconByName('timeline-line-chart', 14, OUTPUT_COLOR), label: 'New time series sync',
      color: OUTPUT_COLOR,
      onClick: () => actions?.createTimeSeriesOutput?.(sourceNodeId, datasetId) },
  ];

  const items = mode === 'ops' ? opsItems : outputsItems;

  return (
    <div
      className={`${styles.srcMenu} ${expanded ? styles.srcMenuExpanded : ''}`}
      onMouseEnter={() => onExpandedChange(true)}
      onMouseLeave={() => onExpandedChange(false)}
      // Marker attribute: the document-level mousedown listener in
      // PipelineCanvas uses `target.closest('[data-hover-island]')` to
      // distinguish clicks inside the island (keep open) from clicks
      // elsewhere on the canvas (close). DO NOT remove without
      // updating that listener — without this attribute every button
      // click would dismiss the island before its handler runs.
      data-hover-island
      role="menu"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={styles.srcMenuItem}
          role="menuitem"
          aria-label={item.label}
          title={expanded ? undefined : item.label}
          onClick={(e) => { e.stopPropagation(); item.onClick?.(); }}
        >
          <span className={styles.srcMenuIcon}>{item.icon}</span>
          {expanded && (
            <span
              className={styles.srcMenuLabel}
              style={item.color ? { color: item.color } : undefined}
            >
              {item.label}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
