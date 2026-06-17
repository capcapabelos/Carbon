'use client';

// components/workspace/tabs/pipelines/PipelineJoinNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Canvas artifact for a JOIN transform_path (source_dataset_right
// IS NOT NULL). Composes the canonical ArtifactCard with two labelled
// handle rows so the DAG visually reflects the dual-input shape:
//
//   ┌────┬────────────────────────────────┐
//   │ ⊞  │ Join                  [badge]  │  ← teal-tinted iconBox, BP `join-table`
//   ├────┴────────────────────────────────┤
//   │ Schema errors / N rows · M cols     │  ← meta footer (variant per state)
//   ├─────────────────────────────────────┤
//   │ ◯ Left dataset                       │  ← target handle id="left"
//   ├─────────────────────────────────────┤
//   │ ◯ Right dataset                      │  ← target handle id="right"
//   └─────────────────────────────────────┘
//                                          ◯ ← source handle id="out"
//
// State is driven by `data`. The canvas's `pipelineJoinArtifact`
// descriptor reads `transform_paths` rows where `source_dataset_right`
// is non-null and feeds them through this node.
//
// Double-click opens the join builder pre-populated via
// `usePipelineActions().openJoin?.(id)`.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useState } from 'react';
import { Handle, Position, type NodeProps, type Node as FlowNode } from 'reactflow';
import { usePipelineActions, useHoverIsland, useNodeReadMode, useNodeIsCheckpoint, useNodeCheckpointStrategy } from './pipelineActionsContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import HoverActionIsland from './HoverActionIsland';
import ArtifactEditPill from './ArtifactEditPill';
import ArtifactCard, { ArtifactHandleRow } from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';

// Join-family hue — Blueprint `join-table` glyph in green-800 (#166534,
// "verde bosque", shared with Split). Family identity holds in every
// state (icon glyph + iconBox tint stay green); error/running are
// communicated by the card's border ring + alert badge + footer text
// colour only.
const JOIN_COLOR = '#166534';
const JOIN_TINT  = 'rgba(22, 101, 52, 0.10)';

export type JoinNodeStatus = 'pending' | 'running' | 'success' | 'error';

export interface PipelineJoinNodeData {
  transformPathId: string;
  /** Persisted name. Not shown in the header (which always reads
   *  "Join" to mirror Foundry's pattern) but kept for the editor +
   *  Files tab. */
  name: string;
  status: JoinNodeStatus;
  columnCount?: number;
  rowCount?: number;
  errorMessage?: string;
  /** Both source datasets. The canvas's edge synthesis reads these
   *  to draw the two inbound edges. */
  sourceDatasetId: string;
  sourceDatasetRight: string;
  outputDatasetId?: string | null;
}

// Pixel offsets for the three handles, anchored to the right row in
// the layout. Derived from the new ArtifactCard geometry:
//   border(2) + header(32) + divider(1.5) + footer(~34) + divider(1.5) = 71  → top of row 1
//   row(28) + divider(1.5)                                              = 29.5 step between rows
// Centres land at 71+14=85 (left input), 71+29.5+14=114.5 (right input).
// Output handle sits midway between the two inputs at ~100.
const HANDLE_LEFT_TOP  = 85;
const HANDLE_RIGHT_TOP = 115;
const HANDLE_OUT_TOP   = 100;

function PipelineJoinNodeImpl({
  id, data, selected,
}: NodeProps<PipelineJoinNodeData>) {
  const [menuExpanded, setMenuExpanded] = useState(false);
  const actions = usePipelineActions();
  const { openId, setOpenId } = useHoverIsland();
  const readMode = useNodeReadMode(id);
  const isCheckpoint = useNodeIsCheckpoint(id);
  const checkpointStrategy = useNodeCheckpointStrategy(id);
  const islandOpen = openId === id;

  const outputDatasetId = data.outputDatasetId;

  const isError   = data.status === 'error';
  const isRunning = data.status === 'running';
  const isPending = data.status === 'pending';

  // Footer text per state. On success we only surface the column
  // count — rows count is omitted intentionally (row totals are noise
  // on the canvas; the user can open the editor or the bottom panel
  // preview for that). Matches the dataset / transform_path footer
  // contract, keeping the artifact family consistent.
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
    actions?.openJoin?.(data.transformPathId);
  };

  return (
    <div className={styles.tpNodeWrapper}>
      <ArtifactCard
        state={data.status}
        selected={selected}
        readMode={readMode}
        checkpoint={isCheckpoint}
        checkpointStrategy={checkpointStrategy}
        icon={renderIconByName('join-table', 18, JOIN_COLOR)}
        iconTint={JOIN_TINT}
        iconColor={JOIN_COLOR}
        title="Join"
        meta={metaText}
        statusTitle={statusTitle}
        onClick={() => setOpenId(islandOpen ? null : id)}
        onDoubleClick={handleOpen}
        handleRows={
          <>
            <ArtifactHandleRow label="Left dataset" align="left" />
            <ArtifactHandleRow label="Right dataset" align="left" />
          </>
        }
        handles={
          // Two target handles on the left side at distinct vertical
          // positions. ReactFlow uses `id` to match `targetHandle` on
          // edges, so the artifact descriptor's `toEdges` emits
          // `targetHandle: 'left'` or `'right'` to keep the visual
          // connection accurate even after node moves.
          <>
            <Handle
              id="left"
              type="target"
              position={Position.Left}
              className={styles.joinHandle}
              style={{ top: HANDLE_LEFT_TOP }}
            />
            <Handle
              id="right"
              type="target"
              position={Position.Left}
              className={styles.joinHandle}
              style={{ top: HANDLE_RIGHT_TOP }}
            />
            <Handle
              id="out"
              type="source"
              position={Position.Right}
              className={styles.joinHandleSource}
              style={{ top: HANDLE_OUT_TOP }}
            />
          </>
        }
      />

      {islandOpen && !isRunning && (
        <ArtifactEditPill onClick={handleOpen} />
      )}

      {/* Downstream-action island — targets the join's output dataset
       *  so the user can chain another operation in one less click. */}
      {islandOpen && outputDatasetId && (
        <HoverActionIsland
          datasetId={outputDatasetId}
          sourceNodeId={id}
          displayName={data.name}
          sourceKind="pipeline_join"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
        />
      )}
    </div>
  );
}

export default memo(PipelineJoinNodeImpl);

// ─────────────────────────────────────────────── Hydration helper

/** Build a ReactFlow node entry from a transform_paths API row that
 *  represents a join (source_dataset_right is non-null). Used by the
 *  pipelineJoinArtifact descriptor. */
export function makeJoinNode(
  tp: {
    id: string;
    name: string;
    status: JoinNodeStatus;
    column_count?: number | null;
    row_count?: number | null;
    error_message?: string | null;
    source_dataset_id: string;
    source_dataset_right: string;
    output_dataset_id?: string | null;
  },
  position: { x: number; y: number },
): FlowNode<PipelineJoinNodeData> {
  return {
    id: `pipeline_join_${tp.id}`,
    type: 'pipeline_join',
    position,
    data: {
      transformPathId:    tp.id,
      name:               tp.name,
      status:             tp.status,
      columnCount:        tp.column_count ?? undefined,
      rowCount:           tp.row_count ?? undefined,
      errorMessage:       tp.error_message ?? undefined,
      sourceDatasetId:    tp.source_dataset_id,
      sourceDatasetRight: tp.source_dataset_right,
      outputDatasetId:    tp.output_dataset_id ?? null,
    },
  };
}
