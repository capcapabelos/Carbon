'use client';

// components/workspace/tabs/pipelines/PipelineSplitNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Canvas artifact for a SPLIT transform_path pair. A single visual
// node represents the operation; the matched + unmatched output
// datasets are exposed via TWO source handles on the right side. The
// node aggregates the status of both branches — either branch failing
// surfaces as 'error', either running surfaces as 'running'.
//
// Composes the canonical ArtifactCard:
//
//   ┌────┬────────────────────────────────┐
//   │ ⊞  │ Split                  [badge] │  ← green-tinted iconBox, BP `split-columns`
//   ├────┴────────────────────────────────┤
//   │ Schema errors / N columns / …       │  ← meta footer
//   ├─────────────────────────────────────┤
//   │ Input                               │  ← target handle id="in" (left edge)
//   ├─────────────────────────────────────┤
//   │                              True    │  ← source handle id="matched" (right edge)
//   ├─────────────────────────────────────┤
//   │                             False    │  ← source handle id="unmatched" (right edge)
//   └─────────────────────────────────────┘
//
// Double-click opens the split builder pre-populated via
// `usePipelineActions().openSplitForDataset?.(sourceDatasetId)` — the
// editor re-hydrates the spec from either branch's widget_snapshot
// (they're identical) and Apply re-runs `applySplitPath` atomically.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useEffect, useState } from 'react';
import { Handle, Position, type NodeProps, type Node as FlowNode } from 'reactflow';
import { usePipelineActions, useHoverIsland, useNodeReadMode, useNodeIsCheckpoint, useNodeCheckpointStrategy } from './pipelineActionsContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import HoverActionIsland from './HoverActionIsland';
import ArtifactEditPill from './ArtifactEditPill';
import ArtifactCard, { ArtifactHandleRow } from './artifact/ArtifactCard';
import SplitBranchPicker from './SplitBranchPicker';
import styles from './pipelineCanvas.module.css';

// Split-family hue — Blueprint `split-columns` glyph in green-800
// ("verde bosque", #166534). Family identity holds in every state
// (icon glyph + iconBox tint stay green); error/running are
// communicated by the card's border ring + alert badge + footer text
// colour only.
const SPLIT_COLOR = '#166534';
const SPLIT_TINT  = 'rgba(22, 101, 52, 0.10)';

export type SplitNodeStatus = 'pending' | 'running' | 'success' | 'error';

export interface PipelineSplitNodeData {
  /** Synthetic key for the pair — `${pipelineId}_${sourceDatasetId}`.
   *  Same value the descriptor uses for `nodeId`. */
  pairKey: string;
  /** Shared name across both branch rows (the spec is shared). */
  name: string;
  /** Combined status: error wins, then running, then pending, then
   *  success (only when both branches succeeded). */
  status: SplitNodeStatus;
  /** Per-branch metadata — used by the canvas's downstream-edge
   *  resolver to map a consumer's `source_dataset_id` to the right
   *  output handle. */
  sourceDatasetId: string;
  matchedTransformPathId: string;
  unmatchedTransformPathId: string;
  matchedOutputDatasetId: string | null;
  unmatchedOutputDatasetId: string | null;
  matchedRowCount?: number;
  unmatchedRowCount?: number;
  columnCount?: number;
  errorMessage?: string;
  /** Persisted SplitSpec from the server. Same rationale as the
   *  transform_path node's widgetSnapshot: lets the canvas's Pipeline
   *  errors view validate locally without a refetch. */
  widgetSnapshot?: import('@/lib/pipelines/splitSpec').SplitSpec;
}

// Pixel offsets for the four handles, anchored to the row layout.
// Derived from the new ArtifactCard geometry:
//   border(2) + header(32) + divider(1.5) + footer(~34) + divider(1.5) = 71  → top of row 1
//   row(28) + divider(1.5)                                              = 29.5 step between rows
// Three handle rows in the order: Input (row 1), True (row 2), False (row 3).
// Centres land at 71+14=85 (Input), 71+29.5+14=114.5 (True),
// 71+59+14=144 (False).
const HANDLE_IN_TOP        = 85;
const HANDLE_MATCHED_TOP   = 115; // True
const HANDLE_UNMATCHED_TOP = 144; // False

type PendingBranchAction = 'transform' | 'split' | 'join';

