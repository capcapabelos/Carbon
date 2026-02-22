// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/GraphEditor.tsx — v6
// Foundry Vertex graph editor — layouts, toggle links, zoom
//
// v6 changes:
//   - 8 layout algorithms (hierarchy, vertical, level, force, color, grid, etc.)
//   - Toggle links visibility (hide/show edges)
//   - Mouse wheel zoom centered on cursor
//   - Double-click to zoom in
//   - Layout dropdown wired from toolbar
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import styles from './graph.module.css';
import GraphToolbar from './GraphToolbar';
import type { LayoutType } from './GraphToolbar';
import AddObjectsModal from './AddObjectsModal';
import type { AddObjectsResult } from './AddObjectsModal';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;
  objectId: string;
  objectTypeId: string;
  objectTypeName: string;
  color: string;
  label: string;
  properties: Record<string, any>;
  x: number;
  y: number;
  isPending?: boolean; // Ghost node for pending link target
  isDiscovered?: boolean; // Auto-loaded via link discovery (not user-added)
}

export interface GraphEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  linkTypeName: string;
  direction: 'outgoing' | 'incoming';
  confidence: number;
  isPending?: boolean; // Dashed amber edge
  pendingLinkId?: string; // For dismiss/materialize
}

interface GraphData {
  id: string;
  name: string;
  graph_data: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    viewport: { x: number; y: number; zoom: number };
  };
}

interface Props {
  graph: GraphData;
  userId: string;
  onBack: () => void;
  onSave: (graph: GraphData) => void;
  /** Called when user wants to materialize a pending ghost node as a real object */
  onMaterialize?: (data: {
    pendingLinkId: string | null;
    ghostNodeId: string;
    targetObjectName: string;
    targetObjectTypeId: string;
    targetObjectTypeName: string;
    targetProperties: Record<string, any>;
    sourceObjectId?: string;
    sourceObjectName?: string;
    linkTypeName?: string;
  }) => void;
}

type SidebarTab = 'layers' | 'selection' | 'search' | 'histogram' | 'info';
type RightTab = 'model_config' | 'simulation' | 'search_around';
type SelectionDetailTab = 'properties' | 'series' | 'events';

interface ContextMenu { x: number; y: number; nodeId: string; }
interface DragState { nodeId: string; startX: number; startY: number; nodeStartX: number; nodeStartY: number; }
interface PanState { startX: number; startY: number; offsetStartX: number; offsetStartY: number; }

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

// ─────────────────────────────────────────────────────────────────
// LAYOUT ALGORITHMS — generous spacing like Foundry
// ─────────────────────────────────────────────────────────────────

function applyLayout(type: LayoutType | 'force_initial', nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  if (nodes.length === 0) return nodes;
  if (nodes.length === 1) return [{ ...nodes[0], x: cx, y: cy }];

  const N = nodes.length;
  // Foundry-level spacing — nodes need ~200px+ between them
  const GAP_X = 200, GAP_Y = 160;

  switch (type) {
    case 'grid': {
      const cols = Math.ceil(Math.sqrt(N));
      const totalW = (cols - 1) * GAP_X;
      const totalH = (Math.ceil(N / cols) - 1) * GAP_Y;
      return nodes.map((n, i) => ({
        ...n,
        x: cx - totalW / 2 + (i % cols) * GAP_X,
        y: cy - totalH / 2 + Math.floor(i / cols) * GAP_Y,
      }));
    }
    case 'horizontal': {
      const totalW = (N - 1) * GAP_X;
      return nodes.map((n, i) => ({ ...n, x: cx - totalW / 2 + i * GAP_X, y: cy }));
    }
    case 'vertical': {
      const gap = 130;
      const totalH = (N - 1) * gap;
      return nodes.map((n, i) => ({ ...n, x: cx, y: cy - totalH / 2 + i * gap }));
    }
    case 'hierarchy':
      return hierarchyLayout(nodes, edges, cx, cy, GAP_X, GAP_Y, false);
    case 'vertical_hierarchy':
      return hierarchyLayout(nodes, edges, cx, cy, GAP_X, GAP_Y, true);
    case 'level':
      return levelLayout(nodes, edges, cx, cy);
    case 'color':
      return colorLayout(nodes, cx, cy, GAP_X, GAP_Y);
    case 'force':
    case 'force_initial':
    default:
      return forceLayout(nodes, edges, cx, cy);
  }
}

function hierarchyLayout(
  nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number,
  gx: number, gy: number, horizontal: boolean,
): GraphNode[] {
  const allIds = new Set(nodes.map(n => n.id));
  const childMap = new Map<string, string[]>();
  const parentSet = new Set<string>();

  for (const e of edges) {
    if (!allIds.has(e.sourceNodeId) || !allIds.has(e.targetNodeId)) continue;
    const children = childMap.get(e.sourceNodeId) || [];
    if (!children.includes(e.targetNodeId)) children.push(e.targetNodeId);
    childMap.set(e.sourceNodeId, children);
    parentSet.add(e.targetNodeId);
  }

  // Roots = no parent
  const roots = nodes.filter(n => !parentSet.has(n.id)).map(n => n.id);
  if (roots.length === 0) roots.push(nodes[0].id);

  // BFS layers
  const layerMap = new Map<string, number>();
  const queue = roots.map(r => ({ id: r, layer: 0 }));
  const visited = new Set<string>();
  while (queue.length > 0) {
    const { id, layer } = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    layerMap.set(id, layer);
    for (const child of (childMap.get(id) || [])) {
      if (!visited.has(child)) queue.push({ id: child, layer: layer + 1 });
    }
  }
  for (const n of nodes) {
    if (!layerMap.has(n.id)) layerMap.set(n.id, (layerMap.size > 0 ? Math.max(...layerMap.values()) + 1 : 0));
  }

  // Group by layer
  const layers = new Map<number, string[]>();
  for (const [id, layer] of layerMap) {
    const arr = layers.get(layer) || [];
    arr.push(id);
    layers.set(layer, arr);
  }

  const nodeById = new Map(nodes.map(n => [n.id, n]));
  const maxLayer = Math.max(...layers.keys(), 0);
  const result: GraphNode[] = [];

  for (const [layer, ids] of layers) {
    const count = ids.length;
    const spread = horizontal ? gy : gx;
    const depth = horizontal ? gx : gy;
    const totalSpread = (count - 1) * spread;
    const totalDepth = maxLayer * depth;

    for (let i = 0; i < count; i++) {
      const node = nodeById.get(ids[i]);
      if (!node) continue;
      if (horizontal) {
        result.push({
          ...node,
          x: cx - totalDepth / 2 + layer * depth,
          y: cy - totalSpread / 2 + i * spread,
        });
      } else {
        result.push({
          ...node,
          x: cx - totalSpread / 2 + i * spread,
          y: cy - totalDepth / 2 + layer * depth,
        });
      }
    }
  }

  for (const n of nodes) {
    if (!result.find(r => r.id === n.id)) result.push(n);
  }
  return result;
}

function levelLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  // Concentric rings — most connected at center
  const degree = new Map<string, number>();
  nodes.forEach(n => degree.set(n.id, 0));
  for (const e of edges) {
    degree.set(e.sourceNodeId, (degree.get(e.sourceNodeId) || 0) + 1);
    degree.set(e.targetNodeId, (degree.get(e.targetNodeId) || 0) + 1);
  }

  const sorted = [...nodes].sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0));
  const result: GraphNode[] = [];
  let ring = 0, idx = 0;

  while (idx < sorted.length) {
    if (ring === 0) {
      result.push({ ...sorted[idx], x: cx, y: cy });
      idx++;
    } else {
      // Each ring has generous radius — 200px per ring
      const ringRadius = ring * 200;
      // Fit nodes with minimum 120px arc between them
      const circumference = 2 * Math.PI * ringRadius;
      const maxPerRing = Math.max(1, Math.floor(circumference / 130));
      const count = Math.min(maxPerRing, sorted.length - idx);

      for (let i = 0; i < count && idx < sorted.length; i++) {
        const angle = (2 * Math.PI * i) / count - Math.PI / 2;
        result.push({
          ...sorted[idx],
          x: cx + ringRadius * Math.cos(angle),
          y: cy + ringRadius * Math.sin(angle),
        });
        idx++;
      }
    }
    ring++;
  }
  return result;
}

function colorLayout(nodes: GraphNode[], cx: number, cy: number, gx: number, gy: number): GraphNode[] {
  // Group by objectTypeId, each group in its own column with generous spacing
  const groups = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const key = n.objectTypeId || 'unknown';
    const arr = groups.get(key) || [];
    arr.push(n);
    groups.set(key, arr);
  }

  const groupKeys = [...groups.keys()];
  const colSpacing = Math.max(gx * 1.2, 250);
  const totalWidth = (groupKeys.length - 1) * colSpacing;
  const result: GraphNode[] = [];

  groupKeys.forEach((key, gi) => {
    const group = groups.get(key)!;
    const groupX = cx - totalWidth / 2 + gi * colSpacing;
    const rowSpacing = 120;
    const totalHeight = (group.length - 1) * rowSpacing;
    group.forEach((n, ni) => {
      result.push({ ...n, x: groupX, y: cy - totalHeight / 2 + ni * rowSpacing });
    });
  });

  return result;
}

function forceLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  // Start in circle with generous radius
  const radius = Math.max(200, nodes.length * 40);
  let positioned = nodes.map((n, i) => ({
    ...n,
    x: cx + radius * Math.cos((2 * Math.PI * i) / nodes.length),
    y: cy + radius * Math.sin((2 * Math.PI * i) / nodes.length),
  }));
  const nodeIndex = new Map<string, number>();
  positioned.forEach((n, i) => nodeIndex.set(n.id, i));

  // Higher repulsion = more spacing between nodes
  for (let iter = 0; iter < 60; iter++) {
    const fx = new Float64Array(positioned.length);
    const fy = new Float64Array(positioned.length);

    // Strong repulsion — prevents overlap
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const dx = positioned[i].x - positioned[j].x;
        const dy = positioned[i].y - positioned[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        // Much stronger repulsion force
        const force = 25000 / (dist * dist);
        fx[i] += (dx / dist) * force; fy[i] += (dy / dist) * force;
        fx[j] -= (dx / dist) * force; fy[j] -= (dy / dist) * force;
      }
    }
    // Weaker edge attraction — keeps connected nodes nearby but not squished
    for (const edge of edges) {
      const si = nodeIndex.get(edge.sourceNodeId), ti = nodeIndex.get(edge.targetNodeId);
      if (si === undefined || ti === undefined) continue;
      const dx = positioned[si].x - positioned[ti].x;
      const dy = positioned[si].y - positioned[ti].y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      // Ideal distance ~180px
      const force = (dist - 180) * 0.005;
      fx[si] -= (dx / dist) * force; fy[si] -= (dy / dist) * force;
      fx[ti] += (dx / dist) * force; fy[ti] += (dy / dist) * force;
    }
    // Gentle center gravity
    for (let i = 0; i < positioned.length; i++) {
      fx[i] += (cx - positioned[i].x) * 0.002;
      fy[i] += (cy - positioned[i].y) * 0.002;
    }
    const damping = Math.max(0.1, 0.85 - iter * 0.012);
    positioned = positioned.map((n, i) => ({ ...n, x: n.x + fx[i] * damping, y: n.y + fy[i] * damping }));
  }
  return positioned;
}

// ─────────────────────────────────────────────────────────────────
// EDGE COMPONENT
// ─────────────────────────────────────────────────────────────────

function EdgeElement({ edge, sourceNode, targetNode }: {
  edge: GraphEdge; sourceNode: GraphNode; targetNode: GraphNode;
}) {
  const sx = sourceNode.x, sy = sourceNode.y + 30;
  const tx = targetNode.x, ty = targetNode.y + 30;
  const dx = tx - sx, dy = ty - sy;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const offset = 32;
  const x1 = sx + (dx / dist) * offset, y1 = sy + (dy / dist) * offset;
  const x2 = tx - (dx / dist) * offset, y2 = ty - (dy / dist) * offset;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const al = 8;
  const ax1 = x2 - al * Math.cos(angle - 0.4), ay1 = y2 - al * Math.sin(angle - 0.4);
  const ax2 = x2 - al * Math.cos(angle + 0.4), ay2 = y2 - al * Math.sin(angle + 0.4);

  const isPending = edge.isPending;
  const strokeColor = isPending ? '#d97706' : '#94a3b8';
  const strokeDash = isPending ? '6 4' : undefined;
  const opacity = isPending ? 0.7 : 0.6;

  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2}
        stroke={strokeColor} strokeWidth={isPending ? 2 : 1.5}
        strokeDasharray={strokeDash} opacity={opacity} />
      <polygon points={`${x2},${y2} ${ax1},${ay1} ${ax2},${ay2}`}
        fill={strokeColor} opacity={opacity} />
      {edge.linkTypeName && (
        <>
          <rect x={mx - 34} y={my - 9} width={68} height={18} rx={4}
            fill={isPending ? '#fffbeb' : 'white'}
            stroke={isPending ? '#d97706' : '#e5e7eb'} strokeWidth={isPending ? 0.8 : 0.5}
            strokeDasharray={isPending ? '3 2' : undefined} />
          <text x={mx} y={my + 3} textAnchor="middle"
            fontSize={8} fill={isPending ? '#92400e' : '#8b949e'}
            fontFamily="inherit" fontWeight={500}>
            {isPending ? '⏳ ' : ''}
            {edge.linkTypeName.length > 10 ? edge.linkTypeName.substring(0, 10) + '…' : edge.linkTypeName}
          </text>
        </>
      )}
    </g>
  );
}

// ─────────────────────────────────────────────────────────────────
// NODE COMPONENT — supports isPending (ghost node)
// ─────────────────────────────────────────────────────────────────

