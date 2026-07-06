// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/FlowParticleLayer.tsx
//
// Lightweight, fully self-contained "flow visualization" overlay:
// renders animated dots traveling along straight line segments
// (one set of dots per edge). Designed to be composed inside any SVG
// canvas — totally decoupled from the project's domain types.
//
// Design goals (non-negotiable):
//   - Zero coupling with GraphNode / LineageEdge / etc. The caller
//     pre-computes the visible endpoints of each edge and passes them
//     in as a flat array. We only do geometry on top of that.
//   - Zero render cost when disabled. Returns null AND cancels the
//     internal d3-timer so the host pays nothing while Flow is off.
//   - The animation phase lives in this component's local state, so
//     re-renders never bubble up to the host (60fps without parent
//     reconciliation).
//   - Cleanup-safe: timer is stopped on unmount, on enable→disable,
//     and on speed change.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { timer } from 'd3-timer';

export interface FlowEdge {
  id: string;
  /** Source endpoint x (already in canvas coords, after rectEdgePoint). */
  sx: number;
  /** Source endpoint y. */
  sy: number;
  /** Target endpoint x. */
  tx: number;
  /** Target endpoint y. */
  ty: number;
  /** Per-edge color override — inherits from source artifact's paint color. */
  color?: string;
}

interface Props {
  /** When false the component renders nothing and runs no timer. */
  enabled: boolean;
  /** Edges to decorate. Caller computes endpoints to match the visible line. */
  edges: FlowEdge[];
  /**
   * Target distance between consecutive particles on the same edge, in
   * canvas units. The actual count per edge is `round(edgeLen / spacing)`,
   * so spacing stays visually constant regardless of edge length — short
   * edges get fewer dots, long edges get more, and the gap between them
   * never stretches or collapses.
   */
  particleSpacing?: number;
  /**
   * Particle linear speed in canvas units per millisecond (absolute, not
   * fraction-of-edge). This makes every particle travel at the same visual
   * speed across the canvas, no matter how long or short its host edge is.
   */
  speed?: number;
  /** Particle fill color. Default coral, matches the lineage palette. */
  color?: string;
  /**
   * Base particle radius in canvas units. Each particle is rendered as a
   * slight ellipse stretched along the edge direction (rx ≈ 1.3·radius,
   * ry ≈ 0.9·radius), giving a subtle "droplet" feel of motion.
   */
  radius?: number;
}

export default function FlowParticleLayer({
  enabled,
  edges,
  particleSpacing = 70,
  speed = 0.055,
  color = '#fb7185',
  radius = 5.2,
}: Props) {
  // Animation phase in absolute canvas-distance units. Modded against a
  // generous constant so float precision never drifts. Each edge interprets
  // the same phase relative to its own length.
  const [distancePhase, setDistancePhase] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const t = timer((elapsed) => {
      setDistancePhase((elapsed * speed) % 100000);
    });
    return () => t.stop();
  }, [enabled, speed]);

  // Pre-compute per-edge geometry: length, particle count, the actual
  // step between dots (≈ particleSpacing, adjusted so dots distribute evenly
  // along the full length without leaving a visible wrap-point gap), and
  // the rotation angle in degrees so each ellipse can be oriented along
  // the direction of motion.
  const edgeData = useMemo(
    () =>
      edges.map((e) => {
        const dx = e.tx - e.sx;
        const dy = e.ty - e.sy;
        const len = Math.sqrt(dx * dx + dy * dy);
        const n = Math.max(1, Math.round(len / particleSpacing));
        const step = len / n;
        const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
        return { id: e.id, sx: e.sx, sy: e.sy, dx, dy, len, n, step, angleDeg, color: e.color };
      }),
    [edges, particleSpacing]
  );

  const rx = radius * 1.3;
  const ry = radius * 0.9;

  if (!enabled || edgeData.length === 0) return null;

  return (
    <g pointerEvents="none">
      {edgeData.map((e) => {
        if (e.len === 0) return null;
        const slots: React.ReactNode[] = [];
        for (let i = 0; i < e.n; i++) {
          // Each dot sits at a constant `step` apart from its neighbours.
          // The shared distancePhase shifts every dot by the same number of
          // canvas units per frame, so they all glide at exactly the same
          // linear speed regardless of which edge they're on.
          const distAlongEdge = (distancePhase + i * e.step) % e.len;
          const t = distAlongEdge / e.len;
          const x = e.sx + e.dx * t;
          const y = e.sy + e.dy * t;
          slots.push(
            <ellipse
              key={`${e.id}-${i}`}
              cx={x}
              cy={y}
              rx={rx}
              ry={ry}
              fill={e.color || color}
              transform={`rotate(${e.angleDeg} ${x} ${y})`}
            />
          );
        }
        return <g key={e.id}>{slots}</g>;
      })}
    </g>
  );
}
