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
import { usePipelineActions } from './pipelineActionsContext';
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
const SPLIT_COLOR     = '#5cb87f'; // pastel green (shared with Join)
const JOIN_COLOR      = '#5cb87f'; // pastel green (shared with Split)
// Output family — both output subkinds (dataset / object_type)
// share the same gold while inside the island. The kind-specific
// family colours kick in once the artifact lands on the canvas
// (see PipelineOutputNode); inside the menu the gold reads as
// "this is the output / sink area" without splintering into
// competing hues at this small size.
const OUTPUT_COLOR    = '#D97706'; // amber-600 ("dorado")
const MODEL_COLOR     = '#8B5CF6'; // violet-500 — model family (matches PipelineModelNode)
const CLAUDE_COLOR    = '#D97757'; // Claude brand orange (matches public/logos/claude.svg)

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
   *  table) — for splits, append the branch suffix yourself (e.g.
   *  `Split (2) · True`). */
  displayName: string;
  /** Kind of upstream artifact this island is anchored on. Drives the
   *  family icon in the Join prompt's Left chip. Defaults to
   *  'dataset' for backwards compatibility. */
  sourceKind?: 'dataset' | 'transform_path' | 'pipeline_join' | 'pipeline_split' | 'model';
  /** Only used when `sourceKind='pipeline_split'`. Propagated to the
   *  Join entry so the prompt can show "True"/"False" affordances and
   *  the canvas wiring can resolve the correct branch handle. */
  sourceBranch?: 'matched' | 'unmatched';
  /** Whether the island is in expanded (labels visible) state. Owned
   *  by the parent so a single hover-state-machine governs both the
   *  node card AND the island. */
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  /** Optional overrides for the Transform / Split / Join actions.
   *  When provided, called INSTEAD of the default
   *  `actions.openXForDataset(datasetId)` — used by callers that need
   *  to inject an intermediate step (e.g. PipelineSplitNode showing a
   *  True/False picker before resolving the source dataset id).
   *  Output is intentionally not overridable here: the outputs
   *  sub-menu always fires the standard `createXOutput` actions with
   *  whatever `datasetId` the island was anchored on. */
  onTransform?: () => void;
  onSplit?: () => void;
  onJoin?: () => void;
  /** Restrict + order the ops menu to these ids. Omit = all six. Used by the
   *  unstructured-dataset artifact, which only offers a subset. */
  ops?: Array<'split' | 'join' | 'transform' | 'trained-model' | 'explain' | 'output'>;
  /** Restrict + order the outputs submenu. Omit = both. */
  outputs?: Array<'new-dataset' | 'new-object-type'>;
}

export default function HoverActionIsland({
  datasetId, sourceNodeId, displayName, sourceKind, sourceBranch, expanded, onExpandedChange,
  onTransform, onSplit, onJoin, ops, outputs,
}: Props) {
  const [mode, setMode] = useState<IslandMode>('ops');
  const actions = usePipelineActions();

  // Each T/S/J action prefers a caller-provided override; falls back
  // to the canonical PipelineActions dispatch when undefined. Output
  // has no override path on purpose (see Props docs).
  const allOps: MenuItem[] = [
    { id: 'split',     icon: renderIconByName('split-columns', 14, SPLIT_COLOR), label: 'Split',
      color: SPLIT_COLOR,
      onClick: () => onSplit
        ? onSplit()
        : actions?.openSplitForDataset(datasetId) },
    { id: 'join',      icon: renderIconByName('join-table', 14, JOIN_COLOR), label: 'Join',
      color: JOIN_COLOR,
      onClick: () => onJoin
        ? onJoin()
        : actions?.openJoinForDataset({
            id: datasetId,
            display: displayName,
            kind: sourceKind ?? 'dataset',
            sourceHandle: sourceBranch,
          }) },
    { id: 'transform', icon: renderIconByName('path', 14, TRANSFORM_COLOR), label: 'Transform',
      color: TRANSFORM_COLOR,
      onClick: () => onTransform
        ? onTransform()
        : actions?.openTransformForDataset(datasetId) },
    // Model family (violet). "Trained model" = spawn/attach a model that
    // consumes this dataset; "Explain" = AI explanation of the artifact.
    // Both dispatch optional actions, so they no-op gracefully until the
    // host pipeline wires them.
    { id: 'trained-model', icon: renderIconByName('learning', 14, MODEL_COLOR), label: 'Trained model',
      color: MODEL_COLOR,
      onClick: () => actions?.createModelForDataset?.(datasetId) },
    { id: 'explain',       icon: <img src="/logos/claude.svg" width={14} height={14} alt="" />, label: 'Explain',
      color: CLAUDE_COLOR,
      onClick: () => actions?.explainForDataset?.(datasetId) },
    // Output click does NOT call an action — it flips the island into
    // outputs mode. Kept LAST so the data/model ops read top-to-bottom
    // before the sink.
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
  const allOutputs: MenuItem[] = [
    { id: 'new-dataset',     icon: renderIconByName('th-add', 14, OUTPUT_COLOR), label: 'New dataset',
      color: OUTPUT_COLOR,
      onClick: () => actions?.createDatasetOutput?.(sourceNodeId, datasetId) },
    { id: 'new-object-type', icon: renderIconByName('cube', 14, OUTPUT_COLOR), label: 'New object type',
      color: OUTPUT_COLOR,
      onClick: () => actions?.createObjectTypeOutput?.(sourceNodeId, datasetId) },
  ];

  // Optional whitelist+order from the caller (e.g. the unstructured dataset
  // offers only Transform/Split/Explain/Output, and just New dataset).
  const opsItems = ops
    ? ops.map((id) => allOps.find((it) => it.id === id)).filter((x): x is MenuItem => !!x)
    : allOps;
  const outputsItems = outputs
    ? outputs.map((id) => allOutputs.find((it) => it.id === id)).filter((x): x is MenuItem => !!x)
    : allOutputs;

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
