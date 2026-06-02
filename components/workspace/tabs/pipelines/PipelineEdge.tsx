'use client';

// components/workspace/tabs/pipelines/PipelineEdge.tsx
// ═══════════════════════════════════════════════════════════════════
// Custom edge renderer for the pipeline canvas — replaces the default
// `straight` / `smoothstep` types with a bezier-curved "elastic" edge
// and a midpoint `+` affordance to insert a transform between source
// and target.
//
// The `+` renders ONLY when the consumer injects `data.onInsert` — the
// canvas does so exclusively for edges connected to the currently-
// selected artifact, so the affordance appears on the focused node's
// edges instead of cluttering every edge.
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
      {onInsert && (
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
                onInsert(id);
              }}
              aria-label="Insert transformation"
            >
              <Plus size={12} strokeWidth={2.25} />
            </button>
            {/* Black tooltip on hover (workspace dark-tooltip look),
                shown via the wrapper's :hover. */}
            <span className={styles.edgeInsertTooltip} role="tooltip">
              Insert transformation
            </span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
