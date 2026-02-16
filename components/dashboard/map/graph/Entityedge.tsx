// components/dashboard/map/graph/EntityEdge.tsx
// Knowledge Graph Edge v2 — Palantir Vertex-grade semantic visualization
//
// Each edge communicates meaning through:
//   COLOR   → relationship category (financial=amber, hierarchy=blue, etc.)
//   WIDTH   → strength/volume of the relationship
//   PATTERN → line style encodes relationship nature (solid/dashed/dotted)
//   ARROW   → directional flow
//   LABEL   → relationship name + strength % on select/hover
//
// v2.0 — Phase 1 complete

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
  relationship: string;
  strength: number;
  sourceTypeName?: string;
  targetTypeName?: string;
  sourceColor?: string;
  targetColor?: string;
  isHighlighted?: boolean;
  isDimmed?: boolean;
}

// ============================================================================
// RELATIONSHIP SEMANTIC MAPPING
// ============================================================================

interface RelationshipVisual {
  color: string;
  category: string;
  dashArray?: string;  // undefined = solid
}

const RELATIONSHIP_CATEGORIES: Record<string, RelationshipVisual> = {
  // ── Hierarchy (blue) — solid ──
  reports_to:     { color: '#42A5F5', category: 'hierarchy' },
  managed_by:     { color: '#42A5F5', category: 'hierarchy' },
  manages:        { color: '#42A5F5', category: 'hierarchy' },
  supervises:     { color: '#42A5F5', category: 'hierarchy' },
  supervised_by:  { color: '#42A5F5', category: 'hierarchy' },

  // ── Ownership (teal) — solid ──
  owns:           { color: '#26A69A', category: 'ownership' },
  owned_by:       { color: '#26A69A', category: 'ownership' },
  belongs_to:     { color: '#26A69A', category: 'ownership' },
  part_of:        { color: '#26A69A', category: 'ownership' },
  contains:       { color: '#26A69A', category: 'ownership' },
  subsidiary_of:  { color: '#26A69A', category: 'ownership' },
  division_of:    { color: '#26A69A', category: 'ownership' },
  parent_of:      { color: '#26A69A', category: 'ownership' },
  child_of:       { color: '#26A69A', category: 'ownership' },

  // ── Financial (amber) — solid ──
  pays:           { color: '#FFA726', category: 'financial' },
  paid_by:        { color: '#FFA726', category: 'financial' },
  invoiced:       { color: '#FFA726', category: 'financial' },
  funds:          { color: '#FFA726', category: 'financial' },
  funded_by:      { color: '#FFA726', category: 'financial' },
  transacted:     { color: '#FFA726', category: 'financial' },
  purchased:      { color: '#FFA726', category: 'financial' },
  sold:           { color: '#FFA726', category: 'financial' },

  // ── Employment (indigo) — solid ──
  works_at:       { color: '#5C6BC0', category: 'employment' },
  employed_by:    { color: '#5C6BC0', category: 'employment' },
  contracted_by:  { color: '#5C6BC0', category: 'employment' },
  hired:          { color: '#5C6BC0', category: 'employment' },

  // ── Communication (cyan) — dashed ──
  contacted:      { color: '#4FC3F7', category: 'communication', dashArray: '8 4' },
  emailed:        { color: '#4FC3F7', category: 'communication', dashArray: '8 4' },
  called:         { color: '#4FC3F7', category: 'communication', dashArray: '8 4' },
  messaged:       { color: '#4FC3F7', category: 'communication', dashArray: '8 4' },
  met_with:       { color: '#4FC3F7', category: 'communication', dashArray: '8 4' },

  // ── Location (green) — dotted ──
  located_at:     { color: '#66BB6A', category: 'location', dashArray: '3 3' },
  based_in:       { color: '#66BB6A', category: 'location', dashArray: '3 3' },
  operates_in:    { color: '#66BB6A', category: 'location', dashArray: '3 3' },
  resides_at:     { color: '#66BB6A', category: 'location', dashArray: '3 3' },

  // ── Supply chain (brown) — solid ──
  supplies:       { color: '#8D6E63', category: 'supply' },
  supplied_by:    { color: '#8D6E63', category: 'supply' },
  distributes:    { color: '#8D6E63', category: 'supply' },
  ships_to:       { color: '#8D6E63', category: 'supply' },

  // ── Event/temporal (pink) — dashed ──
  attended:       { color: '#EC407A', category: 'event', dashArray: '6 4' },
  participated:   { color: '#EC407A', category: 'event', dashArray: '6 4' },
  scheduled:      { color: '#EC407A', category: 'event', dashArray: '6 4' },
  occurred_at:    { color: '#EC407A', category: 'event', dashArray: '6 4' },

  // ── Association (grey) — dashed, generic ──
  related_to:     { color: '#78909C', category: 'association', dashArray: '5 5' },
  associated:     { color: '#78909C', category: 'association', dashArray: '5 5' },
  linked_to:      { color: '#78909C', category: 'association', dashArray: '5 5' },
  connected_to:   { color: '#78909C', category: 'association', dashArray: '5 5' },
};

function getRelationshipVisual(relationship: string): RelationshipVisual {
  const key = relationship?.toLowerCase().replace(/\s+/g, '_') || '';
  if (RELATIONSHIP_CATEGORIES[key]) return RELATIONSHIP_CATEGORIES[key];

  // Fuzzy match: check if any key is contained in the relationship
  for (const [pattern, visual] of Object.entries(RELATIONSHIP_CATEGORIES)) {
    if (key.includes(pattern) || pattern.includes(key)) return visual;
  }

  // Default: neutral grey, dashed
  return { color: '#78909C', category: 'unknown', dashArray: '5 5' };
}

// ============================================================================
// HELPERS
// ============================================================================

function strengthToWidth(strength: number): number {
  // 0 → 1px, 0.5 → 2px, 1.0 → 3.5px
  return 1 + strength * 2.5;
}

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

  // ── Semantic visual from relationship type ──
  const visual = useMemo(() => getRelationshipVisual(relationship), [relationship]);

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
    if (selected || isHighlighted) return Math.max(2.5, strengthToWidth(strength));
    return strengthToWidth(strength);
  }, [strength, selected, isHighlighted]);

  const opacity = useMemo(() => {
    if (isDimmed) return 0.08;
    if (selected || isHighlighted) return 1;
    return 0.35 + strength * 0.4;
  }, [strength, selected, isHighlighted, isDimmed]);

  const strokeColor = useMemo(() => {
    if (selected) return 'var(--accent, #4FC3F7)';
    if (isHighlighted) return visual.color;
    return visual.color;
  }, [selected, isHighlighted, visual.color]);

  const dashArray = useMemo(() => {
    if (selected || isHighlighted) return undefined; // solid when active
    return visual.dashArray;
  }, [selected, isHighlighted, visual.dashArray]);

  const showLabel = (selected || isHighlighted) && relationship;

  const markerId = `arrow-${id}`;

  return (
    <>
      {/* Arrow marker */}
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
          strokeDasharray: dashArray,
          transition: 'stroke 0.2s, stroke-width 0.2s, opacity 0.25s',
          markerEnd: `url(#${markerId})`,
        }}
      />

      {/* Fat invisible hit area */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        className={styles.hitArea}
      />

      {/* Label with relationship type + category badge */}
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            className={`${styles.edgeLabel} ${selected ? styles.edgeLabelSelected : ''}`}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
              borderColor: isHighlighted ? `${visual.color}44` : undefined,
            }}
          >
            {/* Category dot */}
            <span style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: visual.color,
              flexShrink: 0,
            }} />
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