function NodeElement({ node, isSelected, onSelect, onContextMenu, onDragStart }: {
  node: GraphNode; isSelected: boolean;
  onSelect: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  onDragStart: (e: React.MouseEvent, id: string) => void;
}) {
  const W = 80;
  const isPending = node.isPending;

  return (
    <g transform={`translate(${node.x}, ${node.y})`}
      onClick={e => { e.stopPropagation(); onSelect(node.id); }}
      onContextMenu={e => onContextMenu(e, node.id)}
      onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); }}}
      style={{ cursor: 'grab' }}
      opacity={isPending ? 0.55 : 1}>

      {/* Selection border */}
      {isSelected && (
        <rect x={-W / 2 - 4} y={-4} width={W + 8} height={98} rx={6}
          fill="none" stroke={isPending ? '#d97706' : '#e8a838'}
          strokeWidth={2.5} strokeDasharray={isPending ? '6 3' : '4 2'} />
      )}

      {/* Mini toolbar */}
      {isSelected && (
        <g transform="translate(-24, -28)">
          <rect width={64} height={22} rx={4} fill={isPending ? '#92400e' : '#3d3d3f'} />
          <g stroke="white" strokeWidth="1.2" opacity={0.7} transform="translate(4,3)">
            <circle cx="5" cy="5" r="1" /><circle cx="11" cy="5" r="1" />
            <circle cx="5" cy="9" r="1" /><circle cx="11" cy="9" r="1" />
            <circle cx="5" cy="13" r="1" /><circle cx="11" cy="13" r="1" />
          </g>
          {isPending ? (
            // Pending: "?" + dismiss "X"
            <>
              <text x={30} y={15} textAnchor="middle" fontSize={11} fill="white" fontWeight={700}>?</text>
              <g transform="translate(42,3)">
                <circle cx="8" cy="8" r="7" fill="#ef4444" opacity={0.8} />
                <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="white" strokeWidth="1.5" />
              </g>
            </>
          ) : (
            <>
              <path d="M30 5l3 3-7 7H23v-3z" stroke="white" strokeWidth="1.1" fill="none" opacity={0.7} />
              <g transform="translate(42,3)">
                <circle cx="8" cy="8" r="7" fill="#ef4444" opacity={0.8} />
                <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="white" strokeWidth="1.5" />
              </g>
            </>
          )}
        </g>
      )}

      {/* Node background */}
      <rect x={-30} y={0} width={60} height={60} rx={8}
        fill={isPending ? '#fef3c7' : node.color} opacity={isPending ? 0.3 : 0.12}
        strokeDasharray={isPending ? '4 3' : undefined}
        stroke={isPending ? '#d97706' : node.color} strokeWidth={isPending ? 1.5 : 1} />
      {!isPending && (
        <rect x={-30} y={0} width={60} height={60} rx={8}
          fill="none" stroke={node.color} strokeWidth={1} opacity={0.3} />
      )}

      {/* Icon */}
      {isPending ? (
        // Ghost: question mark + dashed cube outline
        <g transform="translate(0, 30)">
          <path d="M0-14L14-7V7L0 14L-14 7V-7Z"
            fill="none" stroke="#d97706" strokeWidth={1.5} strokeDasharray="3 2" opacity={0.5} />
          <text x={0} y={6} textAnchor="middle" fontSize={18} fill="#d97706" fontWeight={700} opacity={0.7}>?</text>
        </g>
      ) : (
        // Normal 3D cube
        <g transform="translate(0, 30)">
          <path d="M0-14L14-7V7L0 14L-14 7V-7Z" fill={node.color} opacity={0.25} />
          <path d="M0-14L14-7V7L0 14L-14 7V-7Z" fill="none" stroke={node.color} strokeWidth={1.5} />
          <path d="M0-14V0L14-7" fill="none" stroke={node.color} strokeWidth={1} opacity={0.5} />
          <path d="M0 0L-14-7" fill="none" stroke={node.color} strokeWidth={1} opacity={0.5} />
          <path d="M0 0V14" fill="none" stroke={node.color} strokeWidth={1} opacity={0.5} />
        </g>
      )}

      {/* Label */}
      <rect x={-W / 2} y={65} width={W} height={22} rx={3}
        fill={isPending ? '#fffbeb' : 'white'}
        stroke={isPending ? '#d97706' : isSelected ? '#e8a838' : '#e5e7eb'}
        strokeWidth={isSelected ? 1.5 : 1}
        strokeDasharray={isPending ? '3 2' : undefined} />
      <text x={0} y={79} textAnchor="middle" fontSize={isPending ? 10 : 11} fill={isPending ? '#92400e' : '#1d1d1f'}
        fontFamily="inherit" fontWeight={500} fontStyle={isPending ? 'italic' : 'normal'}>
        {isPending ? '⏳ ' : ''}
        {(node.label || '?').length > 8 ? (node.label || '?').substring(0, 8) + '…' : node.label || '?'}
      </text>
    </g>
  );
}

// ─────────────────────────────────────────────────────────────────
// CONTEXT MENU — supports pending vs real nodes
// ─────────────────────────────────────────────────────────────────

