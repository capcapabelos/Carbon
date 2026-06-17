'use client';

// components/workspace/tabs/pipelines/PipelineTransformPathNode.tsx
// ═══════════════════════════════════════════════════════════════════
// Canvas-level artifact for a transform_path.
//
// Composes the canonical ArtifactCard with the transform-family
// vocabulary:
//
//   ┌────┬────────────────────────────────┐
//   │ 𝒫  │ Transform path (N)    [badge]  │  ← violet-tinted iconBox, BP `path` glyph
//   ├────┴────────────────────────────────┤
//   │ Schema errors / Running… / N cols   │  ← meta footer (variant per state)
//   └─────────────────────────────────────┘
//
// State is fully driven by `data`. The canvas hydration logic in
// PipelineCanvas fetches the transform_paths table on mount and feeds
// the latest status/columnCount/errorMessage into each node. After
// an Apply, the canvas re-fetches the row and re-renders.
//
// Click → toggles the hover island. Double-click → opens the editor
// pre-populated with the transform_path's saved widget snapshot.
// ═══════════════════════════════════════════════════════════════════

import React, { memo, useState } from 'react';
import { Handle, Position, type NodeProps, type Node as FlowNode } from 'reactflow';
import { usePipelineActions, useHoverIsland, useNodeReadMode, useNodeIsCheckpoint, useNodeCheckpointStrategy } from './pipelineActionsContext';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import HoverActionIsland from './HoverActionIsland';
import ArtifactEditPill from './ArtifactEditPill';
import ArtifactCard from './artifact/ArtifactCard';
import styles from './pipelineCanvas.module.css';

// Transform-family hue — Blueprint `path` glyph in violet-600 (#7C3AED).
// Used uniformly across artifact / canvas action / preview / detail
// editor so the transform concept reads as one visual family. Family
// identity holds in EVERY state (icon glyph + iconBox tint stay
// violet); the error/running states are communicated only by the
// card's border ring, alert badge, and footer text colour.
const TRANSFORM_COLOR = '#7C3AED';
const TRANSFORM_TINT  = 'rgba(124, 58, 237, 0.10)';

export type TransformPathStatus = 'pending' | 'running' | 'success' | 'error';

export interface PipelineTransformPathNodeData {
  /** UUID of the transform_paths row this node represents. */
  transformPathId: string;
  /** Display label — e.g. "Transform path (4)". */
  name: string;
  /** Current run state. Drives the meta-row variant + status badge. */
  status: TransformPathStatus;
  /** Column count of the materialised output. Set on `'success'`. */
  columnCount?: number;
  /** First ProblemReport.message of the failed Apply. Tooltipped on
   *  the status badge when status === 'error'. */
  errorMessage?: string;
  /** Source dataset feeding the chain. The canvas creates an edge
   *  from this dataset to the transform_path on hydration. */
  sourceDatasetId: string;
  /** Output dataset materialised by the latest successful Apply. */
  outputDatasetId?: string | null;
  /** Persisted WidgetState[] from the server. Carried on node data so
   *  the canvas can run client-side validators (Pipeline errors view,
   *  apply-all colour) without re-fetching. May be undefined right
   *  after creation (TP exists with empty snapshot) — callers must
   *  default to []. */
  widgetSnapshot?: import('@/lib/pipelines/transformSpecs').WidgetState[];
}

