// ═══════════════════════════════════════════════════════════════════
// lensdock/graph/GraphSection.tsx v2 — SVG-based Context Graph
//
// Complete rewrite: Canvas API → SVG for crisp rendering and
// per-node event handling. Matches GraphEditor.tsx patterns:
//   - SVG <g> nodes with onClick, onMouseDown
//   - Drag nodes via document-level mousemove/mouseup
//   - Pan via background drag
//   - Zoom via wheel with world-space math
//   - Force-directed layout via useForceGraph hook
//   - Dark observatory aesthetic with Neo4j Bloom colors
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import type { GraphNode, GraphEdge, GraphData } from '../types';
import { formatNum } from '../types';
import useForceGraph from './useForceGraph';
import styles from './GraphSection.module.css';

// ============================================================================
// NODE COLORS (Neo4j Bloom palette)
// ============================================================================

const NODE_COLORS: Record<string, string> = {
  ObjectType:       '#f472b6',
  Segment:          '#a78bfa',
  Anomaly:          '#fb923c',
  LinkPattern:      '#f472b6',
  Canvas:           '#93c5fd',
  Lens:             '#d4a76a',
  CapabilityDomain: '#c4b5fd',
  ActionSignature:  '#e8b246',
  DataSource:       '#f9a8d4',
  CrossBridge:      '#bef264',
  default:          '#94a3b8',
};

function nodeColor(type: string): string {
  return NODE_COLORS[type] || NODE_COLORS.default;
}

function nodeRadius(node: GraphNode): number {
  if (node.type === 'Canvas' || node.type === 'Lens') return 24;
  if (node.hubScore && node.hubScore > 0.7) return 20;
  if (node.objectCount && node.objectCount > 10000) return 19;
  return 16;
}

function healthColor(h: number): string {
  if (h > 0.7) return '#34d399';
  if (h > 0.4) return '#fbbf24';
  return '#f87171';
}

// ============================================================================
// EDGE COMPONENT (SVG)
// ============================================================================

function EdgeLine({ edge, src, tgt }: { edge: GraphEdge; src: GraphNode; tgt: GraphNode }) {
  const sx = src.x ?? 0, sy = src.y ?? 0;
  const tx = tgt.x ?? 0, ty = tgt.y ?? 0;

  const dx = tx - sx, dy = ty - sy;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const r1 = nodeRadius(src) + 2, r2 = nodeRadius(tgt) + 2;

  // Clip to node edges
  const x1 = sx + (dx / dist) * r1, y1 = sy + (dy / dist) * r1;
  const x2 = tx - (dx / dist) * r2, y2 = ty - (dy / dist) * r2;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;

  // Arrowhead
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const al = 7;
  const ax1 = x2 - al * Math.cos(angle - 0.35);
  const ay1 = y2 - al * Math.sin(angle - 0.35);
  const ax2 = x2 - al * Math.cos(angle + 0.35);
  const ay2 = y2 - al * Math.sin(angle + 0.35);

  return (
    <g>
      <line
        x1={x1} y1={y1} x2={x2} y2={y2}
        stroke="rgba(255,255,255,0.08)"
        strokeWidth={1.2}
      />
      <polygon
        points={`${x2},${y2} ${ax1},${ay1} ${ax2},${ay2}`}
        fill="rgba(255,255,255,0.12)"
      />
      {edge.label && dist > 80 && (
        <>
          <rect
            x={mx - 30} y={my - 8} width={60} height={16} rx={4}
            fill="rgba(15,17,24,0.85)"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth={0.5}
          />
          <text
            x={mx} y={my + 3}
            textAnchor="middle"
            fontSize={8}
            fill="rgba(255,255,255,0.3)"
            fontFamily="'JetBrains Mono', monospace"
            fontWeight={400}
          >
            {(edge.label || '').length > 12 ? edge.label!.slice(0, 10) + '…' : edge.label}
          </text>
        </>
      )}
    </g>
  );
}

// ============================================================================
// NODE COMPONENT (SVG)
// ============================================================================

