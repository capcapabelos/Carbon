'use client';

// components/workspace/tabs/pipelines/PipelineEdge.tsx
// ═══════════════════════════════════════════════════════════════════
// Custom edge renderer for the pipeline canvas — replaces the default
// `straight` / `smoothstep` types with a bezier-curved "elastic" edge
// and an always-visible `+` affordance at the midpoint.
//
// The `+` is reserved for the future "insert a node between source
// and target" interaction. It's wired as a no-op click for now so the
// affordance is visually present without committing to a specific
// flow yet; consumers can stub `data.onInsert` later to enable it.
// ═══════════════════════════════════════════════════════════════════

import React from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from 'reactflow';
import { Plus } from 'lucide-react';
import styles from './pipelineCanvas.module.css';

export type PipelineEdgeData = {
  /** Optional handler — when provided, the centred `+` button triggers
   *  it (e.g. "insert a transform between these two nodes"). When
   *  omitted, the button is rendered but inert. */
  onInsert?: (edgeId: string) => void;
};

export default function PipelineEdge({
  id,
  sourceX, sourceY, sourcePosition,
  targetX, targetY, targetPosition,
  markerEnd, style,
  data,
}: EdgeProps<PipelineEdgeData>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const onInsert = data?.onInsert;

  return (
    <>
      <BaseEdge path={edgePath} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <div
          // ReactFlow's EdgeLabelRenderer mounts label children into a
          // separate svg-overlay layer; pointer-events have to be
          // re-enabled here for the button to capture clicks. The
          // translate centres the chip on (labelX, labelY).
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all',
          }}
          className={styles.edgeInsertWrap}
        >
          <button
            type="button"
            className={styles.edgeInsertBtn}
            onClick={(e) => {
              e.stopPropagation();
              onInsert?.(id);
            }}
            aria-label="Insert a node here"
            // Inert button: keep focus styles consistent with the
            // canvas but don't pretend it has an action until wired.
            disabled={!onInsert}
            tabIndex={onInsert ? 0 : -1}
          >
            <Plus size={11} />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
