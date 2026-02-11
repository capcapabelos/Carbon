// components/dashboard/map/graph/EntityEdge.tsx
// Knowledge Graph Edge — relationship visualization
// Shows: relationship label, strength as width/opacity, direction arrow
// v1.0

'use client';

import { memo, useMemo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from 'reactflow';
import styles from './Graph.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface EntityEdgeData {
  relationship: string;       // "works_at", "owns", "reports_to"
  strength: number;           // 0-1, controls visual weight
  sourceTypeName?: string;
  targetTypeName?: string;
  sourceColor?: string;
  targetColor?: string;
  isHighlighted?: boolean;    // when connected entity is selected
  isDimmed?: boolean;         // when filtering
}

// ============================================================================
// HELPERS
// ============================================================================

/** Map strength (0-1) to stroke width */
function strengthToWidth(strength: number): number {
  if (strength >= 0.8) return 2.5;
  if (strength >= 0.5) return 2;
  if (strength >= 0.3) return 1.5;
  return 1;
}

/** Map strength (0-1) to opacity */
function strengthToOpacity(strength: number): number {
  return Math.max(0.25, Math.min(0.9, strength * 0.8 + 0.2));
}

/** Format relationship for display: snake_case → Title Case */
function formatRelationship(rel: string): string {
  return rel
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function EntityEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  style,
}: EdgeProps<EntityEdgeData>) {
  const strength = data?.strength ?? 0.5;
  const relationship = data?.relationship ?? '';
  const isHighlighted = data?.isHighlighted ?? false;
  const isDimmed = data?.isDimmed ?? false;

  // ── Bezier path ──
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    curvature: 0.25,
  });

  // ── Visual properties ──
  const strokeWidth = useMemo(() => {
    if (selected || isHighlighted) return 2.5;
    return strengthToWidth(strength);
  }, [strength, selected, isHighlighted]);

  const opacity = useMemo(() => {
    if (isDimmed) return 0.12;
    if (selected || isHighlighted) return 1;
    return strengthToOpacity(strength);
  }, [strength, selected, isHighlighted, isDimmed]);

  const strokeColor = useMemo(() => {
    if (selected) return 'var(--accent, #4FC3F7)';
    if (isHighlighted) return data?.sourceColor || 'var(--accent, #4FC3F7)';
    return 'var(--edge-color, var(--text-tertiary, #555968))';
  }, [selected, isHighlighted, data?.sourceColor]);

  // ── Label visibility ──
  const showLabel = (selected || isHighlighted) && relationship;

  // ── Arrow marker ID (unique per edge to support different colors) ──
  const markerId = `arrow-${id}`;

  return (
    <>
      {/* Arrow marker definition */}
      <svg style={{ position: 'absolute', width: 0, height: 0 }}>
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path
              d="M 0 0 L 10 5 L 0 10 z"
              fill={strokeColor}
              opacity={opacity}
            />
          </marker>
        </defs>
      </svg>

      {/* Edge path */}
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          ...style,
          strokeWidth,
          stroke: strokeColor,
          opacity,
          transition: 'stroke 0.2s, stroke-width 0.2s, opacity 0.2s',
          markerEnd: `url(#${markerId})`,
        }}
      />

      {/* Invisible fat path for easier hover/click */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={12}
        className={styles.hitArea}
      />

      {/* Label (shown on select/highlight) */}
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            className={`${styles.edgeLabel} ${selected ? styles.edgeLabelSelected : ''}`}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
            }}
          >
            <span className={styles.edgeLabelText}>
              {formatRelationship(relationship)}
            </span>
            {strength < 0.99 && (
              <span className={styles.edgeLabelStrength}>
                {Math.round(strength * 100)}%
              </span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export default memo(EntityEdge);

// ============================================================================
// EDGE TYPE REGISTRATION
// ============================================================================

export const entityEdgeTypes = {
  entity: EntityEdge,
};