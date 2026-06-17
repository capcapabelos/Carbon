'use client';

import React, { memo, useState } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import HoverActionIsland from './HoverActionIsland';
import { useHoverIsland, useNodeReadMode } from './pipelineActionsContext';
import ArtifactCard from './artifact/ArtifactCard';
import type { ReadMode } from '@/lib/pipelines/readMode';
import { INTERMEDIATE_DATASET_COLOR, INTERMEDIATE_DATASET_TINT } from '@/lib/icons/dataset';
import styles from './pipelineCanvas.module.css';

export interface PipelineDatasetNodeData {
  schema?: string;
  table: string;
  columnCount?: number;
  datasetId?: string;
  sourceId?: string;
  /** Requested input computation mode. Persisted on the node (rides
   *  the spec autosave → pipelines.spec JSONB), restored on refresh.
   *  Missing → snapshot (the default). As a leaf input this IS the
   *  node's mode; the canvas propagates it downstream to every
   *  artifact (see `propagateReadModes`). */
  defaultReadMode?: ReadMode;
  /** This source node references an INTERMEDIATE (utilitarian) dataset —
   *  render the `th` glyph in muted grey + an "Intermediate" chip. Set
   *  from the dataset's `is_intermediate` (see lib/datasets/intermediate).
   *  Normally false: post-filter pickers don't offer intermediates as
   *  fresh sources, so this lights up only for legacy / cross-referenced
   *  nodes. */
  intermediate?: boolean;
}

// Dataset family hue (#2D8659) reused from the workspace shell Datasets
// tab chip so the artifact reads as "this is a dataset" at a glance.
const DATASET_TINT  = 'rgba(45, 134, 89, 0.10)';
const DATASET_COLOR = '#2D8659';

function PipelineDatasetNodeImpl({ id, data, selected }: NodeProps<PipelineDatasetNodeData>) {
  // Local "labels visible" state for the island — driven by hover
  // WITHIN the island, separate from the global open/closed state
  // which now lives in HoverIslandContext.
  const [menuExpanded, setMenuExpanded] = useState(false);
  const { openId, setOpenId } = useHoverIsland();
  const readMode = useNodeReadMode(id);
  const islandOpen = openId === id;

  const display = data.schema
    ? `"${data.schema}"."${data.table}"`
    : data.table;

  const datasetId = data.datasetId;

  const meta = typeof data.columnCount === 'number'
    ? `${data.columnCount} column${data.columnCount === 1 ? '' : 's'}`
    : null;

  // Intermediate sources render the same `th` glyph drained to grey + an
  // "Intermediate" chip so they read as scaffolding, not deliberate inputs.
  const isIntermediate = !!data.intermediate;
  const tint  = isIntermediate ? INTERMEDIATE_DATASET_TINT  : DATASET_TINT;
  const color = isIntermediate ? INTERMEDIATE_DATASET_COLOR : DATASET_COLOR;

  return (
    <div className={styles.dsNodeWrapper}>
      <ArtifactCard
        selected={selected}
        icon={renderIconByName('th', 18, color)}
        iconTint={tint}
        iconColor={color}
        title={display}
        meta={meta}
        intermediate={isIntermediate}
        readMode={readMode}
        onClick={() => setOpenId(islandOpen ? null : id)}
        handles={
          // Datasets are sources for downstream operations (Transform
          // paths, Joins, Splits) — they only emit edges, they don't
          // receive them.
          <Handle type="source" position={Position.Right} className={styles.handle} />
        }
      />

      {islandOpen && datasetId && (
        <HoverActionIsland
          datasetId={datasetId}
          sourceNodeId={id}
          displayName={display}
          sourceKind="dataset"
          expanded={menuExpanded}
          onExpandedChange={setMenuExpanded}
        />
      )}
    </div>
  );
}

export default memo(PipelineDatasetNodeImpl);
