// ═══════════════════════════════════════════════════════════════════
// ExecutionChainGraph.tsx
//
// Fase 6.9 — SVG hierarchical tree renderer para execution chains.
//
// Layout
// ──────
// Walker-style simplificado:
//   1. DFS desde root asignando posiciones iniciales.
//   2. Leaves se apilan secuencialmente en x.
//   3. Parents = promedio de hijos, con mínima separación.
//   4. Normalizar a viewport.
//
// Nodes = círculos coloreados por status, con etiqueta `operation · service`.
// Edges = curvas suaves (path cúbica) entre parent y child.
//
// Click en node → callback onSelectNode. Selected node tiene halo azul.
//
// Zero-dep extra — D3 tree layout es overkill para este caso; una
// implementación minimal en ~80 líneas cubre lo que necesitamos.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// ── Types (re-exported para ExecutionChainsPanel) ──────────────────

export interface ChainNode {
  id:                   string;
  actionTypeId:         string;
  targetObjectTypeId:   string | null;
  executedBy:           string | null;
  service:              string;
  resource:             string;
  operation:            string;
  succeeded:            boolean;
  error:                string | null;
  errorCode:            string | null;
  itemsProduced:        number;
  objectsUpserted:      number;
  objectsUpdated:       number;
  objectsSkipped:       number;
  errorCount:           number;
  durationMs:           number;
  traceId:              string | null;
  rootTraceId:          string | null;
  upstreamExecutionId:  string | null;
  rootExecutionId:      string | null;
  depth:                number;
  actionTypeVersion:    number | null;
  createdAt:            string;
}

export interface ChainEdge {
  from: string;
  to:   string;
}

interface Props {
  nodes:           ChainNode[];
  edges:           ChainEdge[];
  rootId:          string;
  selectedNodeId:  string | null;
  onSelectNode:    (id: string) => void;
  /** Fase 6.11 — matches de la search bar. Nodes aquí reciben halo amarillo. */
  highlightedNodeIds?: Set<string>;
}

// Límites de zoom — evita perder el grafo por accidente con el wheel.
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.1;

// ── Layout constants ────────────────────────────────────────────────

const NODE_RADIUS     = 10;
const ROW_HEIGHT      = 70;
const COL_WIDTH       = 130;
const PADDING_X       = 40;
const PADDING_Y       = 30;
const LABEL_FONT_SIZE = 10.5;

// ── Layout algorithm (simple DFS + in-order x assignment) ──────────

interface Laid {
  node: ChainNode;
  x:    number;
  y:    number;
}

function layoutTree(
  nodes: ChainNode[],
  edges: ChainEdge[],
  rootId: string,
): { laid: Laid[]; width: number; height: number } {
  // Build children adjacency.
  const children = new Map<string, string[]>();
  for (const e of edges) {
    if (!children.has(e.from)) children.set(e.from, []);
    children.get(e.from)!.push(e.to);
  }
  const byId = new Map<string, ChainNode>();
  for (const n of nodes) byId.set(n.id, n);

  // DFS: assign x sequentially to leaves, parents = avg of children.
  const positions = new Map<string, { x: number; y: number }>();
  let nextLeafX = 0;
  let maxDepth  = 0;

  function dfs(id: string, depth: number): number {
    const node = byId.get(id);
    if (!node) return nextLeafX;
    if (depth > maxDepth) maxDepth = depth;

    const kids = children.get(id) ?? [];
    if (kids.length === 0) {
      const x = nextLeafX;
      nextLeafX += 1;
      positions.set(id, { x, y: depth });
      return x;
    }
    const childXs = kids.map(kid => dfs(kid, depth + 1));
    const mean = childXs.reduce((a, b) => a + b, 0) / childXs.length;
    positions.set(id, { x: mean, y: depth });
    return mean;
  }

  dfs(rootId, 0);

  // Nodes not reached via root (shouldn't happen in a well-formed chain
  // but defensively: orphaned rows) → place them below in a flat row.
  for (const n of nodes) {
    if (!positions.has(n.id)) {
      positions.set(n.id, { x: nextLeafX, y: maxDepth + 1 });
      nextLeafX += 1;
    }
  }

  const maxX = Math.max(0, ...Array.from(positions.values()).map(p => p.x));
  const maxY = Math.max(0, ...Array.from(positions.values()).map(p => p.y));

  const laid: Laid[] = nodes.map(node => {
    const p = positions.get(node.id)!;
    return {
      node,
      x: PADDING_X + p.x * COL_WIDTH,
      y: PADDING_Y + p.y * ROW_HEIGHT,
    };
  });

  return {
    laid,
    width:  PADDING_X * 2 + maxX * COL_WIDTH,
    height: PADDING_Y * 2 + maxY * ROW_HEIGHT,
  };
}