function PipelineTransformPathNodeImpl({
  id, data, selected,
}: NodeProps<PipelineTransformPathNodeData>) {
  const [menuExpanded, setMenuExpanded] = useState(false);
  const actions = usePipelineActions();
  const { openId, setOpenId } = useHoverIsland();
  const readMode = useNodeReadMode(id);
  const isCheckpoint = useNodeIsCheckpoint(id);
  const checkpointStrategy = useNodeCheckpointStrategy(id);
  const islandOpen = openId === id;

  // Action island targets the artifact's OUTPUT dataset — that's
  // what downstream operations attach to. Gated on the artifact
  // having actually been applied (no output dataset before that).
  const outputDatasetId = data.outputDatasetId;

  const isError   = data.status === 'error';
  const isRunning = data.status === 'running';
  const isPending = data.status === 'pending';

  // Meta row content per status. On error, show a constant label —
  // the full message lives in the badge tooltip + the editor + the
  // Pipeline errors tab. Pinning the artifact label keeps the node
  // a fixed width and avoids dumping raw compiler text on the canvas.
  const metaText = isError
    ? 'Schema errors'
    : isRunning
    ? 'Running…'
    : isPending
    ? 'Not applied yet'
    : typeof data.columnCount === 'number'
    ? `${data.columnCount} columns`
    : null;

  const statusTitle = isError
    ? (data.errorMessage ?? 'Apply failed — open the editor for details.')
    : isRunning
    ? 'Materialising…'
    : undefined;

  const handleOpen = () => {
    actions?.openTransformPath?.(data.transformPathId);
  };

  return (
    <div className={styles.tpNodeWrapper}>
      <ArtifactCard
        state={data.status}
        selected={selected}
        readMode={readMode}
        checkpoint={isCheckpoint}
        checkpointStrategy={checkpointStrategy}
        icon={renderIconByName('path', 18, TRANSFORM_COLOR)}
        iconTint={TRANSFORM_TINT}
        iconColor={TRANSFORM_COLOR}
        title={data.name}
        meta={metaText}
        statusTitle={statusTitle}
        onClick={() => setOpenId(islandOpen ? null : id)}
        onDoubleClick={handleOpen}
        handles={
          // Target on the left = the source dataset edge. Source on
          // the right = downstream consumers can connect (a future
          // transform_path or an output sink).
          <>
            <Handle type="target" position={Position.Left}  className={styles.handle} />
            <Handle type="source" position={Position.Right} className={styles.handle} />
          </>
        }
      />

      {/* Edit affordance — pill below the card. Visible only while
       *  the island is open; clicking opens the transform path
       *  editor. Hidden while running to prevent the user from
       *  opening the editor mid-materialisation. */}
      {islandOpen && !isRunning && (
        <ArtifactEditPill onClick={handleOpen} />
      )}

      {/* Downstream-action island — anchored to the right of the
       *  artifact. Targets the artifact's OUTPUT dataset so the user
       *  can chain another operation in one less click. */}
      {islandOpen && outputDatasetId && (
        <HoverActionIsland
          datasetId={outputDatasetId}
          sourceNodeId={id}
          displayName={data.name}
          sourceKind="transform_path"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
        />
      )}
    </div>
  );
}

export default memo(PipelineTransformPathNodeImpl);

// ─────────────────────────────────────────────── Hydration helper

/** Build a ReactFlow node entry from a transform_paths API row.
 *  Phase D's canvas hydration uses this to merge live transform_paths
 *  data with the persisted node positions in pipeline.spec.nodes.
 *  Position can be supplied explicitly (e.g. preserved from the saved
 *  spec) or generated fresh (e.g. when the row didn't exist in the
 *  spec yet — happens after a brand-new Apply). */
export function makeTransformPathNode(
  tp: {
    id: string;
    name: string;
    status: TransformPathStatus;
    column_count?: number | null;
    error_message?: string | null;
    source_dataset_id: string;
    output_dataset_id?: string | null;
    widget_snapshot?: unknown;
  },
  position: { x: number; y: number },
): FlowNode<PipelineTransformPathNodeData> {
  return {
    id: `transform_path_${tp.id}`,
    type: 'transform_path',
    position,
    data: {
      transformPathId: tp.id,
      name: tp.name,
      status: tp.status,
      columnCount: tp.column_count ?? undefined,
      errorMessage: tp.error_message ?? undefined,
      sourceDatasetId: tp.source_dataset_id,
      outputDatasetId: tp.output_dataset_id ?? null,
      // Only carry the snapshot when it's the WidgetState[] shape —
      // joins persist a JoinSpec object under the same column, and
      // the canvas's transform_path node never wants that. Type guard
      // keeps the data clean.
      widgetSnapshot: Array.isArray(tp.widget_snapshot)
        ? (tp.widget_snapshot as PipelineTransformPathNodeData['widgetSnapshot'])
        : undefined,
    },
  };
}