function NodeCircle({
  node,
  isSelected,
  isHovered,
  onMouseDown,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onMouseMove,
}: {
  node: GraphNode;
  isSelected: boolean;
  isHovered: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
  onClick: (e: React.MouseEvent) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onMouseMove: (e: React.MouseEvent) => void;
}) {
  const x = node.x ?? 0, y = node.y ?? 0;
  const r = nodeRadius(node);
  const color = nodeColor(node.type);
  const h = node.healthScore;

  return (
    <g
      transform={`translate(${x}, ${y})`}
      style={{ cursor: 'grab' }}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseMove={onMouseMove}
    >
      {/* Glow ring for hovered/selected/primary */}
      {(isSelected || isHovered || node.isPrimary) && (
        <circle
          r={r + 6}
          fill="none"
          stroke={isSelected ? '#e8b246' : color}
          strokeWidth={isSelected ? 2 : 1}
          opacity={isSelected ? 0.8 : isHovered ? 0.5 : 0.2}
          strokeDasharray={isSelected ? '4 2' : undefined}
        />
      )}

      {/* Health arc */}
      {h !== undefined && h > 0 && (
        <circle
          r={r + 3}
          fill="none"
          stroke={healthColor(h)}
          strokeWidth={2}
          strokeDasharray={`${h * 2 * Math.PI * (r + 3)} ${2 * Math.PI * (r + 3)}`}
          strokeDashoffset={Math.PI * (r + 3) / 2}
          opacity={0.4}
          transform="rotate(-90)"
        />
      )}

      {/* Node body */}
      <circle r={r} fill={`${color}20`} stroke={color} strokeWidth={1.5} />

      {/* Inner hexagon icon */}
      <path
        d={hexPath(r * 0.5)}
        fill={color}
        opacity={0.3}
      />
      <path
        d={hexPath(r * 0.5)}
        fill="none"
        stroke={color}
        strokeWidth={1.2}
        opacity={0.7}
      />

      {/* Label */}
      <rect
        x={-34} y={r + 4} width={68} height={18} rx={4}
        fill="rgba(15,17,24,0.85)"
        stroke="rgba(255,255,255,0.08)"
        strokeWidth={0.5}
      />
      <text
        x={0} y={r + 16}
        textAnchor="middle"
        fontSize={10}
        fill="rgba(255,255,255,0.7)"
        fontFamily="'DM Sans', sans-serif"
        fontWeight={500}
      >
        {(node.label || '?').length > 10 ? (node.label || '?').slice(0, 9) + '…' : (node.label || '?')}
      </text>

      {/* Object count badge */}
      {node.objectCount !== undefined && node.objectCount > 0 && (
        <>
          <rect
            x={r - 6} y={-r - 2} width={22} height={12} rx={6}
            fill="rgba(15,17,24,0.9)"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth={0.5}
          />
          <text
            x={r + 5} y={-r + 7}
            textAnchor="middle"
            fontSize={7}
            fill="rgba(255,255,255,0.5)"
            fontFamily="'JetBrains Mono', monospace"
          >
            {formatNum(node.objectCount)}
          </text>
        </>
      )}
    </g>
  );
}

function hexPath(r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    pts.push(`${r * Math.cos(angle)},${r * Math.sin(angle)}`);
  }
  return `M${pts.join('L')}Z`;
}

// ============================================================================
// GRAPH SECTION COMPONENT
// ============================================================================

interface GraphSectionProps {
  userId: string;
  canvasId: string | null;
  lensId: string;
  isActive: boolean;
}