// ── Color per status ───────────────────────────────────────────────

function colorForNode(n: ChainNode): { fill: string; stroke: string } {
  if (n.errorCode === 'PERMISSION_DENIED') {
    return { fill: 'rgba(205,66,70,0.15)', stroke: '#a3282b' };
  }
  if (n.errorCode === 'CHAIN_KILLED') {
    return { fill: 'rgba(107,114,128,0.15)', stroke: '#6b7280' };
  }
  if (!n.succeeded && n.durationMs > 0) {
    return { fill: 'rgba(205,66,70,0.12)', stroke: '#a3282b' };
  }
  if (!n.succeeded) {
    // inflight
    return { fill: 'rgba(154,103,0,0.10)', stroke: '#7a5200' };
  }
  return { fill: 'rgba(26,127,55,0.12)', stroke: '#166a2d' };
}

// ── Edge curve (cubic bezier) ──────────────────────────────────────

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const midY = (y1 + y2) / 2;
  return `M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}`;
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ExecutionChainGraph({
  nodes, edges, rootId, selectedNodeId, onSelectNode, highlightedNodeIds,
}: Props) {
  const [hoverId, setHoverId] = useState<string | null>(null);

  // Fase 6.11 — zoom/pan state. Aplicado via transform al <g> interior.
  const [zoom,    setZoom]    = useState(1);
  const [pan,     setPan]     = useState({ x: 0, y: 0 });
  const panStart = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const { laid, width, height } = useMemo(
    () => layoutTree(nodes, edges, rootId),
    [nodes, edges, rootId],
  );

  const byId = useMemo(() => {
    const m = new Map<string, Laid>();
    for (const l of laid) m.set(l.node.id, l);
    return m;
  }, [laid]);

  // Reset zoom/pan al cambiar de chain.
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [rootId]);

  // Mouse wheel zoom — centrado en el cursor.
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 10) return;   // permite scroll vertical leve sin zoom
    e.preventDefault();
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    setZoom(z => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + delta)));
  }, []);

  // Drag pan — mousedown en area vacía (no sobre nodos).
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-dag-node]')) return;
    panStart.current = { x: e.clientX, y: e.clientY, origX: pan.x, origY: pan.y };
  }, [pan]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!panStart.current) return;
    const dx = e.clientX - panStart.current.x;
    const dy = e.clientY - panStart.current.y;
    setPan({ x: panStart.current.origX + dx, y: panStart.current.origY + dy });
  }, []);

  const handleMouseUp = useCallback(() => {
    panStart.current = null;
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const transform = `translate(${pan.x}, ${pan.y}) scale(${zoom})`;

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      style={{
        width: '100%', overflow: 'hidden', padding: '12px 0',
        cursor: panStart.current ? 'grabbing' : 'grab',
        position: 'relative', userSelect: 'none',
      }}
    >
      {/* Zoom controls */}
      <div style={zoomControls.wrap}>
        <button style={zoomControls.btn} onClick={() => setZoom(z => Math.min(MAX_ZOOM, z + ZOOM_STEP))} title="Zoom in">+</button>
        <button style={zoomControls.btn} onClick={() => setZoom(z => Math.max(MIN_ZOOM, z - ZOOM_STEP))} title="Zoom out">−</button>
        <button style={zoomControls.btn} onClick={resetView} title="Reset view">⌂</button>
        <span style={zoomControls.level}>{Math.round(zoom * 100)}%</span>
      </div>

      <svg
        width={Math.max(width, 520)}
        height={Math.max(height, 220)}
        style={{ display: 'block' }}
      >
        <g transform={transform}>
        {/* Edges */}
        <g>
          {edges.map((e, idx) => {
            const from = byId.get(e.from);
            const to   = byId.get(e.to);
            if (!from || !to) return null;
            return (
              <path
                key={`e-${idx}`}
                d={edgePath(from.x, from.y + NODE_RADIUS, to.x, to.y - NODE_RADIUS)}
                stroke="var(--ws-border-strong, rgba(0,0,0,0.24))"
                strokeWidth={1.2}
                fill="none"
              />
            );
          })}
        </g>

        {/* Nodes */}
        <g>
          {laid.map(({ node, x, y }) => {
            const isSelected    = node.id === selectedNodeId;
            const isHover       = node.id === hoverId;
            const isHighlighted = highlightedNodeIds?.has(node.id) === true;
            const { fill, stroke } = colorForNode(node);

            return (
              <g
                key={node.id}
                data-dag-node="1"
                onClick={() => onSelectNode(node.id)}
                onMouseEnter={() => setHoverId(node.id)}
                onMouseLeave={() => setHoverId(null)}
                style={{ cursor: 'pointer' }}
              >
                {/* Search match halo (Fase 6.11) */}
                {isHighlighted && !isSelected && (
                  <circle cx={x} cy={y} r={NODE_RADIUS + 7}
                    fill="none" stroke="#f59e0b" strokeWidth={2} opacity={0.75}
                    strokeDasharray="3 2" />
                )}
                {/* Selection halo */}
                {isSelected && (
                  <circle cx={x} cy={y} r={NODE_RADIUS + 5}
                    fill="none" stroke="#2d72d2" strokeWidth={2} opacity={0.8} />
                )}

                {/* Main node */}
                <circle cx={x} cy={y} r={NODE_RADIUS}
                  fill={fill} stroke={stroke} strokeWidth={isHover || isSelected ? 2 : 1.4} />

                {/* Depth micro-label inside circle */}
                <text
                  x={x} y={y + 3} textAnchor="middle"
                  fontSize={9} fontWeight={700} fill={stroke}
                  style={{ pointerEvents: 'none', fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace" }}
                >
                  {node.depth}
                </text>

                {/* Below-label: operation · service */}
                <text
                  x={x} y={y + NODE_RADIUS + 14} textAnchor="middle"
                  fontSize={LABEL_FONT_SIZE} fontWeight={500}
                  fill="var(--ws-text, #24292f)"
                  style={{ pointerEvents: 'none' }}
                >
                  {truncate(node.operation, 14)}
                </text>
                <text
                  x={x} y={y + NODE_RADIUS + 26} textAnchor="middle"
                  fontSize={LABEL_FONT_SIZE - 0.5} fontWeight={500}
                  fill="var(--ws-text-tertiary, #8b949e)"
                  style={{ pointerEvents: 'none' }}
                >
                  {truncate(node.service, 16)}
                </text>
              </g>
            );
          })}
        </g>
        </g>
      </svg>

      {/* Legend */}
      <div style={legendStyles.wrap}>
        <LegendItem color="#166a2d" bg="rgba(26,127,55,0.12)" label="succeeded" />
        <LegendItem color="#a3282b" bg="rgba(205,66,70,0.12)" label="failed" />
        <LegendItem color="#a3282b" bg="rgba(205,66,70,0.15)" label="denied" />
        <LegendItem color="#7a5200" bg="rgba(154,103,0,0.10)" label="inflight" />
        <LegendItem color="#6b7280" bg="rgba(107,114,128,0.15)" label="killed" />
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ATOMS
// ────────────────────────────────────────────────────────────────────

function LegendItem({ color, bg, label }: { color: string; bg: string; label: string }) {
  return (
    <span style={legendStyles.item}>
      <span style={{ ...legendStyles.swatch, background: bg, border: `1px solid ${color}` }} />
      <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>{label}</span>
    </span>
  );
}

function truncate(s: string, max: number): string {
  if (!s) return '';
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

const legendStyles: Record<string, React.CSSProperties> = {
  wrap: {
    display: 'flex', alignItems: 'center', gap: 14, padding: '8px 16px',
    fontSize: 10.5, fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
    background: 'var(--ws-bg, #fafbfc)',
  },
  item: { display: 'inline-flex', alignItems: 'center', gap: 5 },
  swatch: { display: 'inline-block', width: 10, height: 10, borderRadius: '50%' },
};

// Fase 6.11 — zoom controls flotantes (top-right del viewport).
const zoomControls: Record<string, React.CSSProperties> = {
  wrap: {
    position:       'absolute',
    top:            8,
    right:          12,
    display:        'inline-flex',
    alignItems:     'center',
    gap:            4,
    padding:        '3px 5px',
    background:     'var(--ws-bg-elevated, #fff)',
    border:         '1px solid var(--ws-border, rgba(0,0,0,0.08))',
    borderRadius:   6,
    boxShadow:      '0 1px 3px rgba(0,0,0,0.04)',
    zIndex:         1,
  },
  btn: {
    width:        22,
    height:       22,
    padding:      0,
    border:       'none',
    borderRadius: 4,
    background:   'transparent',
    fontSize:     13,
    fontWeight:   600,
    color:        'var(--ws-text-secondary, #57606a)',
    cursor:       'pointer',
  },
  level: {
    fontSize:   10.5,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color:      'var(--ws-text-tertiary, #8b949e)',
    minWidth:   32,
    textAlign:  'center',
    marginLeft: 2,
  },
};