function PipelineSplitNodeImpl({
  id, data, selected,
}: NodeProps<PipelineSplitNodeData>) {
  const [menuExpanded, setMenuExpanded] = useState(false);
  // Inverted hover-island flow: when the island opens we show the
  // regular HoverActionIsland directly (anchored on the matched
  // branch as the canonical default). The branch picker only kicks
  // in AFTER the user clicks one of Transform / Split / Join — at
  // that point we need to disambiguate which output dataset is the
  // source. Output bypasses this entirely: the user clicks Output →
  // outputs sub-menu opens → output gets created anchored to the
  // default matched branch with no extra step.
  const [pendingAction, setPendingAction] = useState<PendingBranchAction | null>(null);
  const actions = usePipelineActions();
  const { openId, setOpenId } = useHoverIsland();
  const readMode = useNodeReadMode(id);
  const isCheckpoint = useNodeIsCheckpoint(id);
  const checkpointStrategy = useNodeCheckpointStrategy(id);
  const islandOpen = openId === id;

  // Drop any in-flight branch selection when the island unmounts so
  // the next open is a clean re-pick. Without this, the previous
  // pending state would leak into the next session (and into other
  // splits if openId moves to a different node).
  useEffect(() => {
    if (!islandOpen) {
      setPendingAction(null);
      setMenuExpanded(false);
    }
  }, [islandOpen]);

  // Canonical default the action island anchors on while the user
  // hasn't picked a branch yet. The Output sub-menu uses this id to
  // create new outputs anchored to the matched branch — matches the
  // spec ("output no aplica" — Output skips the branch picker and
  // defaults to the affirmative partition).
  const defaultBranchDatasetId = data.matchedOutputDatasetId;

  const isError   = data.status === 'error';
  const isRunning = data.status === 'running';
  const isPending = data.status === 'pending';

  // Footer text per state. Only the column count surfaces on success —
  // matched/unmatched row totals are noise on the canvas; the user can
  // open the editor or the bottom panel preview for per-branch counts.
  // Matches the dataset / transform_path / join footer contract.
  let metaText: React.ReactNode = null;
  if (isError) {
    metaText = 'Schema errors';
  } else if (isRunning) {
    metaText = 'Running…';
  } else if (isPending) {
    metaText = 'Not applied yet';
  } else if (typeof data.columnCount === 'number') {
    metaText = `${data.columnCount} columns`;
  }

  const statusTitle = isError
    ? (data.errorMessage ?? 'Apply failed — open the editor for details.')
    : isRunning
    ? 'Materialising…'
    : undefined;

  const handleOpen = () => {
    // Same action the dataset-level context menu uses — the Split
    // builder reuses it for re-edit because the spec is recovered
    // server-side from the existing pair's widget_snapshot keyed by
    // (pipeline, source). No separate openSplit action needed.
    actions?.openSplitForDataset?.(data.sourceDatasetId);
  };

  return (
    <div className={styles.tpNodeWrapper}>
      <ArtifactCard
        state={data.status}
        selected={selected}
        readMode={readMode}
        checkpoint={isCheckpoint}
        checkpointStrategy={checkpointStrategy}
        icon={renderIconByName('split-columns', 18, SPLIT_COLOR)}
        iconTint={SPLIT_TINT}
        iconColor={SPLIT_COLOR}
        title="Split"
        meta={metaText}
        statusTitle={statusTitle}
        onClick={() => setOpenId(islandOpen ? null : id)}
        onDoubleClick={handleOpen}
        handleRows={
          // Three labelled rows: single Input (left), two outputs
          // True / False (right). The visible port for each row is
          // the ReactFlow Handle anchored to the card edge — no
          // internal bullets, the row only carries the label.
          <>
            <ArtifactHandleRow label="Input" align="left" />
            <ArtifactHandleRow label="True"  align="right" />
            <ArtifactHandleRow label="False" align="right" />
          </>
        }
        handles={
          <>
            <Handle
              id="in"
              type="target"
              position={Position.Left}
              className={styles.joinHandle}
              style={{ top: HANDLE_IN_TOP }}
            />
            <Handle
              id="matched"
              type="source"
              position={Position.Right}
              className={styles.joinHandleSource}
              style={{ top: HANDLE_MATCHED_TOP }}
            />
            <Handle
              id="unmatched"
              type="source"
              position={Position.Right}
              className={styles.joinHandleSource}
              style={{ top: HANDLE_UNMATCHED_TOP }}
            />
          </>
        }
      />

      {islandOpen && !isRunning && (
        <ArtifactEditPill onClick={handleOpen} />
      )}

      {/* Hover flow (inverted from the legacy "pick branch first"):
       *
       *    A. HoverActionIsland mounts FIRST, anchored on the matched
       *       branch as the canonical default. Output and its sub-menu
       *       use this anchor directly — outputs anchor to the
       *       affirmative partition, no extra step required.
       *
       *    B. When the user clicks Transform / Split / Join we
       *       intercept via the island's per-action overrides and
       *       set `pendingAction`. That swaps the island for the
       *       SplitBranchPicker so the user can disambiguate which
       *       branch is the source for the new operation.
       *
       *    C. Once a branch is picked, the corresponding action fires
       *       with the matching output_dataset_id and the island
       *       closes (handleBranchPick).
       *
       *  Both steps share `menuExpanded` so the compact ↔ expanded
       *  motion stays uninterrupted across the swap. */}
      {islandOpen && pendingAction === null && (
        <HoverActionIsland
          datasetId={defaultBranchDatasetId ?? ''}
          sourceNodeId={id}
          displayName={data.name}
          sourceKind="pipeline_split"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
          onTransform={() => setPendingAction('transform')}
          onSplit={() => setPendingAction('split')}
          onJoin={() => setPendingAction('join')}
        />
      )}
      {islandOpen && pendingAction !== null && (
        <SplitBranchPicker
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
          matchedAvailable={!!data.matchedOutputDatasetId}
          unmatchedAvailable={!!data.unmatchedOutputDatasetId}
          onPick={(branch) => {
            const datasetId = branch === 'matched'
              ? data.matchedOutputDatasetId
              : data.unmatchedOutputDatasetId;
            if (!datasetId) return;
            const branchLabel = branch === 'matched' ? 'True' : 'False';
            if (pendingAction === 'transform') {
              actions?.openTransformForDataset(datasetId);
            } else if (pendingAction === 'split') {
              actions?.openSplitForDataset(datasetId);
            } else if (pendingAction === 'join') {
              actions?.openJoinForDataset({
                id: datasetId,
                display: `${data.name} · ${branchLabel}`,
                kind: 'pipeline_split',
                sourceHandle: branch,
              });
            }
            setPendingAction(null);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}


export default memo(PipelineSplitNodeImpl);

// ─────────────────────────────────────────────── Hydration helper

export function makeSplitNode(
  data: PipelineSplitNodeData,
  position: { x: number; y: number },
): FlowNode<PipelineSplitNodeData> {
  return {
    id: `pipeline_split_${data.pairKey}`,
    type: 'pipeline_split',
    position,
    data,
  };
}