export default function GraphSection({
  userId,
  canvasId,
  lensId,
  isActive,
}: GraphSectionProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 900, height: 520 });
  const [graphData, setGraphData] = useState<GraphData>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(false);

  // ── Viewport ──
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);

  // ── Selection / hover ──
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });

  // ── Drag refs (document-level, same pattern as GraphEditor) ──
  const dragRef = useRef<{ nodeId: string; startX: number; startY: number; nodeStartX: number; nodeStartY: number } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; offX: number; offY: number } | null>(null);
  const didPanRef = useRef(false);

  // ── Measure container ──
  useEffect(() => {
    if (!wrapRef.current) return;
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) setDimensions({ width: Math.floor(width), height: Math.floor(height) });
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // ── Fetch graph data ──
  const fetchGraph = useCallback(async () => {
    if (!canvasId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/model/canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'graph', canvasId }),
      });
      const data = await res.json();
      if (data.success && data.nodes) {
        setGraphData({ nodes: data.nodes, edges: data.edges || [] });
      }
    } catch (err) {
      console.error('[GraphSection] fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [canvasId, userId]);

  useEffect(() => {
    if (isActive && canvasId) fetchGraph();
  }, [isActive, canvasId, fetchGraph]);

  // ── Force simulation ──
  const { nodes: simNodes, running, startDrag, drag, endDrag } = useForceGraph(
    graphData.nodes,
    graphData.edges,
    dimensions.width,
    dimensions.height,
  );

  // ── Auto-fit view when nodes first appear ──
  const didAutoFit = useRef(false);
  useEffect(() => {
    if (didAutoFit.current || simNodes.length === 0 || running) return;
    didAutoFit.current = true;

    const xs = simNodes.map(n => n.x ?? 0);
    const ys = simNodes.map(n => n.y ?? 0);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const gw = maxX - minX + 200, gh = maxY - minY + 200;
    const gcx = (minX + maxX) / 2, gcy = (minY + maxY) / 2;

    const fitZoom = Math.min(1.2, dimensions.width / gw, dimensions.height / gh);
    const offX = dimensions.width / 2 - gcx * fitZoom;
    const offY = dimensions.height / 2 - gcy * fitZoom;

    setZoom(Math.max(0.3, fitZoom));
    setViewOffset({ x: offX, y: offY });
  }, [simNodes, running, dimensions]);

  // Reset auto-fit when data changes
  useEffect(() => { didAutoFit.current = false; }, [graphData]);

  // ── Node type counts for legend ──
  const typeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of graphData.nodes) map.set(n.type, (map.get(n.type) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [graphData.nodes]);

  // ── Hovered node data ──
  const hoveredNode = hoveredId ? simNodes.find(n => n.id === hoveredId) : null;

  // ════════════════════════════════════════════════════════════════
  // MOUSE HANDLERS (document-level, matching GraphEditor pattern)
  // ════════════════════════════════════════════════════════════════

  // Node drag start
  const handleNodeMouseDown = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const node = simNodes.find(n => n.id === nodeId);
    if (!node) return;
    dragRef.current = {
      nodeId,
      startX: e.clientX,
      startY: e.clientY,
      nodeStartX: node.x ?? 0,
      nodeStartY: node.y ?? 0,
    };
    startDrag(nodeId);
    setSelectedId(nodeId);
  }, [simNodes, startDrag]);

  // Pan start (background drag)
  const handleBgMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest('g[style]')) return; // Don't pan if clicking a node
    didPanRef.current = false;
    panRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      offX: viewOffset.x,
      offY: viewOffset.y,
    };
    setIsPanning(true);
  }, [viewOffset]);

  // Document-level move/up
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      // Node drag
      const d = dragRef.current;
      if (d) {
        e.preventDefault();
        const dx = (e.clientX - d.startX) / zoom;
        const dy = (e.clientY - d.startY) / zoom;
        drag(d.nodeId, d.nodeStartX + dx, d.nodeStartY + dy);
      }
      // Pan
      const p = panRef.current;
      if (p) {
        e.preventDefault();
        const dx = e.clientX - p.startX;
        const dy = e.clientY - p.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didPanRef.current = true;
        setViewOffset({ x: p.offX + dx, y: p.offY + dy });
      }
    };

    const handleUp = () => {
      if (dragRef.current) {
        endDrag(dragRef.current.nodeId);
        dragRef.current = null;
      }
      panRef.current = null;
      setIsPanning(false);
    };

    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
  }, [zoom, drag, endDrag]);

  // Wheel zoom (world-space, matching GraphEditor)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const worldX = (mouseX - viewOffset.x) / zoom;
      const worldY = (mouseY - viewOffset.y) / zoom;
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      const newZoom = Math.max(0.15, Math.min(4, zoom * delta));
      setZoom(newZoom);
      setViewOffset({
        x: mouseX - worldX * newZoom,
        y: mouseY - worldY * newZoom,
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [zoom, viewOffset]);

  // Background click (deselect)
  const handleBgClick = useCallback(() => {
    if (didPanRef.current) { didPanRef.current = false; return; }
    setSelectedId(null);
  }, []);

  // ── Controls ──
  const handleZoomIn = () => setZoom(z => Math.min(4, z * 1.2));
  const handleZoomOut = () => setZoom(z => Math.max(0.15, z * 0.8));
  const handleFitView = () => {
    didAutoFit.current = false;
    // Trigger re-fit
    if (simNodes.length > 0) {
      const xs = simNodes.map(n => n.x ?? 0);
      const ys = simNodes.map(n => n.y ?? 0);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const gw = maxX - minX + 200, gh = maxY - minY + 200;
      const gcx = (minX + maxX) / 2, gcy = (minY + maxY) / 2;
      const fitZoom = Math.min(1.2, dimensions.width / gw, dimensions.height / gh);
      setZoom(Math.max(0.3, fitZoom));
      setViewOffset({
        x: dimensions.width / 2 - gcx * fitZoom,
        y: dimensions.height / 2 - gcy * fitZoom,
      });
    } else {
      setZoom(1);
      setViewOffset({ x: 0, y: 0 });
    }
  };

  // ── Node map for edge lookups ──
  const nodeMap = useMemo(() => {
    const m = new Map<string, GraphNode>();
    simNodes.forEach(n => m.set(n.id, n));
    return m;
  }, [simNodes]);

  if (!isActive) return null;

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.graphWrap} ref={wrapRef}>
      {/* Loading */}
      {loading && (
        <div className={styles.loading}>
          <div className={styles.spinner} />
          <span className={styles.loadingText}>Loading context graph...</span>
        </div>
      )}

      {/* Empty */}
      {!loading && graphData.nodes.length === 0 && (
        <div className={styles.emptyGraph}>
          <span className={styles.emptyGraphIcon}>◎</span>
          <span className={styles.emptyGraphText}>
            {canvasId ? 'No graph data available yet' : 'Activate a lens to view the context graph'}
          </span>
        </div>
      )}

      {/* SVG Graph */}
      {simNodes.length > 0 && (
        <svg
          className={`${styles.svgCanvas} ${isPanning ? styles.panning : ''}`}
          width={dimensions.width}
          height={dimensions.height}
          onMouseDown={handleBgMouseDown}
          onClick={handleBgClick}
        >
          {/* Grid dots */}
          <defs>
            <pattern id="grid-dots" width={30} height={30} patternUnits="userSpaceOnUse">
              <circle cx={15} cy={15} r={0.5} fill="rgba(255,255,255,0.03)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid-dots)" />

          {/* World group: zoom + pan */}
          <g transform={`translate(${viewOffset.x}, ${viewOffset.y}) scale(${zoom})`}>
            {/* Edges */}
            {graphData.edges.map(edge => {
              const src = nodeMap.get(edge.source);
              const tgt = nodeMap.get(edge.target);
              if (!src || !tgt) return null;
              return <EdgeLine key={edge.id} edge={edge} src={src} tgt={tgt} />;
            })}

            {/* Nodes */}
            {simNodes.map(node => (
              <NodeCircle
                key={node.id}
                node={node}
                isSelected={selectedId === node.id}
                isHovered={hoveredId === node.id}
                onMouseDown={e => handleNodeMouseDown(e, node.id)}
                onClick={e => {
                  e.stopPropagation();
                  setSelectedId(node.id);
                }}
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId(null)}
                onMouseMove={e => setTooltipPos({ x: e.clientX, y: e.clientY })}
              />
            ))}
          </g>
        </svg>
      )}

      {/* Tooltip */}
      {hoveredNode && (
        <div
          className={styles.tooltip}
          style={{ left: tooltipPos.x + 16, top: tooltipPos.y - 8 }}
        >
          <div className={styles.tooltipName}>{hoveredNode.label}</div>
          <span
            className={styles.tooltipType}
            style={{ background: `${nodeColor(hoveredNode.type)}20`, color: nodeColor(hoveredNode.type) }}
          >
            {hoveredNode.type}
          </span>
          {hoveredNode.healthScore !== undefined && (
            <div className={styles.tooltipRow}>
              <span>Health</span>
              <span className={styles.tooltipVal} style={{ color: healthColor(hoveredNode.healthScore) }}>
                {(hoveredNode.healthScore * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {hoveredNode.objectCount !== undefined && hoveredNode.objectCount > 0 && (
            <div className={styles.tooltipRow}>
              <span>Objects</span>
              <span className={styles.tooltipVal}>{hoveredNode.objectCount.toLocaleString()}</span>
            </div>
          )}
          {hoveredNode.hubScore !== undefined && hoveredNode.hubScore > 0 && (
            <div className={styles.tooltipRow}>
              <span>Hub</span>
              <span className={styles.tooltipVal}>{hoveredNode.hubScore.toFixed(2)}</span>
            </div>
          )}
          {hoveredNode.flowRole && (
            <div className={styles.tooltipRow}>
              <span>Role</span>
              <span className={styles.tooltipVal}>{hoveredNode.flowRole}</span>
            </div>
          )}
        </div>
      )}

      {/* Legend */}
      {typeCounts.length > 0 && (
        <div className={styles.legend}>
          {typeCounts.map(([type, count]) => (
            <div key={type} className={styles.legendItem}>
              <span className={styles.legendDot} style={{ background: nodeColor(type) }} />
              <span>{type}</span>
              <span className={styles.legendCount}>{count}</span>
            </div>
          ))}
        </div>
      )}

      {/* Controls */}
      <div className={styles.controls}>
        <button className={styles.controlBtn} onClick={handleZoomIn} title="Zoom in">+</button>
        <button className={styles.controlBtn} onClick={handleZoomOut} title="Zoom out">−</button>
        <button className={styles.controlBtn} onClick={handleFitView} title="Fit view">⊡</button>
      </div>

      {/* Status bar */}
      <div className={styles.statusBar}>
        <span className={`${styles.statusDot} ${running ? styles.statusDotRunning : styles.statusDotConverged}`} />
        <span>{running ? 'Simulating...' : 'Converged'}</span>
        <span>{graphData.nodes.length} nodes · {graphData.edges.length} edges</span>
        <span>{Math.round(zoom * 100)}%</span>
      </div>
    </div>
  );
}