function NodeContextMenu({ x, y, isPending, onClose, onRemove, onDismiss, onMaterialize }: {
  x: number; y: number; isPending: boolean; onClose: () => void;
  onRemove: () => void; onDismiss?: () => void; onMaterialize?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);

  const Item = ({ label, danger, muted, onClick, sub }: { label: string; danger?: boolean; muted?: boolean; onClick?: () => void; sub?: boolean }) => (
    <button onClick={() => { onClick?.(); onClose(); }}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '7px 14px', border: 'none', background: 'transparent', cursor: muted ? 'default' : 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: danger ? '#ef4444' : muted ? '#c9d1d9' : '#1d1d1f', textAlign: 'left', opacity: muted ? 0.6 : 1 }}
      onMouseEnter={e => { if (!muted) e.currentTarget.style.background = '#f3f4f6'; }}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
      disabled={muted}>
      <span>{label}</span>
      {sub && <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" opacity={0.3}><path d="M3 2l4 3-4 3" /></svg>}
    </button>
  );
  const Div = () => <div style={{ height: 1, background: '#e5e7eb', margin: '4px 0' }} />;

  if (isPending) {
    return (
      <div ref={ref} style={{ position: 'fixed', left: x, top: y, zIndex: 1000, width: 220, background: '#fff', borderRadius: 10, border: '1px solid #e5e7eb', boxShadow: '0 8px 30px rgba(0,0,0,0.12)', padding: '4px 0' }}>
        <div style={{ padding: '8px 14px 4px', fontSize: 10, fontWeight: 600, color: '#d97706', letterSpacing: 0.5 }}>⏳ PENDING LINK TARGET</div>
        <Item label="Materialize as real object…" onClick={onMaterialize} />
        <Div />
        <Item label="View AI reasoning" muted />
        <Item label="Search for matching object" muted />
        <Div />
        <Item label="Dismiss pending link" danger onClick={onDismiss} />
        <Item label="Remove from graph" onClick={onRemove} />
      </div>
    );
  }

  return (
    <div ref={ref} style={{ position: 'fixed', left: x, top: y, zIndex: 1000, width: 220, background: '#fff', borderRadius: 10, border: '1px solid #e5e7eb', boxShadow: '0 8px 30px rgba(0,0,0,0.12)', padding: '4px 0' }}>
      <Item label="Search Around" sub />
      <Item label="Actions" sub />
      <Item label="Open linked events" sub />
      <Item label="Open linked series" sub />
      <Div />
      <Item label="Edit styling" />
      <Item label="Reorder" sub />
      <Item label="Move to layer" sub />
      <Div />
      <Item label="Selection" sub />
      <Item label="Filter to selection" />
      <Div />
      <Item label="Copy" sub />
      <Item label="Open in…" />
      <Item label="View data lineage" />
      <Div />
      <Item label="Remove node" danger onClick={onRemove} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// SELECTION PANEL
// ─────────────────────────────────────────────────────────────────

function SelectionPanel({ node, onDismiss, onMaterialize }: { node: GraphNode; onDismiss?: () => void; onMaterialize?: () => void }) {
  const [detailTab, setDetailTab] = useState<SelectionDetailTab>('properties');
  const [filter, setFilter] = useState('');

  if (node.isPending) {
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
          <div style={{ width: 36, height: 36, borderRadius: 8, background: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: '1.5px dashed #d97706' }}>
            <span style={{ fontSize: 18, color: '#d97706', fontWeight: 700 }}>?</span>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#92400e', fontStyle: 'italic' }}>{node.label}</div>
            <div style={{ fontSize: 10.5, color: '#d97706' }}>Pending · {node.objectTypeName || 'Unknown type'}</div>
          </div>
        </div>
        <div style={{ padding: '8px 12px', margin: '4px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 4 }}>⏳ Pending Link Target</div>
          <div style={{ fontSize: 11, color: '#a16207', lineHeight: 1.5 }}>
            This entity was detected by AI during extraction but hasn&apos;t been materialized as a real object yet.
            The relationship exists as a pending link.
          </div>
        </div>
        <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
          <button
            onClick={onDismiss}
            style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            Dismiss pending link
          </button>
          <button
            onClick={onMaterialize}
            style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>
            Materialize as object
          </button>
        </div>
      </>
    );
  }

  const props = Object.entries(node.properties || {})
    .filter(([k]) => !HIDDEN_KEYS.has(k.toLowerCase().replace(/ /g, '_')))
    .sort(([a], [b]) => a.localeCompare(b));
  const filtered = filter ? props.filter(([k, v]) => k.toLowerCase().includes(filter.toLowerCase()) || String(v).toLowerCase().includes(filter.toLowerCase())) : props;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: `${node.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={node.color} strokeWidth="1.5">
            <path d="M12 2L22 7V17L12 22L2 17V7Z" /><path d="M12 2V12L22 7" opacity={0.4} /><path d="M12 12L2 7" opacity={0.4} /><path d="M12 12V22" opacity={0.4} />
          </svg>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#1d1d1f' }}>{node.label}</div>
          <div style={{ fontSize: 10.5, color: '#8b949e' }}>&quot;{node.objectTypeName}&quot;</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 0, padding: '0 12px', borderBottom: '1px solid #e5e7eb' }}>
        {(['properties', 'series', 'events'] as SelectionDetailTab[]).map(tab => (
          <button key={tab} onClick={() => setDetailTab(tab)} style={{ padding: '6px 10px', fontSize: 12, fontWeight: detailTab === tab ? 600 : 400, color: detailTab === tab ? '#2d72d2' : '#8b949e', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottomWidth: 2, borderBottomStyle: 'solid', borderBottomColor: detailTab === tab ? '#2d72d2' : 'transparent', background: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
            {tab === 'events' && <span style={{ fontSize: 10, marginLeft: 4, color: '#8b949e' }}>0</span>}
          </button>
        ))}
      </div>
      <div style={{ padding: '8px 12px' }}>
        <input placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)}
          style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid #e5e7eb', fontSize: 12, fontFamily: 'inherit', outline: 'none', background: '#fff', color: '#1d1d1f', boxSizing: 'border-box' }} />
      </div>
      {detailTab === 'properties' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 12px' }}>
          {filtered.map(([key, val]) => (
            <div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderBottom: '1px solid #f5f5f5', fontSize: 11.5 }}>
              <span style={{ color: '#1d1d1f', fontWeight: 500, maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
              </span>
              <span style={{ color: val != null && val !== '' ? '#57606a' : '#c9d1d9', fontStyle: val != null && val !== '' ? 'normal' : 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>
                {val != null && val !== '' ? String(val) : 'No value'}
              </span>
            </div>
          ))}
        </div>
      )}
      {detailTab === 'series' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: '#c9d1d9' }}>No series data</div>}
      {detailTab === 'events' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: '#c9d1d9' }}>No events</div>}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────
// GRAPH EDITOR — Main
// ─────────────────────────────────────────────────────────────────

export default function GraphEditor({ graph, userId, onBack, onSave, onMaterialize }: Props) {
  const [graphName, setGraphName] = useState(graph.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('layers');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  const [nodes, setNodes] = useState<GraphNode[]>(graph.graph_data?.nodes || []);
  const [edges, setEdges] = useState<GraphEdge[]>(graph.graph_data?.edges || []);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenu | null>(null);
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [isLoadingLinks, setIsLoadingLinks] = useState(false);
  const [linksVisible, setLinksVisible] = useState(true);
  const [isPanning, setIsPanning] = useState(false);

  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const didPanRef = useRef(false); // Track if a real pan happened (vs just a click)
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const initialLayoutApplied = useRef(false);

  const selectedNode = nodes.find(n => n.id === selectedNodeId) || null;

  useEffect(() => { if (selectedNodeId) setSidebarTab('selection'); }, [selectedNodeId]);

  // ── Auto-layout on initial load when nodes are stacked + always center viewport ──
  useEffect(() => {
    if (initialLayoutApplied.current || nodes.length === 0) return;

    let finalNodes = nodes;

    // Check if nodes need a layout pass (stacked or at origin)
    if (nodes.length >= 2) {
      const hasOriginNodes = nodes.some(n => n.x === 0 && n.y === 0);
      const posSet = new Set(nodes.map(n => `${Math.round(n.x)},${Math.round(n.y)}`));
      const needsLayout = hasOriginNodes || posSet.size < Math.max(2, nodes.length * 0.6);

      if (needsLayout) {
        const cx = 400, cy = 300;
        const layoutType = nodes.length > 8 ? 'force' as LayoutType : 'hierarchy' as LayoutType;
        finalNodes = applyLayout(layoutType, nodes, edges, cx, cy);
        setNodes(finalNodes);
      }
    }

    initialLayoutApplied.current = true;

    // Always auto-center viewport on the nodes (even if no layout was applied)
    const nodesToCenter = finalNodes;
    requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      if (!canvas || nodesToCenter.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      // Account for sidebar width (~240px on left)
      const sidebarWidth = sidebarCollapsed ? 20 : 240;
      const availW = rect.width - sidebarWidth;
      const minX = Math.min(...nodesToCenter.map(n => n.x));
      const maxX = Math.max(...nodesToCenter.map(n => n.x));
      const minY = Math.min(...nodesToCenter.map(n => n.y));
      const maxY = Math.max(...nodesToCenter.map(n => n.y));
      const graphW = maxX - minX + 250;
      const graphH = maxY - minY + 250;
      const graphCx = (minX + maxX) / 2;
      const graphCy = (minY + maxY) / 2;
      const fitZoom = Math.min(1.2, availW / graphW, rect.height / graphH);
      // Center in the available area (after sidebar)
      const ofsX = sidebarWidth + availW / 2 - graphCx * fitZoom;
      const ofsY = rect.height / 2 - graphCy * fitZoom;
      setZoom(Math.max(0.3, fitZoom));
      setViewOffset({ x: ofsX, y: ofsY });
    });
  }, [nodes, edges, sidebarCollapsed]);

  // ── Save ──
  const handleSave = useCallback(async () => {
    const updated: GraphData = { ...graph, name: graphName, graph_data: { nodes, edges, viewport: { x: viewOffset.x, y: viewOffset.y, zoom } } };
    try {
      const res = await fetch('/api/node/graphs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, id: graph.id, updates: { name: graphName, graph_data: updated.graph_data } }) });
      if (res.ok) { toast.success('Graph saved'); onSave(updated); }
    } catch { toast.error('Failed to save'); }
  }, [graph, graphName, nodes, edges, viewOffset, zoom, userId, onSave]);

  // ── Apply layout ──
  const handleLayout = useCallback((type: LayoutType) => {
    if (nodes.length === 0) return;
    const cx = 400, cy = 300;
    const laid = applyLayout(type, nodes, edges, cx, cy);
    setNodes(laid);
    toast.success(`Applied ${type.replace(/_/g, ' ')} layout`);
  }, [nodes, edges]);

  // ── Dismiss pending link (reject via API) ──
  const dismissPendingLink = useCallback(async (pendingLinkId: string, ghostNodeId: string) => {
    try {
      const res = await fetch('/api/model/objects/links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingLinkId, action: 'reject', userId }),
      });
      if (res.ok) {
        // Remove ghost node + its pending edges
        setNodes(prev => prev.filter(n => n.id !== ghostNodeId));
        setEdges(prev => prev.filter(e => e.pendingLinkId !== pendingLinkId));
        if (selectedNodeId === ghostNodeId) setSelectedNodeId(null);
        toast.success('Pending link dismissed');
      } else {
        toast.error('Failed to dismiss');
      }
    } catch {
      toast.error('Failed to dismiss pending link');
    }
  }, [userId, selectedNodeId]);

  // ── Fetch links, related objects, AND pending links ──
  const fetchLinksAndRelated = useCallback(async (objectIds: string[], currentNodes: GraphNode[]): Promise<{ discoveredNodes: GraphNode[]; discoveredEdges: GraphEdge[] }> => {
    if (objectIds.length === 0) return { discoveredNodes: [], discoveredEdges: [] };
    setIsLoadingLinks(true);

    const nodeByObjectId = new Map<string, GraphNode>();
    currentNodes.forEach(n => nodeByObjectId.set(n.objectId, n));

    const discoveredEdges: GraphEdge[] = [];
    const discoveredNodes: GraphNode[] = [];
    const edgeSet = new Set<string>();

    const missingLinkedObjects = new Map<string, {
      objectId: string; objectName: string; typeName: string; typeId: string; typeColor: string; properties: Record<string, any>;
    }>();

    try {
      const linkPromises = objectIds.map(objId =>
        fetch(`/api/model/objects/links?objectId=${objId}&userId=${userId}`)
          .then(r => r.ok ? r.json() : { links: [], pendingLinks: [] })
          .catch(() => ({ links: [], pendingLinks: [] }))
      );
      const results = await Promise.all(linkPromises);

      // ── Process real links ──
      for (let ri = 0; ri < results.length; ri++) {
        const thisObjectId = objectIds[ri];
        const thisNode = nodeByObjectId.get(thisObjectId);
        if (!thisNode) continue;

        for (const link of (results[ri].links || [])) {
          const otherNode = nodeByObjectId.get(link.otherObjectId);

          if (otherNode) {
            const srcId = link.direction === 'outgoing' ? thisNode.id : otherNode.id;
            const tgtId = link.direction === 'outgoing' ? otherNode.id : thisNode.id;
            const edgeKey = [srcId, tgtId, link.linkTypeName].sort().join('::');
            if (!edgeSet.has(edgeKey)) {
              edgeSet.add(edgeKey);
              discoveredEdges.push({ id: `edge-${link.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sourceNodeId: srcId, targetNodeId: tgtId, linkTypeName: link.linkTypeName || '', direction: link.direction, confidence: link.confidence || 1 });
            }
          } else if (!missingLinkedObjects.has(link.otherObjectId)) {
            missingLinkedObjects.set(link.otherObjectId, { objectId: link.otherObjectId, objectName: link.otherObjectName || 'Unknown', typeName: link.otherTypeName || '', typeId: link.otherTypeId || '', typeColor: link.otherTypeColor || '#6b7280', properties: link.otherProperties || {} });
          }
        }

        // ── Process pending links → ghost nodes ──
        for (const pl of (results[ri].pendingLinks || [])) {
          if (pl.status !== 'pending') continue;

          const ghostId = `ghost-${pl.id}`;
          // Skip if ghost already created
          if (nodeByObjectId.has(ghostId)) continue;

          const ghostNode: GraphNode = {
            id: ghostId,
            objectId: pl.targetObjectId || `pending-${pl.id}`,
            objectTypeId: pl.targetTypeId || '',
            objectTypeName: pl.targetTypeName || pl.relationship || 'Unknown',
            color: '#d97706',
            label: pl.targetObjectName || 'Unknown',
            properties: { relationship: pl.relationship, confidence: pl.confidence, sourceContext: pl.sourceContext, aiDetected: true },
            x: 0, y: 0,
            isPending: true,
            isDiscovered: true,
          };
          discoveredNodes.push(ghostNode);
          nodeByObjectId.set(ghostId, ghostNode);

          // Create pending edge
          const srcId = pl.direction === 'outgoing' ? thisNode.id : ghostId;
          const tgtId = pl.direction === 'outgoing' ? ghostId : thisNode.id;
          const edgeKey = `pending-${pl.id}`;
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            discoveredEdges.push({
              id: `pedge-${pl.id}`,
              sourceNodeId: srcId,
              targetNodeId: tgtId,
              linkTypeName: pl.relationship || 'pending',
              direction: pl.direction || 'outgoing',
              confidence: pl.confidence || 0.5,
              isPending: true,
              pendingLinkId: pl.id,
            });
          }
        }
      }

      // ── Auto-load missing real linked objects ──
      for (const [objId, info] of missingLinkedObjects) {
        const nodeId = `node-${objId}-${Date.now()}-${Math.random().toString(36).slice(2, 4)}`;
        const newNode: GraphNode = { id: nodeId, objectId: objId, objectTypeId: info.typeId, objectTypeName: info.typeName, color: info.typeColor, label: info.objectName, properties: info.properties, x: 0, y: 0, isDiscovered: true };
        discoveredNodes.push(newNode);
        nodeByObjectId.set(objId, newNode);
      }

      // Create edges for newly discovered real nodes
      for (let ri = 0; ri < results.length; ri++) {
        const thisObjectId = objectIds[ri];
        const thisNode = nodeByObjectId.get(thisObjectId);
        if (!thisNode) continue;
        for (const link of (results[ri].links || [])) {
          const otherNode = nodeByObjectId.get(link.otherObjectId);
          if (!otherNode) continue;
          const srcId = link.direction === 'outgoing' ? thisNode.id : otherNode.id;
          const tgtId = link.direction === 'outgoing' ? otherNode.id : thisNode.id;
          const edgeKey = [srcId, tgtId, link.linkTypeName].sort().join('::');
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            discoveredEdges.push({ id: `edge-${link.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sourceNodeId: srcId, targetNodeId: tgtId, linkTypeName: link.linkTypeName || '', direction: link.direction, confidence: link.confidence || 1 });
          }
        }
      }

      return { discoveredNodes, discoveredEdges };
    } catch (err) {
      console.error('[GraphEditor] Failed to fetch links:', err);
      return { discoveredNodes: [], discoveredEdges: [] };
    } finally {
      setIsLoadingLinks(false);
    }
  }, [userId]);

  // ── Add objects ──
  const handleAddObjects = useCallback(async (result: AddObjectsResult) => {
    const cx = 400, cy = 300;
    const newNodes: GraphNode[] = result.objects.map((obj, i) => ({ id: `node-${obj.id}-${Date.now()}`, objectId: obj.id, objectTypeId: result.objectTypeId, objectTypeName: result.objectTypeName, color: result.objectTypeColor, label: obj.name || obj.primary_key, properties: obj.properties || {}, x: cx + (i % 6) * 120, y: cy + Math.floor(i / 6) * 120 }));
    const allNodes = [...nodes, ...newNodes];
    const allObjectIds = allNodes.filter(n => !n.isPending).map(n => n.objectId);
    const { discoveredNodes, discoveredEdges } = await fetchLinksAndRelated(allObjectIds, allNodes);
    const finalNodes = [...allNodes, ...discoveredNodes];
    const finalEdges = [...edges, ...discoveredEdges];
    const laid = applyLayout('force_initial', finalNodes, finalEdges, cx, cy);
    setNodes(laid);
    setEdges(finalEdges);
    setShowAddModal(false);
    const ghostCount = discoveredNodes.filter(n => n.isPending).length;
    const realCount = discoveredNodes.filter(n => !n.isPending).length;
    const parts = [`Added ${result.objects.length} objects`];
    if (realCount > 0) parts.push(`${realCount} linked`);
    if (ghostCount > 0) parts.push(`${ghostCount} pending`);
    parts.push(`${discoveredEdges.length} links`);
    toast.success(parts.join(', '));
  }, [nodes, edges, fetchLinksAndRelated]);

  // ── Remove node ──
  const removeNode = useCallback((id: string) => {
    setNodes(prev => prev.filter(n => n.id !== id));
    setEdges(prev => prev.filter(e => e.sourceNodeId !== id && e.targetNodeId !== id));
    if (selectedNodeId === id) setSelectedNodeId(null);
    setContextMenu(null);
  }, [selectedNodeId]);

  // ── Materialize a ghost node → delegates to parent via onMaterialize prop ──
  const doMaterialize = useCallback((ghostNode: GraphNode) => {
    if (!onMaterialize) {
      toast.info('Materialize not available');
      return;
    }
    const pe = edges.find(e =>
      (e.sourceNodeId === ghostNode.id || e.targetNodeId === ghostNode.id) && e.isPending
    );
    const sourceNode = pe ? nodes.find(n =>
      n.id === (pe.sourceNodeId === ghostNode.id ? pe.targetNodeId : pe.sourceNodeId)
    ) : null;

    onMaterialize({
      pendingLinkId: pe?.pendingLinkId || null,
      ghostNodeId: ghostNode.id,
      targetObjectName: ghostNode.label || '',
      targetObjectTypeId: ghostNode.objectTypeId || '',
      targetObjectTypeName: ghostNode.objectTypeName || '',
      targetProperties: ghostNode.properties || {},
      sourceObjectId: sourceNode?.objectId,
      sourceObjectName: sourceNode?.label,
      linkTypeName: pe?.linkTypeName || '',
    });
    setContextMenu(null);
  }, [onMaterialize, edges, nodes]);

  // ── Drag ──
  const handleNodeDragStart = useCallback((e: React.MouseEvent, nodeId: string) => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;
    dragRef.current = { nodeId, startX: e.clientX, startY: e.clientY, nodeStartX: node.x, nodeStartY: node.y };
    setSelectedNodeId(nodeId);
  }, [nodes]);

  // ── Pan ──
  const handleCanvasPanStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // Don't start pan if clicking on a node (node handles its own drag)
    const target = e.target as Element;
    if (target.closest('g[style*="cursor"]')) return;
    setContextMenu(null);
    didPanRef.current = false;
    panRef.current = { startX: e.clientX, startY: e.clientY, offsetStartX: viewOffset.x, offsetStartY: viewOffset.y };
    setIsPanning(true);
  }, [viewOffset]);

  // ── Mouse move ──
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (drag) {
        e.preventDefault(); // Prevent text selection while dragging
        const dx = (e.clientX - drag.startX) / zoom;
        const dy = (e.clientY - drag.startY) / zoom;
        const nid = drag.nodeId, nsx = drag.nodeStartX, nsy = drag.nodeStartY;
        setNodes(prev => prev.map(n => n.id === nid ? { ...n, x: nsx + dx, y: nsy + dy } : n));
      }
      const pan = panRef.current;
      if (pan) {
        e.preventDefault(); // Prevent text selection while panning
        const dx = e.clientX - pan.startX;
        const dy = e.clientY - pan.startY;
        // Mark as real pan if moved more than 3px (vs accidental click)
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          didPanRef.current = true;
        }
        setViewOffset({ x: pan.offsetStartX + dx, y: pan.offsetStartY + dy });
      }
    };
    const handleMouseUp = () => {
      dragRef.current = null;
      panRef.current = null;
      setIsPanning(false);
    };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => { document.removeEventListener('mousemove', handleMouseMove); document.removeEventListener('mouseup', handleMouseUp); };
  }, [zoom]);

  // ── Zoom (wheel centered on cursor + double-click) ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      // World position under cursor before zoom
      const worldX = (mouseX - viewOffset.x) / zoom;
      const worldY = (mouseY - viewOffset.y) / zoom;

      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      const newZoom = Math.max(0.15, Math.min(4, zoom * delta));

      // Adjust offset so world position stays under cursor
      const newOffsetX = mouseX - worldX * newZoom;
      const newOffsetY = mouseY - worldY * newZoom;

      setZoom(newZoom);
      setViewOffset({ x: newOffsetX, y: newOffsetY });
    };

    const handleDblClick = (e: MouseEvent) => {
      // Double-click to zoom in 1.5x centered on click point
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const worldX = (mouseX - viewOffset.x) / zoom;
      const worldY = (mouseY - viewOffset.y) / zoom;
      const newZoom = Math.min(4, zoom * 1.5);
      setZoom(newZoom);
      setViewOffset({ x: mouseX - worldX * newZoom, y: mouseY - worldY * newZoom });
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('dblclick', handleDblClick);
    return () => {
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('dblclick', handleDblClick);
    };
  }, [zoom, viewOffset]);

  // ── Context menu ──
  const handleContextMenu = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.preventDefault(); e.stopPropagation();
    setSelectedNodeId(nodeId);
    setContextMenu({ x: e.clientX, y: e.clientY, nodeId });
  }, []);

  // ── Derived ──
  // ── Derived — linksVisible controls what's shown ──
  const isEmpty = nodes.length === 0;
  const nodeMap = new Map<string, GraphNode>();
  nodes.forEach(n => nodeMap.set(n.id, n));

  // When links hidden: only show user-added nodes (not discovered/ghost)
  const visibleNodes = linksVisible ? nodes : nodes.filter(n => !n.isDiscovered && !n.isPending);
  const primaryNodes = visibleNodes.filter(n => !n.isPending);
  const ghostNodes = linksVisible ? visibleNodes.filter(n => n.isPending) : [];
  const realEdges = linksVisible ? edges.filter(e => !e.isPending) : [];
  const pendingEdges = linksVisible ? edges.filter(e => e.isPending) : [];

  // For dismiss: find pending edge for a ghost node
  const getPendingEdgeForNode = (nodeId: string) => pendingEdges.find(e => e.sourceNodeId === nodeId || e.targetNodeId === nodeId);

  return (
    <div className={styles.container}>
      {/* ══ TOP BAR ══ */}
      <div className={styles.topBar}>
        <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 14px 6px 10px', borderRadius: '999px', border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontSize: '13px', fontWeight: 500, color: '#1d1d1f', lineHeight: 1, whiteSpace: 'nowrap' }}>
          <svg width="20" height="20" viewBox="0 0 28 28" fill="none" stroke="#2d72d2" strokeWidth="1.4">
            <circle cx="8" cy="14" r="3.5" fill="rgba(45,114,210,0.15)" /><circle cx="20" cy="8" r="3.5" fill="rgba(45,114,210,0.15)" /><circle cx="20" cy="20" r="3.5" fill="rgba(45,114,210,0.15)" />
            <path d="M11.5 12.5L16.5 9.5M11.5 15.5L16.5 18.5" />
          </svg>
          Back
        </button>
        {isEditingName ? (
          <input className={styles.topBarNameInput} value={graphName} onChange={e => setGraphName(e.target.value)} onBlur={() => setIsEditingName(false)} onKeyDown={e => { if (e.key === 'Enter') setIsEditingName(false); }} autoFocus />
        ) : (
          <span className={styles.topBarName} onDoubleClick={() => setIsEditingName(true)}>{graphName}</span>
        )}
        <span className={styles.topBarBreadcrumb}>New graph* …</span>
        <div className={styles.topBarRight}>
          <div><div className={styles.topBarDataLabel}>default</div><div className={styles.topBarDataValue}>· Latest Data</div></div>
          <button className={styles.topBarSaveBtn} onClick={handleSave}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12.5 14H3.5a1 1 0 01-1-1V3a1 1 0 011-1h7l3 3v8a1 1 0 01-1 1z" /><path d="M11 14V9H5v5M5 2v3h5" /></svg>
            Save as…
          </button>
          <button className={styles.topBarSettingsBtn}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="2.5" /><path d="M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z" /></svg>
          </button>
        </div>
      </div>

      {/* ══ BODY ══ */}
      <div className={styles.body}>
        {/* ── Sidebar ── */}
        <div className={`${styles.sidebar} ${sidebarCollapsed ? styles.sidebarCollapsed : ''}`}>
          <div className={styles.sidebarTabs}>
            {(['layers', 'selection', 'search', 'histogram', 'info'] as SidebarTab[]).map(tab => (
              <button key={tab} className={`${styles.sidebarTab} ${sidebarTab === tab ? styles.sidebarTabActive : ''}`} onClick={() => setSidebarTab(tab)}>
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
            <button className={styles.sidebarCollapseBtn} onClick={() => setSidebarCollapsed(true)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 4l-4 4 4 4" /></svg>
            </button>
          </div>
          <div className={styles.sidebarBody}>
            {sidebarTab === 'selection' && selectedNode ? (
              <SelectionPanel
                node={selectedNode}
                onDismiss={selectedNode.isPending ? () => {
                  const pe = getPendingEdgeForNode(selectedNode.id);
                  if (pe?.pendingLinkId) dismissPendingLink(pe.pendingLinkId, selectedNode.id);
                } : undefined}
                onMaterialize={selectedNode.isPending ? () => doMaterialize(selectedNode) : undefined}
              />
            ) : sidebarTab === 'selection' ? (
              <div style={{ padding: '16px 4px', fontSize: 12, color: '#8b949e', lineHeight: 1.5 }}>To see object details or styling controls, select objects on the graph</div>
            ) : (
              <>
                <button className={styles.sidebarAddBtn} onClick={() => setShowAddModal(true)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>
                  Add object
                </button>
                {primaryNodes.length > 0 && (
                  <div className={styles.sidebarSection}>
                    <div className={styles.sidebarSectionTitle}>Nodes ({primaryNodes.length})</div>
                    {primaryNodes.slice(0, 30).map(n => (
                      <div key={n.id} onClick={() => { setSelectedNodeId(n.id); setSidebarTab('selection'); }}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px', cursor: 'pointer', borderRadius: 4, fontSize: 11.5, background: selectedNodeId === n.id ? '#f0f7ff' : 'transparent' }}
                        onMouseEnter={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = '#f8f9fa'; }}
                        onMouseLeave={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = 'transparent'; }}>
                        <div style={{ width: 8, height: 8, borderRadius: 2, background: n.color, flexShrink: 0 }} />
                        <span style={{ color: '#1d1d1f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</span>
                      </div>
                    ))}
                  </div>
                )}
                {realEdges.length > 0 && (
                  <div className={styles.sidebarSection}>
                    <div className={styles.sidebarSectionTitle}>Links ({realEdges.length})</div>
                    {realEdges.slice(0, 10).map(e => {
                      const src = nodeMap.get(e.sourceNodeId);
                      const tgt = nodeMap.get(e.targetNodeId);
                      return (
                        <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 2px', fontSize: 10.5, color: '#8b949e' }}>
                          <span style={{ color: '#1d1d1f', fontWeight: 500 }}>{(src?.label || '?').substring(0, 8)}</span>
                          <span>→</span>
                          <span style={{ color: '#1d1d1f', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 8)}</span>
                          {e.linkTypeName && <span style={{ fontSize: 9, background: '#f3f4f6', padding: '1px 4px', borderRadius: 3 }}>{e.linkTypeName}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
                {/* ── Pending Links section ── */}
                {pendingEdges.length > 0 && (
                  <div className={styles.sidebarSection}>
                    <div className={styles.sidebarSectionTitle} style={{ color: '#d97706' }}>
                      ⏳ Pending ({pendingEdges.length})
                    </div>
                    {pendingEdges.slice(0, 15).map(pe => {
                      const src = nodeMap.get(pe.sourceNodeId);
                      const tgt = nodeMap.get(pe.targetNodeId);
                      const ghostNode = src?.isPending ? src : tgt?.isPending ? tgt : null;
                      return (
                        <div key={pe.id} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 2px', fontSize: 10.5 }}>
                          <span style={{ color: '#1d1d1f', fontWeight: 500 }}>{(src?.label || '?').substring(0, 6)}</span>
                          <span style={{ color: '#d97706' }}>⇢</span>
                          <span style={{ color: '#92400e', fontStyle: 'italic', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 6)}</span>
                          <button
                            onClick={() => { if (pe.pendingLinkId && ghostNode) dismissPendingLink(pe.pendingLinkId, ghostNode.id); }}
                            style={{ marginLeft: 'auto', width: 16, height: 16, borderRadius: 3, border: '1px solid #fca5a5', background: '#fef2f2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}
                            title="Dismiss">
                            <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="#dc2626" strokeWidth="1.5"><path d="M1 1l6 6M7 1l-6 6" /></svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className={styles.sidebarSection}>
                  <div className={styles.sidebarSectionTitle}>Saved styles</div>
                  <select className={styles.sidebarStyleSelect}><option>Default styling</option></select>
                </div>
              </>
            )}
          </div>
        </div>

        {sidebarCollapsed && (
          <button onClick={() => setSidebarCollapsed(false)} style={{ position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', zIndex: 12, width: 20, height: 40, borderRadius: '0 6px 6px 0', border: '1px solid #e5e7eb', borderLeft: 'none', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#8b949e" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
          </button>
        )}

        {/* ── Canvas ── */}
        <div ref={canvasRef} className={styles.canvas} onContextMenu={e => { if (!(e.target as HTMLElement).closest('g')) { e.preventDefault(); setContextMenu(null); } }}>
          <GraphToolbar onAddObjects={() => setShowAddModal(true)} onRemove={() => selectedNodeId && removeNode(selectedNodeId)} hasSelection={!!selectedNodeId} onLayout={handleLayout} linksVisible={linksVisible} onToggleLinks={() => setLinksVisible(v => !v)} />

          {isLoadingLinks && (
            <div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 8, background: '#fff', border: '1px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,0.06)', fontSize: 12, color: '#8b949e' }}>
              <div className={styles.spinner} /> Discovering links…
            </div>
          )}

          {isEmpty ? (
            <div className={styles.canvasEmpty}>
              This graph is empty,
              <button className={styles.canvasEmptyLink} onClick={() => setShowAddModal(true)}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>
                add objects
              </button>
              to get started.
            </div>
          ) : (
            <svg ref={svgRef} width="100%" height="100%"
              style={{
                position: 'absolute', top: 0, left: 0,
                cursor: isPanning ? 'grabbing' : 'grab',
                userSelect: 'none',
                WebkitUserSelect: 'none',
              }}
              onMouseDown={handleCanvasPanStart}
              onClick={() => {
                // Don't deselect if we just finished panning
                if (didPanRef.current) { didPanRef.current = false; return; }
                setSelectedNodeId(null);
                setContextMenu(null);
              }}>
              <g transform={`translate(${viewOffset.x}, ${viewOffset.y}) scale(${zoom})`}>
                {/* Real edges */}
                {linksVisible && realEdges.map(e => {
                  const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId);
                  if (!src || !tgt) return null;
                  return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />;
                })}
                {/* Pending edges (dashed amber) */}
                {linksVisible && pendingEdges.map(e => {
                  const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId);
                  if (!src || !tgt) return null;
                  return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />;
                })}
                {/* Real nodes */}
                {primaryNodes.map(n => (
                  <NodeElement key={n.id} node={n} isSelected={selectedNodeId === n.id}
                    onSelect={setSelectedNodeId} onContextMenu={handleContextMenu} onDragStart={handleNodeDragStart} />
                ))}
                {/* Ghost nodes (pending) */}
                {ghostNodes.map(n => (
                  <NodeElement key={n.id} node={n} isSelected={selectedNodeId === n.id}
                    onSelect={setSelectedNodeId} onContextMenu={handleContextMenu} onDragStart={handleNodeDragStart} />
                ))}
              </g>
            </svg>
          )}

          <div className={styles.rightTabs}>
            {([{ id: 'model_config' as RightTab, label: 'Model config' }, { id: 'simulation' as RightTab, label: 'Simulation' }, { id: 'search_around' as RightTab, label: 'Search Around' }]).map(t => (
              <button key={t.id} className={`${styles.rightTab} ${rightTab === t.id ? styles.rightTabActive : ''}`} onClick={() => setRightTab(rightTab === t.id ? null : t.id)}>{t.label}</button>
            ))}
          </div>

          <div className={styles.zoomControls}>
            <button className={styles.zoomBtn} title="Fit" onClick={() => { setViewOffset({ x: 0, y: 0 }); setZoom(1); }}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 6V3a1 1 0 011-1h3M10 2h3a1 1 0 011 1v3M14 10v3a1 1 0 01-1 1h-3M6 14H3a1 1 0 01-1-1v-3" /></svg>
            </button>
            <button className={styles.zoomBtn} title="Zoom in" onClick={() => setZoom(z => Math.min(3, z + 0.15))}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M7 5v4M5 7h4" /></svg>
            </button>
            <button className={styles.zoomBtn} title="Zoom out" onClick={() => setZoom(z => Math.max(0.2, z - 0.15))}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M5 7h4" /></svg>
            </button>
          </div>
          <div className={styles.timelineLabel}>Timeline</div>
          <div className={styles.seriesLabel}>Series</div>
        </div>
      </div>

      {showAddModal && <AddObjectsModal userId={userId} onClose={() => setShowAddModal(false)} onAdd={handleAddObjects} />}
      {contextMenu && (() => {
        const cmNode = nodes.find(n => n.id === contextMenu.nodeId);
        const pe = cmNode ? getPendingEdgeForNode(cmNode.id) : null;
        return (
          <NodeContextMenu
            x={contextMenu.x} y={contextMenu.y}
            isPending={!!cmNode?.isPending}
            onClose={() => setContextMenu(null)}
            onRemove={() => removeNode(contextMenu.nodeId)}
            onDismiss={cmNode?.isPending && pe?.pendingLinkId ? () => dismissPendingLink(pe.pendingLinkId!, cmNode.id) : undefined}
            onMaterialize={() => {
              if (cmNode?.isPending) doMaterialize(cmNode);
            }}
          />
        );
      })()}
    </div>
  );
}