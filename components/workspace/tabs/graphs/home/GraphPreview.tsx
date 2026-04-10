// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/home/GraphPreview.tsx
// ═══════════════════════════════════════════════════════════════════
// Lightweight read-only SVG miniature of a graph's persisted state.
//
// Mirrors the role CanvasPreview plays for WorkflowsTab: each card on
// GraphHome embeds one of these so the user can recognise a graph at
// a glance instead of staring at the same brand icon on every card.
//
// Why SVG and not Sigma:
//   • The home grid can show many cards at once. Booting a Sigma/WebGL
//     instance per card is expensive and animates the force layout
//     every time, which is the opposite of "centered, calm thumbnail".
//   • Nodes already have persisted x/y coordinates from the canvas
//     (positions saved by the GraphCanvas autosave). The thumbnail
//     just needs to fit them into a viewBox — a single SVG element
//     does that for free with the right viewBox math.
//
// Visual language:
//   • Edges painted first as faint lines (depth cue).
//   • Nodes painted on top as filled circles, coloured by the same
//     TYPE_COLOR palette the live canvas uses.
//   • Centered automatically by computing the node bounding box and
//     setting the SVG viewBox to it (with padding). preserveAspectRatio
//     handles letterboxing inside whatever container shape the card
//     gives us.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useMemo } from 'react';

// Mirror of TYPE_COLOR from GraphCanvas.tsx — kept inline so the home
// grid doesn't have to import the heavy canvas module just for a few
// hex codes. Any node whose `type` isn't in this map falls back to
// BASE_COLOR (the same default the canvas uses for unknown types).
const BASE_COLOR = '#4999F7';
const TYPE_COLOR: Record<string, string> = {
  part: '#4999F7',
  manufacturer: '#525FE1',
  warehouse: '#04DDCB',
  customer: '#F58F29',
  supplier: '#E14B6A',
  region: '#044B87',
  category: '#7C5CFF',
  tag: '#3A3535',
};

export interface GraphPreviewNode {
  id: string;
  x: number;
  y: number;
  type?: string;
}

export interface GraphPreviewEdge {
  id?: string;
  source: string;
  target: string;
}

export interface GraphPreviewProps {
  nodes: GraphPreviewNode[];
  edges?: GraphPreviewEdge[];
  className?: string;
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function GraphPreview({
  nodes,
  edges = [],
  className,
}: GraphPreviewProps) {
  // Build the viewBox + lookup table once per nodes/edges identity.
  // The viewBox is the node bounding box plus a small padding so the
  // outer-most nodes don't kiss the card border. When every node sits
  // on top of the next (e.g. brand-new graph with one node) the bbox
  // collapses to a point — we widen it to a fixed minimum so the SVG
  // still has something to render at a sensible scale.
  const view = useMemo(() => {
    if (!nodes || nodes.length === 0) return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (typeof n.x !== 'number' || typeof n.y !== 'number') continue;
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }
    if (!Number.isFinite(minX)) return null;

    let width = maxX - minX;
    let height = maxY - minY;
    // Collapsed bbox → use a fixed canvas centered on the point.
    if (width < 1 && height < 1) {
      width = 200;
      height = 200;
      minX = (maxX + minX) / 2 - 100;
      minY = (maxY + minY) / 2 - 100;
    } else {
      // Square the bbox so the radial framing doesn't squash the
      // network in one axis. Pick whichever side is longest, then
      // grow the shorter side around its centre.
      const side = Math.max(width, height);
      minX -= (side - width) / 2;
      minY -= (side - height) / 2;
      width = side;
      height = side;
    }

    // Pad ~12% on every side so the outer ring of nodes has breathing
    // room and the dot stroke isn't clipped by the SVG edge.
    const pad = Math.max(width, height) * 0.12;
    const vbX = minX - pad;
    const vbY = minY - pad;
    const vbW = width + pad * 2;
    const vbH = height + pad * 2;

    // Nominal node radius / edge stroke, expressed in viewBox units so
    // they scale with the network rather than the screen. 1.6% of the
    // longest side gives a comfortable visual weight at common card
    // sizes — same as the live canvas's default node radius once you
    // factor in Sigma's auto-fit zoom.
    const unit = Math.max(vbW, vbH);
    const nodeR = unit * 0.016;
    const stroke = unit * 0.0035;

    const byId = new Map<string, GraphPreviewNode>();
    for (const n of nodes) byId.set(n.id, n);

    return { vbX, vbY, vbW, vbH, nodeR, stroke, byId };
  }, [nodes]);

  if (!view) return null;

  return (
    <svg
      className={className}
      viewBox={`${view.vbX} ${view.vbY} ${view.vbW} ${view.vbH}`}
      preserveAspectRatio="xMidYMid meet"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Graph preview"
    >
      {/* Edges first so nodes paint on top */}
      <g opacity={0.45}>
        {edges.map((e, i) => {
          const s = view.byId.get(e.source);
          const t = view.byId.get(e.target);
          if (!s || !t) return null;
          return (
            <line
              key={e.id ?? `${e.source}-${e.target}-${i}`}
              x1={s.x}
              y1={s.y}
              x2={t.x}
              y2={t.y}
              stroke="currentColor"
              strokeWidth={view.stroke}
              strokeLinecap="round"
            />
          );
        })}
      </g>

      {/* Nodes */}
      <g>
        {nodes.map((n) => {
          if (typeof n.x !== 'number' || typeof n.y !== 'number') return null;
          const fill = (n.type && TYPE_COLOR[n.type]) || BASE_COLOR;
          return (
            <circle
              key={n.id}
              cx={n.x}
              cy={n.y}
              r={view.nodeR}
              fill={fill}
              stroke="rgba(0,0,0,0.35)"
              strokeWidth={view.stroke}
            />
          );
        })}
      </g>
    </svg>
  );
}
