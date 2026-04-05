// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/GraphEditor.tsx — v8
//
// v8 changes:
//   - SaveToProjectModal integration: "Save" opens modal when graph
//     has no fileId (temp or unsaved). Direct PUT when already saved.
//   - fileId prop + state tracking
//   - handleSavedToProject callback
//   - linkBuilderFired ref: auto-open CreateLinkModal only ONCE
//   - All v7 features preserved
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import styles from './graph.module.css';
import GraphToolbar from './GraphToolbar';
import type { LayoutType } from './GraphToolbar';
import AddObjectsModal from './AddObjectsModal';
import type { AddObjectsResult } from './AddObjectsModal';
import CreateLinkModal from './links/CreateLinkModal';
import type { LinkSourceNode, CreateLinkResult } from './links/CreateLinkModal';
import { BP, renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { resolveColor, isCamoColor, getCamoRectSvg } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ─────────────────────────────────────────────────────────────────
// CAMO SVG PATTERNS — Square 128×128 tile in userSpace coordinates.
// The tile never stretches: rectangular elements simply show a crop
// of the same square texture, like cutting fabric to shape.
// ─────────────────────────────────────────────────────────────────

const CAMO_KEYS = ['camo:Navy', 'camo:Ocean', 'camo:Arctic', 'camo:Forest', 'camo:Desert', 'camo:Shadow'] as const;
const CAMO_TILE = 128;

function camoPatternId(color: string): string {
  return `graph-camo-${color.replace('camo:', '')}`;
}

/** 6 patterns rendered once in <defs>. userSpaceOnUse tiles at fixed size. */
function CamoPatternDefs() {
  return (
    <defs>
      {CAMO_KEYS.map(key => {
        const dataUri = getCamoRectSvg(key);
        if (!dataUri) return null;
        const pid = camoPatternId(key);
        return (
          <pattern key={pid} id={pid}
            patternUnits="userSpaceOnUse"
            width={CAMO_TILE} height={CAMO_TILE}
          >
            <image href={dataUri} width={CAMO_TILE} height={CAMO_TILE} />
          </pattern>
        );
      })}
    </defs>
  );
}
import CreateLinkTypeWizard from '@/components/workspace/tabs/modelmanager/objecttype/CreateLinkTypeWizard';
import NodeContextMenu, { ArtifactContextMenu } from './NodeContextMenu';
import ColorGroupEditor from './ColorGroupEditor';
import type { ColorGroup } from './ColorGroupEditor';
import LineageSidebar from './LineageSidebar';
import type { LineageItemSelection } from './LineageSidebar';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;
  objectId: string;
  objectTypeId: string;
  objectTypeName: string;
  color: string;
  icon?: string;
  label: string;
  properties: Record<string, any>;
  x: number;
  y: number;
  isPending?: boolean;
  isDiscovered?: boolean;
  isCluster?: boolean;
  objectCount?: number;
  clusterObjects?: { id: string; name: string; primary_key: string; properties: Record<string, any> }[];
  /** When true, node renders as a rectangular lineage artifact card */
  isLineageMode?: boolean;
}

export interface GraphEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  linkTypeName: string;
  direction: 'outgoing' | 'incoming';
  confidence: number;
  isPending?: boolean;
  pendingLinkId?: string;
}

// Lineage types
interface LineageNode {
  id: string;
  type: 'credential' | 'dataset' | 'sync' | 'mapping' | 'object_type' | 'link_type'
    | 'file' | 'graph' | 'page' | 'workflow' | 'dashboard' | 'notebook'
    | 'training_run' | 'trained_model';
  name: string;
  metadata: Record<string, any>;
  depth: number;
  x?: number;
  y?: number;
}

interface LineageEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: 'sources' | 'backs' | 'maps_to' | 'links_to' | 'syncs';
  metadata?: Record<string, any>;
}

interface GraphData {
  id: string;
  name: string;
  graph_data: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    viewport: { x: number; y: number; zoom: number };
    colorGroups?: ColorGroup[];
    lineageState?: {
      forNodeId: string | null;
      widgetNodeId: string | null;
      nodes: LineageNode[];
      edges: LineageEdge[];
    };
  };
}

interface Props {
  graph: GraphData;
  userId: string;
  onBack: () => void;
  onSave: (graph: GraphData) => void;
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
  linkBuilderMode?: boolean;
  linkBuilderSourceNode?: LinkSourceNode;
  isTemporary?: boolean;
  fileId?: string | null;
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

function deduplicateEdges(edges: GraphEdge[]): GraphEdge[] {
  const seen = new Set<string>();
  return edges.filter(e => {
    if (seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
}

// ─────────────────────────────────────────────────────────────────
// LAYOUT ALGORITHMS
// ─────────────────────────────────────────────────────────────────

function applyLayout(type: LayoutType | 'force_initial', nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  if (nodes.length === 0) return nodes;
  if (nodes.length === 1) return [{ ...nodes[0], x: cx, y: cy }];

  const N = nodes.length;
  const GAP_X = 200, GAP_Y = 160;

  switch (type) {
    case 'grid': {
      const cols = Math.ceil(Math.sqrt(N));
      const totalW = (cols - 1) * GAP_X;
      const totalH = (Math.ceil(N / cols) - 1) * GAP_Y;
      return nodes.map((n, i) => ({ ...n, x: cx - totalW / 2 + (i % cols) * GAP_X, y: cy - totalH / 2 + Math.floor(i / cols) * GAP_Y }));
    }
    case 'horizontal': {
      const totalW = (N - 1) * GAP_X;
      return nodes.map((n, i) => ({ ...n, x: cx - totalW / 2 + i * GAP_X, y: cy }));
    }
    case 'vertical': {
      const gap = 130; const totalH = (N - 1) * gap;
      return nodes.map((n, i) => ({ ...n, x: cx, y: cy - totalH / 2 + i * gap }));
    }
    case 'hierarchy': return hierarchyLayout(nodes, edges, cx, cy, GAP_X, GAP_Y, false);
    case 'vertical_hierarchy': return hierarchyLayout(nodes, edges, cx, cy, GAP_X, GAP_Y, true);
    case 'level': return levelLayout(nodes, edges, cx, cy);
    case 'color': return colorLayout(nodes, cx, cy, GAP_X, GAP_Y);
    case 'force': case 'force_initial': default: return forceLayout(nodes, edges, cx, cy);
  }
}

function hierarchyLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number, gx: number, gy: number, horizontal: boolean): GraphNode[] {
  const allIds = new Set(nodes.map(n => n.id));
  const childMap = new Map<string, string[]>(); const parentSet = new Set<string>();
  for (const e of edges) {
    if (!allIds.has(e.sourceNodeId) || !allIds.has(e.targetNodeId)) continue;
    const children = childMap.get(e.sourceNodeId) || [];
    if (!children.includes(e.targetNodeId)) children.push(e.targetNodeId);
    childMap.set(e.sourceNodeId, children); parentSet.add(e.targetNodeId);
  }
  const roots = nodes.filter(n => !parentSet.has(n.id)).map(n => n.id);
  if (roots.length === 0) roots.push(nodes[0].id);
  const layerMap = new Map<string, number>(); const queue = roots.map(r => ({ id: r, layer: 0 })); const visited = new Set<string>();
  while (queue.length > 0) { const { id, layer } = queue.shift()!; if (visited.has(id)) continue; visited.add(id); layerMap.set(id, layer); for (const child of (childMap.get(id) || [])) { if (!visited.has(child)) queue.push({ id: child, layer: layer + 1 }); } }
  for (const n of nodes) { if (!layerMap.has(n.id)) layerMap.set(n.id, (layerMap.size > 0 ? Math.max(...layerMap.values()) + 1 : 0)); }
  const layers = new Map<number, string[]>(); for (const [id, layer] of layerMap) { const arr = layers.get(layer) || []; arr.push(id); layers.set(layer, arr); }
  const nodeById = new Map(nodes.map(n => [n.id, n])); const maxLayer = Math.max(...layers.keys(), 0); const result: GraphNode[] = [];
  for (const [layer, ids] of layers) { const count = ids.length; const spread = horizontal ? gy : gx; const depth = horizontal ? gx : gy; const totalSpread = (count - 1) * spread; const totalDepth = maxLayer * depth;
    for (let i = 0; i < count; i++) { const node = nodeById.get(ids[i]); if (!node) continue; if (horizontal) { result.push({ ...node, x: cx - totalDepth / 2 + layer * depth, y: cy - totalSpread / 2 + i * spread }); } else { result.push({ ...node, x: cx - totalSpread / 2 + i * spread, y: cy - totalDepth / 2 + layer * depth }); } } }
  for (const n of nodes) { if (!result.find(r => r.id === n.id)) result.push(n); } return result;
}

function levelLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  const degree = new Map<string, number>(); nodes.forEach(n => degree.set(n.id, 0));
  for (const e of edges) { degree.set(e.sourceNodeId, (degree.get(e.sourceNodeId) || 0) + 1); degree.set(e.targetNodeId, (degree.get(e.targetNodeId) || 0) + 1); }
  const sorted = [...nodes].sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0)); const result: GraphNode[] = []; let ring = 0, idx = 0;
  while (idx < sorted.length) { if (ring === 0) { result.push({ ...sorted[idx], x: cx, y: cy }); idx++; } else { const ringRadius = ring * 200; const circumference = 2 * Math.PI * ringRadius; const maxPerRing = Math.max(1, Math.floor(circumference / 130)); const count = Math.min(maxPerRing, sorted.length - idx); for (let i = 0; i < count && idx < sorted.length; i++) { const angle = (2 * Math.PI * i) / count - Math.PI / 2; result.push({ ...sorted[idx], x: cx + ringRadius * Math.cos(angle), y: cy + ringRadius * Math.sin(angle) }); idx++; } } ring++; } return result;
}

function colorLayout(nodes: GraphNode[], cx: number, cy: number, gx: number, gy: number): GraphNode[] {
  const groups = new Map<string, GraphNode[]>(); for (const n of nodes) { const key = n.objectTypeId || 'unknown'; const arr = groups.get(key) || []; arr.push(n); groups.set(key, arr); }
  const groupKeys = [...groups.keys()]; const colSpacing = Math.max(gx * 1.2, 250); const totalWidth = (groupKeys.length - 1) * colSpacing; const result: GraphNode[] = [];
  groupKeys.forEach((key, gi) => { const group = groups.get(key)!; const groupX = cx - totalWidth / 2 + gi * colSpacing; const rowSpacing = 120; const totalHeight = (group.length - 1) * rowSpacing; group.forEach((n, ni) => { result.push({ ...n, x: groupX, y: cy - totalHeight / 2 + ni * rowSpacing }); }); }); return result;
}

function forceLayout(nodes: GraphNode[], edges: GraphEdge[], cx: number, cy: number): GraphNode[] {
  const radius = Math.max(200, nodes.length * 40);
  let positioned = nodes.map((n, i) => ({ ...n, x: cx + radius * Math.cos((2 * Math.PI * i) / nodes.length), y: cy + radius * Math.sin((2 * Math.PI * i) / nodes.length) }));
  const nodeIndex = new Map<string, number>(); positioned.forEach((n, i) => nodeIndex.set(n.id, i));
  for (let iter = 0; iter < 60; iter++) { const fx = new Float64Array(positioned.length); const fy = new Float64Array(positioned.length);
    for (let i = 0; i < positioned.length; i++) { for (let j = i + 1; j < positioned.length; j++) { const dx = positioned[i].x - positioned[j].x; const dy = positioned[i].y - positioned[j].y; const dist = Math.sqrt(dx * dx + dy * dy) || 1; const force = 25000 / (dist * dist); fx[i] += (dx / dist) * force; fy[i] += (dy / dist) * force; fx[j] -= (dx / dist) * force; fy[j] -= (dy / dist) * force; } }
    for (const edge of edges) { const si = nodeIndex.get(edge.sourceNodeId), ti = nodeIndex.get(edge.targetNodeId); if (si === undefined || ti === undefined) continue; const dx = positioned[si].x - positioned[ti].x; const dy = positioned[si].y - positioned[ti].y; const dist = Math.sqrt(dx * dx + dy * dy) || 1; const force = (dist - 180) * 0.005; fx[si] -= (dx / dist) * force; fy[si] -= (dy / dist) * force; fx[ti] += (dx / dist) * force; fy[ti] += (dy / dist) * force; }
    for (let i = 0; i < positioned.length; i++) { fx[i] += (cx - positioned[i].x) * 0.002; fy[i] += (cy - positioned[i].y) * 0.002; }
    const damping = Math.max(0.1, 0.85 - iter * 0.012); positioned = positioned.map((n, i) => ({ ...n, x: n.x + fx[i] * damping, y: n.y + fy[i] * damping })); } return positioned;
}

// ─────────────────────────────────────────────────────────────────
// EDGE COMPONENT
// ─────────────────────────────────────────────────────────────────

function EdgeElement({ edge, sourceNode, targetNode }: { edge: GraphEdge; sourceNode: GraphNode; targetNode: GraphNode }) {
  const sx = sourceNode.x, sy = sourceNode.y + 30, tx = targetNode.x, ty = targetNode.y + 30;
  const dx = tx - sx, dy = ty - sy; const dist = Math.sqrt(dx * dx + dy * dy) || 1; const offset = 32;
  const x1 = sx + (dx / dist) * offset, y1 = sy + (dy / dist) * offset;
  const x2 = tx - (dx / dist) * offset, y2 = ty - (dy / dist) * offset;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const angle = Math.atan2(y2 - y1, x2 - x1); const al = 8;
  const ax1 = x2 - al * Math.cos(angle - 0.4), ay1 = y2 - al * Math.sin(angle - 0.4);
  const ax2 = x2 - al * Math.cos(angle + 0.4), ay2 = y2 - al * Math.sin(angle + 0.4);
  const isPending = edge.isPending; const strokeColor = isPending ? '#d97706' : 'var(--ws-text-tertiary, #94a3b8)'; const strokeDash = isPending ? '6 4' : undefined; const opacity = isPending ? 0.7 : 0.6;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={strokeColor} strokeWidth={isPending ? 2 : 1.5} strokeDasharray={strokeDash} opacity={opacity} />
      <polygon points={`${x2},${y2} ${ax1},${ay1} ${ax2},${ay2}`} fill={strokeColor} opacity={opacity} />
      {edge.linkTypeName && (<><rect x={mx - 34} y={my - 9} width={68} height={18} rx={4} fill={isPending ? '#fffbeb' : 'var(--ws-bg-elevated, white)'} stroke={isPending ? '#d97706' : 'var(--ws-border, #e5e7eb)'} strokeWidth={isPending ? 0.8 : 0.5} strokeDasharray={isPending ? '3 2' : undefined} />
        <text x={mx} y={my + 3} textAnchor="middle" fontSize={8} fill={isPending ? '#92400e' : 'var(--ws-text-tertiary, #8b949e)'} fontFamily="inherit" fontWeight={500}>{isPending ? '⏳ ' : ''}{edge.linkTypeName.length > 10 ? edge.linkTypeName.substring(0, 10) + '…' : edge.linkTypeName}</text></>)}
    </g>
  );
}

// ─────────────────────────────────────────────────────────────────
// NODE COMPONENT
// ─────────────────────────────────────────────────────────────────

function NodeElement({ node, isSelected, onSelect, onContextMenu, onDragStart, onExpandParents, onExpandChildren, hasParents, hasChildren, parentsExpanded, childrenExpanded, colorOverride, isPaintMode }: {
  node: GraphNode; isSelected: boolean;
  onSelect: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  onDragStart: (e: React.MouseEvent, id: string) => void;
  onExpandParents?: () => void;
  onExpandChildren?: () => void;
  hasParents?: boolean;
  hasChildren?: boolean;
  parentsExpanded?: boolean;
  childrenExpanded?: boolean;
  colorOverride?: string | null;
  isPaintMode?: boolean;
}) {
  const W = 80; const isPending = node.isPending;
  // Apply color override from color groups
  const effectiveNode = colorOverride ? { ...node, color: colorOverride } : node;

  // ── Lineage mode: Foundry-style two-band card ──
  // Top band: object type color with icon(s)
  // Bottom band: dark with name + inline < > arrows
  if (node.isLineageMode) {
    const LW = 200, topH = 32, botH = 28, LH = topH + botH;
    const color = effectiveNode.color || '#2d72d2';
    const lmIsCamo = isCamoColor(color);
    const lmSolid = lmIsCamo ? resolveColor(color) : color;
    const lmFill = lmIsCamo ? `url(#${camoPatternId(color)})` : color;
    const displayLabel = (node.label || node.objectTypeName || '?');
    const truncLabel = displayLabel.length > 18 ? displayLabel.substring(0, 18) + '…' : displayLabel;

    return (
      <g transform={`translate(${node.x}, ${node.y})`}>
        {/* Selection ring */}
        {isSelected && (
          <rect x={-LW / 2 - 4} y={-4} width={LW + 8} height={LH + 8} rx={12}
            fill="none" stroke={lmSolid} strokeWidth={3} />
        )}

        {/* ── Card container (clipping for rounded corners) ── */}
        <g onClick={e => { e.stopPropagation(); onSelect(node.id); }}
          onContextMenu={e => onContextMenu(e, node.id)}
          onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); } }}
          style={{ cursor: 'grab' }}
        >
          {/* Outer border */}
          <rect x={-LW / 2} y={0} width={LW} height={LH} rx={8}
            fill="none" stroke={lmSolid} strokeWidth={1.5}
          />

          {/* ── Top band: object type color ── */}
          <rect x={-LW / 2 + 0.5} y={0.5} width={LW - 1} height={topH} rx={7.5}
            fill={lmFill} opacity={0.85}
          />
          {/* Square off bottom corners of top band */}
          <rect x={-LW / 2 + 0.5} y={topH - 8} width={LW - 1} height={9}
            fill={lmFill} opacity={0.85}
          />

          {/* Icon (centered in top band) */}
          <g transform={`translate(${-10}, ${topH / 2 - 10})`}>
            <svg width={20} height={20} viewBox="0 0 16 16" fill="white" opacity={0.9}>
              {(BP[node.icon || 'cube'] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>

          {/* Link icon (top-right) */}
          <g transform={`translate(${LW / 2 - 20}, ${topH / 2 - 7})`} opacity={0.7}>
            <svg width={14} height={14} viewBox="0 0 16 16" fill="white">
              {(BP['link'] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>

          {/* ── Bottom band: dark ── */}
          <rect x={-LW / 2 + 0.5} y={topH} width={LW - 1} height={botH} rx={0}
            fill="var(--ws-lineage-card-bg, #1a1a2e)"
          />
          {/* Round only bottom corners */}
          <rect x={-LW / 2 + 0.5} y={topH} width={LW - 1} height={botH - 0.5}
            fill="var(--ws-lineage-card-bg, #1a1a2e)"
            rx={0}
            style={{ clipPath: 'inset(0 round 0 0 7px 7px)' }}
          />
        </g>

        {/* ── Bottom band content: ‹ Name › ── */}
        {/* Left chevron — ‹ to expand, › to collapse */}
        <g onClick={e => { e.stopPropagation(); onExpandParents?.(); }}
          style={{ cursor: onExpandParents ? 'pointer' : 'default' }}
          opacity={onExpandParents ? 1 : 0.3}
        >
          <text x={-LW / 2 + 10} y={topH + botH / 2 + 5}
            fontSize={18} fontWeight={700} fontFamily="inherit"
            fill={parentsExpanded ? 'white' : 'rgba(255,255,255,0.55)'}
          >
            {parentsExpanded ? '›' : '‹'}
          </text>
        </g>

        {/* Name */}
        <text x={0} y={topH + botH / 2 + 5}
          textAnchor="middle" fontSize={12} fontWeight={600}
          fill="white" fontFamily="inherit"
        >
          {truncLabel}
        </text>

        {/* Right chevron — › to expand, ‹ to collapse */}
        <g onClick={e => { e.stopPropagation(); onExpandChildren?.(); }}
          style={{ cursor: onExpandChildren ? 'pointer' : 'default' }}
          opacity={onExpandChildren ? 1 : 0.3}
        >
          <text x={LW / 2 - 18} y={topH + botH / 2 + 5}
            fontSize={18} fontWeight={700} fontFamily="inherit"
            fill={childrenExpanded ? 'white' : 'rgba(255,255,255,0.55)'}
          >
            {childrenExpanded ? '‹' : '›'}
          </text>
        </g>
      </g>
    );
  }

  // ── Cluster node (represents an entire object type) ──
  if (node.isCluster) {
    const count = node.objectCount ?? 0;
    const clrColor = effectiveNode.color;
    const clSolid = resolveColor(clrColor);
    return (
      <g transform={`translate(${node.x}, ${node.y})`} onClick={e => { e.stopPropagation(); onSelect(node.id); }} onContextMenu={e => onContextMenu(e, node.id)} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); }}} style={{ cursor: isPaintMode ? 'pointer' : 'grab' }}>
        {isSelected && (<rect x={-W / 2 - 4} y={-4} width={W + 8} height={98} rx={8} fill="none" stroke="#e8a838" strokeWidth={2.5} strokeDasharray="4 2" />)}
        {/* Main box */}
        <rect x={-30} y={0} width={60} height={60} rx={10} fill={clSolid} opacity={0.10} />
        <rect x={-30} y={0} width={60} height={60} rx={10} fill="none" stroke={clSolid} strokeWidth={1.2} opacity={0.35} />
        {/* Icon */}
        <g transform="translate(-12, 18)">{renderIconByName(node.icon || 'cube', 24, clrColor)}</g>
        {/* Label pill */}
        <rect x={-W / 2} y={65} width={W} height={22} rx={4} fill="var(--ws-bg-elevated, white)" stroke={isSelected ? '#e8a838' : 'var(--ws-border, #e5e7eb)'} strokeWidth={isSelected ? 1.5 : 1} />
        <text x={0} y={79} textAnchor="middle" fontSize={12} fill="var(--ws-text, #1d1d1f)" fontFamily="inherit" fontWeight={600}>{count}</text>
      </g>
    );
  }

  // ── Standard node (individual object) ─��
  const stdColor = effectiveNode.color;
  const stdSolid = resolveColor(stdColor);
  return (
    <g transform={`translate(${node.x}, ${node.y})`} onClick={e => { e.stopPropagation(); onSelect(node.id); }} onContextMenu={e => onContextMenu(e, node.id)} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); }}} style={{ cursor: isPaintMode ? 'pointer' : 'grab' }} opacity={isPending ? 0.55 : 1}>
      {isSelected && (<rect x={-W / 2 - 4} y={-4} width={W + 8} height={98} rx={6} fill="none" stroke={isPending ? '#d97706' : '#e8a838'} strokeWidth={2.5} strokeDasharray={isPending ? '6 3' : '4 2'} />)}
      {isSelected && (<g transform="translate(-24, -28)"><rect width={64} height={22} rx={4} fill={isPending ? '#92400e' : '#3d3d3f'} /><g stroke="white" strokeWidth="1.2" opacity={0.7} transform="translate(4,3)"><circle cx="5" cy="5" r="1" /><circle cx="11" cy="5" r="1" /><circle cx="5" cy="9" r="1" /><circle cx="11" cy="9" r="1" /><circle cx="5" cy="13" r="1" /><circle cx="11" cy="13" r="1" /></g>
        {isPending ? (<><text x={30} y={15} textAnchor="middle" fontSize={11} fill="white" fontWeight={700}>?</text><g transform="translate(42,3)"><circle cx="8" cy="8" r="7" fill="#ef4444" opacity={0.8} /><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="white" strokeWidth="1.5" /></g></>) : (<><path d="M30 5l3 3-7 7H23v-3z" stroke="white" strokeWidth="1.1" fill="none" opacity={0.7} /><g transform="translate(42,3)"><circle cx="8" cy="8" r="7" fill="#ef4444" opacity={0.8} /><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="white" strokeWidth="1.5" /></g></>)}</g>)}
      <rect x={-30} y={0} width={60} height={60} rx={8} fill={isPending ? '#fef3c7' : stdSolid} opacity={isPending ? 0.3 : 0.12} strokeDasharray={isPending ? '4 3' : undefined} stroke={isPending ? '#d97706' : stdSolid} strokeWidth={isPending ? 1.5 : 1} />
      {!isPending && (<rect x={-30} y={0} width={60} height={60} rx={8} fill="none" stroke={stdSolid} strokeWidth={1} opacity={0.3} />)}
      {isPending ? (<g transform="translate(0, 30)"><path d="M0-14L14-7V7L0 14L-14 7V-7Z" fill="none" stroke="#d97706" strokeWidth={1.5} strokeDasharray="3 2" opacity={0.5} /><text x={0} y={6} textAnchor="middle" fontSize={18} fill="#d97706" fontWeight={700} opacity={0.7}>?</text></g>) : (<g transform="translate(-12, 18)">{renderIconByName(node.icon || 'cube', 24, stdColor)}</g>)}
      <rect x={-W / 2} y={65} width={W} height={22} rx={3} fill={isPending ? '#fffbeb' : 'var(--ws-bg-elevated, white)'} stroke={isPending ? '#d97706' : isSelected ? '#e8a838' : 'var(--ws-border, #e5e7eb)'} strokeWidth={isSelected ? 1.5 : 1} strokeDasharray={isPending ? '3 2' : undefined} />
      <text x={0} y={79} textAnchor="middle" fontSize={isPending ? 10 : 11} fill={isPending ? '#92400e' : 'var(--ws-text, #1d1d1f)'} fontFamily="inherit" fontWeight={500} fontStyle={isPending ? 'italic' : 'normal'}>{isPending ? '⏳ ' : ''}{(node.label || '?').length > 8 ? (node.label || '?').substring(0, 8) + '…' : node.label || '?'}</text>
    </g>
  );
}

// ─────────────────────────────────────────────────────────────────
// LINEAGE ARTIFACT — rectangular card in the graph
// ─────────────────────────────────────────────────────────────────

// Artifact type label colors (used for the small type pill only)
const LINEAGE_TYPE_ACCENT: Record<string, string> = {
  credential: '#8b5cf6', sync: '#ec4899', dataset: '#2D8659',
  mapping: '#c2410c', link_type: '#64748b', object_type: '#2d72d2',
  file: '#78909C', graph: '#CF3F38', page: '#FBBF24', workflow: '#F59E0B',
  dashboard: '#2d72d2', notebook: '#845EF7', training_run: '#8B5CF6', trained_model: '#8B5CF6',
};

// Default appearance: white/neutral cards waiting to be painted
const LINEAGE_COLORS: Record<string, { bg: string; border: string; text: string; icon: string }> = {
  credential: { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8b5cf6', icon: 'database' },
  sync:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#ec4899', icon: 'refresh' },
  dataset:    { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2D8659', icon: 'th' },
  mapping:    { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#c2410c', icon: 'property' },
  link_type:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#64748b', icon: 'link' },
  object_type:{ bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'cube' },
  file:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#78909C', icon: 'document' },
  graph:      { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#CF3F38', icon: 'layout' },
  page:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#FBBF24', icon: 'document' },
  workflow:   { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#F59E0B', icon: 'flow-branch' },
  dashboard:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'page-layout' },
  notebook:   { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#845EF7', icon: 'manual' },
  training_run:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8B5CF6', icon: 'learning' },
  trained_model: { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8B5CF6', icon: 'model' },
};

function LineageArtifactElement({ node, isSelected, onSelect, onDragStart, onContextMenu, colorOverride, isPaintMode, onExpandLeft, onExpandRight, hasLeft, hasRight, leftExpanded, rightExpanded, dimmed, isDragging }: {
  node: LineageNode; isSelected: boolean;
  onSelect: (id: string) => void;
  onDragStart: (e: React.MouseEvent, id: string) => void;
  onContextMenu?: (e: React.MouseEvent, id: string) => void;
  colorOverride?: string | null;
  isPaintMode?: boolean;
  onExpandLeft?: () => void;
  onExpandRight?: () => void;
  hasLeft?: boolean;
  hasRight?: boolean;
  leftExpanded?: boolean;
  rightExpanded?: boolean;
  dimmed?: boolean;
  isDragging?: boolean;
}) {
  const W = 180, H = 44;
  const scheme = LINEAGE_COLORS[node.type] || LINEAGE_COLORS.dataset;
  const typeAccent = LINEAGE_TYPE_ACCENT[node.type] || '#64748b';
  const icon = node.metadata?.icon || scheme.icon;
  const x = node.x || 0, y = node.y || 0;

  const painted = !!colorOverride;
  const paintedCamo = painted && isCamoColor(colorOverride!);
  const paintedSolid = paintedCamo ? resolveColor(colorOverride!) : (colorOverride || undefined);
  const paintedFill = paintedCamo ? `url(#${camoPatternId(colorOverride!)})` : (colorOverride || undefined);

  // Type label
  const TYPE_LABELS: Record<string, string> = {
    credential: 'SOURCE', sync: 'SYNC', dataset: 'DATASET', mapping: 'MAPPING',
    link_type: 'LINK TYPE', object_type: 'OBJECT TYPE', file: 'FILE', graph: 'GRAPH',
    page: 'PAGE', workflow: 'WORKFLOW', dashboard: 'DASHBOARD', notebook: 'NOTEBOOK',
    training_run: 'TRAINING RUN', trained_model: 'MODEL',
  };
  const typeLabel = TYPE_LABELS[node.type] || node.type.toUpperCase().replace(/_/g, ' ');

  // Subtitle
  let subtitle = '';
  if (node.type === 'credential') subtitle = node.metadata?.serviceType || '';
  else if (node.type === 'dataset') subtitle = node.metadata?.rowCount ? `${node.metadata.rowCount} rows · ${node.metadata.columnCount || 0} cols` : '';
  else if (node.type === 'sync') subtitle = node.metadata?.syncType === 'SNAPSHOT' ? `Full sync · ${node.metadata?.rowCount || 0} rows` : `${node.metadata?.syncType || 'Sync'} · ${node.metadata?.rowCount || 0} rows`;
  else if (node.type === 'mapping') subtitle = `${node.metadata?.propertyCount || 0} properties mapped`;
  else if (node.type === 'object_type') subtitle = node.metadata?.objectCount ? `${node.metadata.objectCount} objects` : '';
  else if (node.type === 'link_type') subtitle = node.metadata?.cardinality?.replace(/_/g, ' ') || '';

  // ── Colors: dimmed = painted keeps color but tenue, unpainted goes gray ──
  const dim = dimmed && !isSelected;
  const dimPainted = dim && painted; // painted + dimmed = keep color, just lower opacity
  const dimUnpainted = dim && !painted; // unpainted + dimmed = gray
  const cardBg = dimUnpainted ? 'var(--ws-bg-elevated, #f3f4f6)' : (painted ? (paintedFill || colorOverride!) : scheme.bg);
  const cardStroke = dimUnpainted ? 'var(--ws-border, #d1d5db)' : (painted ? (paintedSolid || colorOverride!) : (isSelected ? typeAccent : scheme.border));
  const pillBg = dimUnpainted ? '#9ca3af' : (painted ? (paintedFill || colorOverride!) : typeAccent);
  const pillText = '#fff';
  const iconColor = dimUnpainted ? '#9ca3af' : (painted ? 'white' : typeAccent);
  const nameColor = dimUnpainted ? '#9ca3af' : (painted ? 'white' : 'var(--ws-text, #1d1d1f)');
  const subtitleColor = dimUnpainted ? '#b0b7c3' : (painted ? 'rgba(255,255,255,0.7)' : 'var(--ws-text-tertiary, #8b949e)');
  // Painted artifacts just get lower opacity when dimmed
  const groupOpacity = dimPainted ? 0.45 : 1;

  // Chevron area width
  const chevW = 20;
  // Text area start (after left chevron if present)
  const textX = -W / 2 + (hasLeft ? chevW + 8 : 12);
  // No CSS transition for position — animation is driven by state updates so edges follow

  // ── Two-band card for object_type / link_type (matches graph node lineage style) ──
  const isTwoBand = node.type === 'object_type' || node.type === 'link_type';
  if (isTwoBand) {
    const LW = 200, topH = 32, botH = 28, LH = topH + botH;
    const color = node.metadata?.color || typeAccent;
    const lmIsCamo = isCamoColor(color);
    const lmSolid = lmIsCamo ? resolveColor(color) : color;
    const lmFill = lmIsCamo ? `url(#${camoPatternId(color)})` : color;
    const truncLabel = node.name.length > 18 ? node.name.substring(0, 18) + '…' : node.name;

    return (
      <g style={{ transform: `translate(${x}px, ${y}px)`, opacity: groupOpacity }}>
        {/* Selection ring */}
        {isSelected && (
          <rect x={-LW / 2 - 4} y={-LH / 2 - 4} width={LW + 8} height={LH + 8} rx={12}
            fill="none" stroke={lmSolid} strokeWidth={3} />
        )}

        <g onClick={e => { e.stopPropagation(); onSelect(node.id); }}
          onContextMenu={e => { if (onContextMenu) { e.preventDefault(); e.stopPropagation(); onContextMenu(e, node.id); } }}
          onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); } }}
          style={{ cursor: isPaintMode ? 'pointer' : 'grab' }}
        >
          {/* Outer border */}
          <rect x={-LW / 2} y={-LH / 2} width={LW} height={LH} rx={8}
            fill="none" stroke={lmSolid} strokeWidth={1.5} />

          {/* Top band: colored */}
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + 0.5} width={LW - 1} height={topH} rx={7.5}
            fill={lmFill} opacity={0.85} />
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH - 8} width={LW - 1} height={9}
            fill={lmFill} opacity={0.85} />

          {/* Icon (centered in top band) */}
          <g transform={`translate(-10, ${-LH / 2 + topH / 2 - 10})`}>
            <svg width={20} height={20} viewBox="0 0 16 16" fill="white" opacity={0.9}>
              {(BP[icon] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>

          {/* Link icon (top-right) */}
          <g transform={`translate(${LW / 2 - 20}, ${-LH / 2 + topH / 2 - 7})`} opacity={0.7}>
            <svg width={14} height={14} viewBox="0 0 16 16" fill="white">
              {(BP['link'] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>

          {/* Bottom band: dark */}
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH} width={LW - 1} height={botH}
            fill="var(--ws-lineage-card-bg, #1a1a2e)" />
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH} width={LW - 1} height={botH - 0.5}
            fill="var(--ws-lineage-card-bg, #1a1a2e)" rx={0}
            style={{ clipPath: 'inset(0 round 0 0 7px 7px)' }} />
        </g>

        {/* Bottom band content: ‹ Name › */}
        {hasLeft && (
          <g onClick={e => { e.stopPropagation(); onExpandLeft?.(); }} style={{ cursor: 'pointer' }}>
            <text x={-LW / 2 + 10} y={-LH / 2 + topH + botH / 2 + 5}
              fontSize={18} fontWeight={700} fontFamily="inherit"
              fill={leftExpanded ? 'white' : 'rgba(255,255,255,0.55)'}
            >{leftExpanded ? '›' : '‹'}</text>
          </g>
        )}
        <text x={0} y={-LH / 2 + topH + botH / 2 + 5}
          textAnchor="middle" fontSize={12} fontWeight={600}
          fill="white" fontFamily="inherit"
        >{truncLabel}</text>
        {hasRight && (
          <g onClick={e => { e.stopPropagation(); onExpandRight?.(); }} style={{ cursor: 'pointer' }}>
            <text x={LW / 2 - 16} y={-LH / 2 + topH + botH / 2 + 5}
              fontSize={18} fontWeight={700} fontFamily="inherit"
              fill={rightExpanded ? '‹' : 'rgba(255,255,255,0.55)'}
            >{rightExpanded ? '‹' : '›'}</text>
          </g>
        )}
      </g>
    );
  }

  // ── Single-band card for other artifact types (credential, dataset, etc.) ──
  return (
    <g style={{ transform: `translate(${x}px, ${y}px)`, opacity: groupOpacity }}>
      {/* Main card group */}
      <g onClick={e => { e.stopPropagation(); onSelect(node.id); }}
        onContextMenu={e => { if (onContextMenu) { e.preventDefault(); e.stopPropagation(); onContextMenu(e, node.id); } }}
        onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); } }}
        style={{ cursor: isPaintMode ? 'pointer' : 'grab' }}
      >
        {/* Selection ring */}
        {isSelected && (
          <rect x={-W / 2 - 3} y={-H / 2 - 3} width={W + 6} height={H + 6} rx={10}
            fill="none" stroke={painted ? (paintedSolid || colorOverride) : typeAccent} strokeWidth={2} strokeDasharray="4 2" opacity={0.6}
          />
        )}
        {/* Shadow */}
        <rect x={-W / 2 + 1} y={-H / 2 + 2} width={W} height={H} rx={8}
          fill="var(--ws-text, #1d1d1f)" opacity={0.04}
        />
        {/* Card background */}
        <rect x={-W / 2} y={-H / 2} width={W} height={H} rx={8}
          fill={cardBg}
          stroke={cardStroke}
          strokeWidth={isSelected ? 1.5 : 1}
          strokeDasharray={node.type === 'sync' ? '4 3' : undefined}
        />
        {/* Type label pill */}
        <rect x={-W / 2 + 8} y={-H / 2 - 8} width={typeLabel.length * 5.5 + 12} height={14} rx={3}
          fill={pillBg} opacity={0.85}
        />
        <text x={-W / 2 + 8 + (typeLabel.length * 5.5 + 12) / 2} y={-H / 2 + 2} textAnchor="middle"
          fontSize={7} fontWeight={700} fill={pillText} fontFamily="inherit" letterSpacing={0.5}
        >
          {typeLabel}
        </text>
        {/* Icon */}
        <g transform={`translate(${textX}, -8)`}>
          <svg width={16} height={16} viewBox="0 0 16 16" fill={iconColor}>
            {(BP[icon] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
          </svg>
        </g>
        {/* Name */}
        <text x={textX + 22} y={subtitle ? -1 : 4} fontSize={11.5} fontWeight={600}
          fill={nameColor} fontFamily="inherit"
        >
          {node.name.length > 16 ? node.name.substring(0, 16) + '…' : node.name}
        </text>
        {/* Subtitle */}
        {subtitle && (
          <text x={textX + 22} y={13} fontSize={9} fill={subtitleColor} fontFamily="inherit" fontWeight={500}>
            {subtitle}
          </text>
        )}
      </g>

      {/* ── Left chevron ── */}
      {hasLeft && (
        <g onClick={e => { e.stopPropagation(); onExpandLeft?.(); }} style={{ cursor: 'pointer' }}>
          <rect x={-W / 2} y={-H / 2} width={chevW} height={H} rx={0} fill="transparent" />
          <text x={-W / 2 + 7} y={4}
            fontSize={16} fontWeight={700} fontFamily="inherit"
            fill={painted ? (leftExpanded ? 'white' : 'rgba(255,255,255,0.55)') : (leftExpanded ? typeAccent : 'var(--ws-text-tertiary, #8b949e)')}
          >
            {leftExpanded ? '›' : '‹'}
          </text>
        </g>
      )}

      {/* ── Right chevron ── */}
      {hasRight && (
        <g onClick={e => { e.stopPropagation(); onExpandRight?.(); }} style={{ cursor: 'pointer' }}>
          <rect x={W / 2 - chevW} y={-H / 2} width={chevW} height={H} rx={0} fill="transparent" />
          <text x={W / 2 - 14} y={4}
            fontSize={16} fontWeight={700} fontFamily="inherit"
            fill={painted ? (rightExpanded ? 'white' : 'rgba(255,255,255,0.55)') : (rightExpanded ? typeAccent : 'var(--ws-text-tertiary, #8b949e)')}
          >
            {rightExpanded ? '‹' : '›'}
          </text>
        </g>
      )}
    </g>
  );
}

// ── Lineage edge (different style from object link edges) ──

const LINEAGE_EDGE_COLORS: Record<string, string> = {
  sources: 'rgba(139,92,246,0.45)',   // purple — credential → dataset
  syncs: 'rgba(236,72,153,0.4)',      // pink — sync → dataset
  maps_to: 'rgba(234,88,12,0.4)',     // orange — dataset → mapping
  backs: 'rgba(234,88,12,0.5)',       // orange — mapping → object type
  links_to: 'rgba(100,116,139,0.35)', // gray — link types
};

/** Compute the point where a ray from center (cx,cy) toward (tx,ty) exits a rectangle of half-dims (hw,hh). */
function rectEdgePoint(cx: number, cy: number, hw: number, hh: number, tx: number, ty: number): [number, number] {
  const dx = tx - cx, dy = ty - cy;
  if (dx === 0 && dy === 0) return [cx + hw, cy];
  const absDx = Math.abs(dx), absDy = Math.abs(dy);
  // Which edge is hit first?
  const scaleX = absDx > 0 ? hw / absDx : Infinity;
  const scaleY = absDy > 0 ? hh / absDy : Infinity;
  const s = Math.min(scaleX, scaleY);
  return [cx + dx * s, cy + dy * s];
}

function LineageEdgeElement({ edge, sourceNode, targetNode, isGraphNode, dimmed }: { edge: LineageEdge; sourceNode: LineageNode; targetNode: LineageNode; isGraphNode?: 'source' | 'target' | null; dimmed?: boolean }) {
  // Dimensions per node type:
  // Graph node (isGraphNode): 80×60, centered at (x, y) — y already includes +30 offset from caller
  // Artifact card: 180×44, centered at (x, y)
  // Graph node in lineage mode: 200×60, centered at (x, y) — also pre-offset
  const srcCx = sourceNode.x || 0, srcCy = sourceNode.y || 0;
  const tgtCx = targetNode.x || 0, tgtCy = targetNode.y || 0;

  // Graph node in lineage mode: LW=200, LH=60 → halfW=100, halfH=30
  // Artifact card: W=180, H=44 → halfW=90, halfH=22
  const srcHW = isGraphNode === 'source' ? 100 : 90;
  const srcHH = isGraphNode === 'source' ? 30 : 22;
  const tgtHW = isGraphNode === 'target' ? 100 : 90;
  const tgtHH = isGraphNode === 'target' ? 30 : 22;

  const GAP = 4; // small gap so arrow doesn't touch the card
  const [sx, sy] = rectEdgePoint(srcCx, srcCy, srcHW + GAP, srcHH + GAP, tgtCx, tgtCy);
  const [tx, ty] = rectEdgePoint(tgtCx, tgtCy, tgtHW + GAP, tgtHH + GAP, srcCx, srcCy);

  const color = LINEAGE_EDGE_COLORS[edge.type] || 'var(--ws-text-quaternary, #d0d7de)';
  const edgeColor = dimmed ? 'rgba(180,180,190,0.2)' : color;

  // Arrowhead (same style as EdgeElement)
  const angle = Math.atan2(ty - sy, tx - sx);
  const al = 8;
  const ax1 = tx - al * Math.cos(angle - 0.4), ay1 = ty - al * Math.sin(angle - 0.4);
  const ax2 = tx - al * Math.cos(angle + 0.4), ay2 = ty - al * Math.sin(angle + 0.4);

  return (
    <g>
      <line x1={sx} y1={sy} x2={tx} y2={ty} stroke={edgeColor} strokeWidth={1.5}
        strokeDasharray={edge.type === 'syncs' ? '5 3' : undefined} opacity={0.6}
      />
      <polygon points={`${tx},${ty} ${ax1},${ay1} ${ax2},${ay2}`} fill={edgeColor} opacity={0.6} />
    </g>
  );
}

// ── Lineage DAG layout ──


// NodeContextMenu — extracted to ./NodeContextMenu.tsx

// ─────────────────────────────────────────────────────────────────
// SELECTION PANEL
// ─────────────────────────────────────────────────────────────────

function SelectionPanel({ node, onDismiss, onMaterialize }: { node: GraphNode; onDismiss?: () => void; onMaterialize?: () => void }) {
  const [detailTab, setDetailTab] = useState<SelectionDetailTab>('properties');
  const [filter, setFilter] = useState('');

  if (node.isPending) {
    return (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: '1.5px dashed #d97706' }}><span style={{ fontSize: 18, color: '#d97706', fontWeight: 700 }}>?</span></div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: '#92400e', fontStyle: 'italic' }}>{node.label}</div><div style={{ fontSize: 10.5, color: '#d97706' }}>Pending · {node.objectTypeName || 'Unknown type'}</div></div>
      </div>
      <div style={{ padding: '8px 12px', margin: '4px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}><div style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 4 }}>⏳ Pending Link Target</div><div style={{ fontSize: 11, color: '#a16207', lineHeight: 1.5 }}>This entity was detected by AI during extraction but hasn&apos;t been materialized as a real object yet.</div></div>
      <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
        <button onClick={onDismiss} style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>Dismiss pending link</button>
        <button onClick={onMaterialize} style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>Materialize as object</button>
      </div>
    </>);
  }

  const [clusterTip, setClusterTip] = useState(false);
  const clusterIconRef = useRef<HTMLSpanElement>(null);

  if (node.isCluster) {
    const objs = node.clusterObjects || [];
    return (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: `${resolveColor(node.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(node.icon || 'cube', 20, node.color)}</div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{node.objectTypeName}</div><div style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>{node.objectCount ?? objs.length} objects</div></div>
        <span ref={clusterIconRef} style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }} onMouseEnter={() => setClusterTip(true)} onMouseLeave={() => setClusterTip(false)}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9.5" fill="#4b83f0" /><text x="10" y="14.5" textAnchor="middle" fontSize="13" fontWeight="700" fontFamily="serif" fill="#ffffff">i</text></svg>
        </span>
        {clusterTip && clusterIconRef.current && createPortal(
          (() => { const r = clusterIconRef.current!.getBoundingClientRect(); return (
            <div style={{ position: 'fixed', left: r.left + r.width / 2, top: r.bottom + 8, transform: 'translateX(-50%)', width: 280, padding: '7px 14px', borderRadius: 6, background: '#1b1f23', color: '#e6edf3', fontSize: 11.5, fontWeight: 500, lineHeight: 1.5, pointerEvents: 'none', zIndex: 10001, boxShadow: '0 4px 16px rgba(0,0,0,0.3)', whiteSpace: 'normal' }}>
              Object Type Cluster — represents all &quot;{node.objectTypeName}&quot; objects. Expand to see them individually.
              <div style={{ position: 'absolute', top: -5, left: '50%', transform: 'translateX(-50%)', width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderBottom: '5px solid #1b1f23' }} />
            </div>
          ); })(),
          document.body
        )}
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 12px' }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 6 }}>Objects ({objs.length})</div>
        {objs.slice(0, 50).map(o => (
          <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
            <div style={{ width: 6, height: 6, borderRadius: 2, background: resolveColor(node.color), flexShrink: 0 }} />
            <span style={{ color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name || o.primary_key}</span>
          </div>
        ))}
      </div>
    </>);
  }

  const props = Object.entries(node.properties || {}).filter(([k]) => !HIDDEN_KEYS.has(k.toLowerCase().replace(/ /g, '_'))).sort(([a], [b]) => a.localeCompare(b));
  const filtered = filter ? props.filter(([k, v]) => k.toLowerCase().includes(filter.toLowerCase()) || String(v).toLowerCase().includes(filter.toLowerCase())) : props;

  return (<>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
      <div style={{ width: 36, height: 36, borderRadius: 8, background: `${resolveColor(node.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(node.icon || 'cube', 20, node.color)}</div>
      <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{node.label}</div><div style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>&quot;{node.objectTypeName}&quot;</div></div>
    </div>
    <div style={{ display: 'flex', gap: 0, padding: '0 12px', borderBottom: '1px solid var(--ws-border, #e5e7eb)' }}>
      {(['properties', 'series', 'events'] as SelectionDetailTab[]).map(tab => (<button key={tab} onClick={() => setDetailTab(tab)} style={{ padding: '6px 10px', fontSize: 12, fontWeight: detailTab === tab ? 600 : 400, color: detailTab === tab ? '#2d72d2' : 'var(--ws-text-tertiary, #8b949e)', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottomWidth: 2, borderBottomStyle: 'solid', borderBottomColor: detailTab === tab ? '#2d72d2' : 'transparent', background: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>{tab.charAt(0).toUpperCase() + tab.slice(1)}{tab === 'events' && <span style={{ fontSize: 10, marginLeft: 4, color: 'var(--ws-text-tertiary, #8b949e)' }}>0</span>}</button>))}
    </div>
    <div style={{ padding: '8px 12px' }}><input placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 12, fontFamily: 'inherit', outline: 'none', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', boxSizing: 'border-box' }} /></div>
    {detailTab === 'properties' && (<div style={{ flex: 1, overflowY: 'auto', padding: '0 12px' }}>{filtered.map(([key, val]) => (<div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}><span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</span><span style={{ color: val != null && val !== '' ? 'var(--ws-text-secondary, #57606a)' : 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: val != null && val !== '' ? 'normal' : 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>{val != null && val !== '' ? String(val) : 'No value'}</span></div>))}</div>)}
    {detailTab === 'series' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-quaternary, #c9d1d9)' }}>No series data</div>}
    {detailTab === 'events' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-quaternary, #c9d1d9)' }}>No events</div>}
  </>);
}

// ─────────────────────────────────────────────────────────────────
// GRAPH EDITOR — Main (v8)
// ─────────────────────────────────────────────────────────────────

export default function GraphEditor({ graph, userId, onBack, onSave, onMaterialize, linkBuilderMode, linkBuilderSourceNode }: Props) {
  const [graphName, setGraphName] = useState(graph.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('layers');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [lineageSidebarOpen, setLineageSidebarOpen] = useState(false);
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

  // v7: CreateLinkModal state
  const [showCreateLink, setShowCreateLink] = useState(false);
  const [createLinkSourceNode, setCreateLinkSourceNode] = useState<LinkSourceNode | null>(null);

  // CreateLinkTypeWizard state (for cluster nodes)
  const [showLinkTypeWizard, setShowLinkTypeWizard] = useState(false);
  const [linkTypeWizardSource, setLinkTypeWizardSource] = useState<{ id: string; name: string; color: string; icon?: string } | null>(null);

  // Lineage state — restore from saved graph data if available
  const savedLineage = graph.graph_data?.lineageState;
  const [lineageNodes, setLineageNodes] = useState<LineageNode[]>(savedLineage?.nodes || []);
  const [lineageEdges, setLineageEdges] = useState<LineageEdge[]>(savedLineage?.edges || []);
  const [lineageForNodeId, setLineageForNodeId] = useState<string | null>(savedLineage?.forNodeId || null);
  const [loadingLineage, setLoadingLineage] = useState(false);
  // Lineage expansion widget
  const [lineageCache, setLineageCache] = useState<{ nodes: LineageNode[]; edges: LineageEdge[] } | null>(null);
  const [lineageWidgetNodeId, setLineageWidgetNodeId] = useState<string | null>(savedLineage?.widgetNodeId || null);
  const [parentDepth, setParentDepth] = useState(0);
  const [childDepth, setChildDepth] = useState(0);
  const [maxParentDepth, setMaxParentDepth] = useState(0);
  const [maxChildDepth, setMaxChildDepth] = useState(0);

  // Color groups (visible when lineage mode is active)
  const [colorGroups, setColorGroups] = useState<ColorGroup[]>(graph.graph_data?.colorGroups || []);
  const [activeColorGroupId, setActiveColorGroupId] = useState<string | null>(null);
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);

  // Placement mode: user clicks canvas to drop pending items
  const [pendingPlacement, setPendingPlacement] = useState<GraphNode[] | null>(null);
  const [placementCursor, setPlacementCursor] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const didPanRef = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const initialLayoutApplied = useRef(false);

  const selectedNode = nodes.find(n => n.id === selectedNodeId) || null;

  useEffect(() => { if (selectedNodeId) setSidebarTab('selection'); }, [selectedNodeId]);

  // linkBuilderMode: place source node on canvas, then auto-open CreateLinkModal
  const linkBuilderFired = useRef(false);
  const [linkBuilderComplete, setLinkBuilderComplete] = useState(false);
  const linkBuilderCompleteRef = useRef(false);
  linkBuilderCompleteRef.current = linkBuilderComplete;
  const linkBuilderSourceRef = useRef(linkBuilderSourceNode);
  linkBuilderSourceRef.current = linkBuilderSourceNode;
  useEffect(() => {
    if (linkBuilderMode && linkBuilderSourceNode && !linkBuilderFired.current && !linkBuilderComplete) {
      linkBuilderFired.current = true;
      // Check if the source object is already on the canvas
      const existing = nodes.find(n => n.objectId === linkBuilderSourceNode.objectId);
      if (existing) {
        // Source already placed — just open CreateLinkModal after 1s
        setTimeout(() => {
          if (linkBuilderCompleteRef.current) return;
          setCreateLinkSourceNode({
            objectId: existing.objectId, objectName: existing.label,
            objectTypeId: existing.objectTypeId, objectTypeName: existing.objectTypeName,
            objectTypeColor: existing.color, objectTypeIcon: existing.icon,
          });
          setShowCreateLink(true);
        }, 1000);
      } else {
        // Source not on canvas — enter placement mode
        const srcNode: GraphNode = {
          id: `node-${linkBuilderSourceNode.objectId}-${Date.now()}`,
          objectId: linkBuilderSourceNode.objectId,
          objectTypeId: linkBuilderSourceNode.objectTypeId,
          objectTypeName: linkBuilderSourceNode.objectTypeName,
          color: linkBuilderSourceNode.objectTypeColor,
          icon: linkBuilderSourceNode.objectTypeIcon,
          label: linkBuilderSourceNode.objectName,
          properties: {},
          x: 0, y: 0,
        };
        setPendingPlacement([srcNode]);
      }
    }
  }, [linkBuilderMode, linkBuilderSourceNode, nodes.length]);

  // ── Auto-layout on initial load ──
  useEffect(() => {
    if (initialLayoutApplied.current || nodes.length === 0) return;
    let finalNodes = nodes;
    if (nodes.length >= 2) {
      const hasOriginNodes = nodes.some(n => n.x === 0 && n.y === 0);
      const posSet = new Set(nodes.map(n => `${Math.round(n.x)},${Math.round(n.y)}`));
      const needsLayout = hasOriginNodes || posSet.size < Math.max(2, nodes.length * 0.6);
      if (needsLayout) { const cx = 400, cy = 300; const layoutType = nodes.length > 8 ? 'force' as LayoutType : 'hierarchy' as LayoutType; finalNodes = applyLayout(layoutType, nodes, edges, cx, cy); setNodes(finalNodes); }
    }
    initialLayoutApplied.current = true;
    const nodesToCenter = finalNodes;
    requestAnimationFrame(() => {
      const canvas = canvasRef.current; if (!canvas || nodesToCenter.length === 0) return;
      const rect = canvas.getBoundingClientRect(); const sidebarWidth = sidebarCollapsed ? 20 : 240; const availW = rect.width - sidebarWidth;
      const minX = Math.min(...nodesToCenter.map(n => n.x)); const maxX = Math.max(...nodesToCenter.map(n => n.x));
      const minY = Math.min(...nodesToCenter.map(n => n.y)); const maxY = Math.max(...nodesToCenter.map(n => n.y));
      const graphW = maxX - minX + 250; const graphH = maxY - minY + 250;
      const graphCx = (minX + maxX) / 2; const graphCy = (minY + maxY) / 2;
      const fitZoom = Math.min(1.2, availW / graphW, rect.height / graphH);
      const ofsX = sidebarWidth + availW / 2 - graphCx * fitZoom; const ofsY = rect.height / 2 - graphCy * fitZoom;
      setZoom(Math.max(0.3, fitZoom)); setViewOffset({ x: ofsX, y: ofsY });
    });
  }, [nodes, edges, sidebarCollapsed]);

  // ── Autosave: debounced, silent, non-intrusive ──
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveGraphId = useRef(graph.id);

  const doAutoSave = useCallback(async () => {
    const lineageState = lineageNodes.length > 0 ? { forNodeId: lineageForNodeId, widgetNodeId: lineageWidgetNodeId, nodes: lineageNodes, edges: lineageEdges } : undefined;
    const graphDataPayload = { nodes, edges, viewport: { x: viewOffset.x, y: viewOffset.y, zoom }, colorGroups, lineageState };
    const gid = autoSaveGraphId.current;

    // Only auto-save if graph has a real (non-temp) id
    if (!gid || gid.startsWith('temp-')) {
      // First save: create graph in DB
      try {
        setAutoSaveStatus('saving');
        const res = await fetch('/api/node/graphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, name: graphName, graph_data: graphDataPayload }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.graph?.id) { autoSaveGraphId.current = data.graph.id; }
          onSave({ ...graph, id: data.graph?.id || gid, name: graphName, graph_data: graphDataPayload });
          setAutoSaveStatus('saved');
        } else { setAutoSaveStatus('error'); }
      } catch { setAutoSaveStatus('error'); }
    } else {
      // Update existing graph
      try {
        setAutoSaveStatus('saving');
        const res = await fetch('/api/node/graphs', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, id: gid, updates: { name: graphName, graph_data: graphDataPayload } }),
        });
        if (res.ok) {
          onSave({ ...graph, id: gid, name: graphName, graph_data: graphDataPayload });
          setAutoSaveStatus('saved');
        } else { setAutoSaveStatus('error'); }
      } catch { setAutoSaveStatus('error'); }
    }
    // Reset status after 2s
    setTimeout(() => setAutoSaveStatus(prev => prev === 'saved' || prev === 'error' ? 'idle' : prev), 2000);
  }, [graph, graphName, nodes, edges, viewOffset, zoom, userId, onSave, colorGroups, lineageNodes, lineageEdges, lineageForNodeId, lineageWidgetNodeId]);

  // Trigger autosave 1.5s after any change to nodes, edges, or graphName
  useEffect(() => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    // Skip initial render / empty state
    if (nodes.length === 0 && edges.length === 0) return;
    autoSaveTimer.current = setTimeout(() => { doAutoSave(); }, 1500);
    return () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current); };
  }, [nodes, edges, graphName, colorGroups, lineageNodes]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Placement mode: track mouse, click to place, Escape to cancel ──
  const handlePlacementMouseMove = useCallback((e: React.MouseEvent) => {
    if (!pendingPlacement || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setPlacementCursor({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  }, [pendingPlacement]);

  const handlePlacementClick = useCallback((e: React.MouseEvent) => {
    if (!pendingPlacement || pendingPlacement.length === 0 || !canvasRef.current) return;
    e.stopPropagation();
    const rect = canvasRef.current.getBoundingClientRect();
    // Convert screen coords to graph coords, centering the node visually on the click point
    // NodeElement renders box at y=0..60 from node origin, so visual center is at y+30
    const canvasX = (e.clientX - rect.left - viewOffset.x) / zoom;
    const canvasY = (e.clientY - rect.top - viewOffset.y) / zoom - 30;

    // Position nodes: single → exact click point; multiple → fan out from click
    const placed = pendingPlacement.map((n, i) => ({
      ...n,
      x: canvasX + (pendingPlacement.length > 1 ? (i % 6) * 110 - Math.min(pendingPlacement.length - 1, 5) * 55 : 0),
      y: canvasY + (pendingPlacement.length > 1 ? Math.floor(i / 6) * 110 : 0),
    }));
    // Prevent auto-layout/center from moving the placed node
    initialLayoutApplied.current = true;
    setNodes(prev => [...prev, ...placed]);
    setPendingPlacement(null);
    setPlacementCursor(null);

    // In linkBuilderMode: auto-open CreateLinkModal 1s after placing the source node
    if (linkBuilderMode && placed.length === 1 && linkBuilderSourceRef.current) {
      const placedNode = placed[0];
      setTimeout(() => {
        if (linkBuilderCompleteRef.current) return;
        setCreateLinkSourceNode({
          objectId: placedNode.objectId,
          objectName: placedNode.label,
          objectTypeId: placedNode.objectTypeId,
          objectTypeName: placedNode.objectTypeName,
          objectTypeColor: placedNode.color,
          objectTypeIcon: placedNode.icon,
        });
        setShowCreateLink(true);
      }, 1000);
    }
  }, [pendingPlacement, viewOffset, zoom, linkBuilderMode]);

  useEffect(() => {
    if (!pendingPlacement) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setPendingPlacement(null); setPlacementCursor(null); }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [pendingPlacement]);

  const handleLayout = useCallback((type: LayoutType) => {
    if (nodes.length === 0) return; const cx = 400, cy = 300; const laid = applyLayout(type, nodes, edges, cx, cy); setNodes(laid); toast.success(`Applied ${type.replace(/_/g, ' ')} layout`);
  }, [nodes, edges]);

  const dismissPendingLink = useCallback(async (pendingLinkId: string, ghostNodeId: string) => {
    try { const res = await fetch('/api/model/objects/links', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pendingLinkId, action: 'reject', userId }) });
      if (res.ok) { setNodes(prev => prev.filter(n => n.id !== ghostNodeId)); setEdges(prev => prev.filter(e => e.pendingLinkId !== pendingLinkId)); if (selectedNodeId === ghostNodeId) setSelectedNodeId(null); toast.success('Pending link dismissed'); } else { toast.error('Failed to dismiss'); }
    } catch { toast.error('Failed to dismiss pending link'); }
  }, [userId, selectedNodeId]);

  const fetchLinksAndRelated = useCallback(async (objectIds: string[], currentNodes: GraphNode[]): Promise<{ discoveredNodes: GraphNode[]; discoveredEdges: GraphEdge[] }> => {
    if (objectIds.length === 0) return { discoveredNodes: [], discoveredEdges: [] };
    setIsLoadingLinks(true);
    const nodeByObjectId = new Map<string, GraphNode>(); currentNodes.forEach(n => nodeByObjectId.set(n.objectId, n));
    const discoveredEdges: GraphEdge[] = []; const discoveredNodes: GraphNode[] = []; const edgeSet = new Set<string>();
    const missingLinkedObjects = new Map<string, { objectId: string; objectName: string; typeName: string; typeId: string; typeColor: string; typeIcon: string; properties: Record<string, any> }>();
    try {
      const linkPromises = objectIds.map(objId => fetch(`/api/model/objects/links?objectId=${objId}&userId=${userId}`).then(r => r.ok ? r.json() : { links: [], pendingLinks: [] }).catch(() => ({ links: [], pendingLinks: [] })));
      const results = await Promise.all(linkPromises);
      for (let ri = 0; ri < results.length; ri++) {
        const thisObjectId = objectIds[ri]; const thisNode = nodeByObjectId.get(thisObjectId); if (!thisNode) continue;
        for (const link of (results[ri].links || [])) { const otherNode = nodeByObjectId.get(link.otherObjectId);
          if (otherNode) { const srcId = link.direction === 'outgoing' ? thisNode.id : otherNode.id; const tgtId = link.direction === 'outgoing' ? otherNode.id : thisNode.id; const edgeKey = [srcId, tgtId, link.linkTypeName].sort().join('::'); if (!edgeSet.has(edgeKey)) { edgeSet.add(edgeKey); discoveredEdges.push({ id: `edge-${link.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sourceNodeId: srcId, targetNodeId: tgtId, linkTypeName: link.linkTypeName || '', direction: link.direction, confidence: link.confidence || 1 }); }
          } else if (!missingLinkedObjects.has(link.otherObjectId)) { missingLinkedObjects.set(link.otherObjectId, { objectId: link.otherObjectId, objectName: link.otherObjectName || 'Unknown', typeName: link.otherTypeName || '', typeId: link.otherTypeId || '', typeColor: link.otherTypeColor || '#6b7280', typeIcon: link.otherTypeIcon || 'cube', properties: link.otherProperties || {} }); }
        }
        for (const pl of (results[ri].pendingLinks || [])) { if (pl.status !== 'pending') continue; const ghostId = `ghost-${pl.id}`; if (nodeByObjectId.has(ghostId)) continue;
          const ghostNode: GraphNode = { id: ghostId, objectId: pl.targetObjectId || `pending-${pl.id}`, objectTypeId: pl.targetTypeId || '', objectTypeName: pl.targetTypeName || pl.relationship || 'Unknown', color: '#d97706', label: pl.targetObjectName || 'Unknown', properties: { relationship: pl.relationship, confidence: pl.confidence, sourceContext: pl.sourceContext, aiDetected: true }, x: 0, y: 0, isPending: true, isDiscovered: true };
          discoveredNodes.push(ghostNode); nodeByObjectId.set(ghostId, ghostNode);
          const srcId = pl.direction === 'outgoing' ? thisNode.id : ghostId; const tgtId = pl.direction === 'outgoing' ? ghostId : thisNode.id; const edgeKey = `pending-${pl.id}`;
          if (!edgeSet.has(edgeKey)) { edgeSet.add(edgeKey); discoveredEdges.push({ id: `pedge-${pl.id}`, sourceNodeId: srcId, targetNodeId: tgtId, linkTypeName: pl.relationship || 'pending', direction: pl.direction || 'outgoing', confidence: pl.confidence || 0.5, isPending: true, pendingLinkId: pl.id }); }
        }
      }
      for (const [objId, info] of missingLinkedObjects) { const nodeId = `node-${objId}-${Date.now()}-${Math.random().toString(36).slice(2, 4)}`; const newNode: GraphNode = { id: nodeId, objectId: objId, objectTypeId: info.typeId, objectTypeName: info.typeName, color: info.typeColor, icon: info.typeIcon, label: info.objectName, properties: info.properties, x: 0, y: 0, isDiscovered: true }; discoveredNodes.push(newNode); nodeByObjectId.set(objId, newNode); }
      for (let ri = 0; ri < results.length; ri++) { const thisObjectId = objectIds[ri]; const thisNode = nodeByObjectId.get(thisObjectId); if (!thisNode) continue;
        for (const link of (results[ri].links || [])) { const otherNode = nodeByObjectId.get(link.otherObjectId); if (!otherNode) continue; const srcId = link.direction === 'outgoing' ? thisNode.id : otherNode.id; const tgtId = link.direction === 'outgoing' ? otherNode.id : thisNode.id; const edgeKey = [srcId, tgtId, link.linkTypeName].sort().join('::'); if (!edgeSet.has(edgeKey)) { edgeSet.add(edgeKey); discoveredEdges.push({ id: `edge-${link.id || Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sourceNodeId: srcId, targetNodeId: tgtId, linkTypeName: link.linkTypeName || '', direction: link.direction, confidence: link.confidence || 1 }); } } }
      return { discoveredNodes, discoveredEdges: deduplicateEdges(discoveredEdges) };
    } catch (err) { console.error('[GraphEditor] Failed to fetch links:', err); return { discoveredNodes: [], discoveredEdges: [] }; }
    finally { setIsLoadingLinks(false); }
  }, [userId]);

  const handleAddObjects = useCallback(async (result: AddObjectsResult) => {
    setShowAddModal(false);

    if (result.addAll) {
      // Cluster mode: prepare single cluster node for placement
      const clusterNode: GraphNode = {
        id: `cluster-${result.objectTypeId}-${Date.now()}`,
        objectId: result.objectTypeId,
        objectTypeId: result.objectTypeId,
        objectTypeName: result.objectTypeName,
        color: result.objectTypeColor,
        icon: result.objectTypeIcon || 'cube',
        label: result.objectTypeName,
        properties: {},
        x: 0, y: 0,
        isCluster: true,
        objectCount: result.objectCount,
        clusterObjects: result.objects.map(o => ({ id: o.id, name: o.name, primary_key: o.primary_key, properties: o.properties || {} })),
      };
      setPendingPlacement([clusterNode]);
      return;
    }

    // Individual mode: prepare nodes for placement
    const newNodes: GraphNode[] = result.objects.map((obj, i) => ({ id: `node-${obj.id}-${Date.now()}`, objectId: obj.id, objectTypeId: result.objectTypeId, objectTypeName: result.objectTypeName, color: result.objectTypeColor, icon: result.objectTypeIcon || 'cube', label: obj.name || obj.primary_key, properties: obj.properties || {}, x: 0, y: 0 }));
    setPendingPlacement(newNodes);
  }, []);

  const removeNode = useCallback((id: string) => { setNodes(prev => prev.filter(n => n.id !== id)); setEdges(prev => prev.filter(e => e.sourceNodeId !== id && e.targetNodeId !== id)); if (selectedNodeId === id) setSelectedNodeId(null); setContextMenu(null); }, [selectedNodeId]);

  const doMaterialize = useCallback((ghostNode: GraphNode) => {
    if (!onMaterialize) { toast.info('Materialize not available'); return; }
    const pe = edges.find(e => (e.sourceNodeId === ghostNode.id || e.targetNodeId === ghostNode.id) && e.isPending);
    const sourceNode = pe ? nodes.find(n => n.id === (pe.sourceNodeId === ghostNode.id ? pe.targetNodeId : pe.sourceNodeId)) : null;
    onMaterialize({ pendingLinkId: pe?.pendingLinkId || null, ghostNodeId: ghostNode.id, targetObjectName: ghostNode.label || '', targetObjectTypeId: ghostNode.objectTypeId || '', targetObjectTypeName: ghostNode.objectTypeName || '', targetProperties: ghostNode.properties || {}, sourceObjectId: sourceNode?.objectId, sourceObjectName: sourceNode?.label, linkTypeName: pe?.linkTypeName || '' }); setContextMenu(null);
  }, [onMaterialize, edges, nodes]);

  // ── Lineage sidebar: place item on canvas in lineage mode ──
  const [cameraAnimating, setCameraAnimating] = useState(false);
  const [revealNodeId, setRevealNodeId] = useState<string | null>(null);

  // Per-artifact expansion state — ref for synchronous guard, state for render
  const artifactExpandedRef = useRef<Set<string>>(new Set());
  const [artifactExpanded, setArtifactExpanded] = useState<Map<string, { left: boolean; right: boolean }>>(new Map());
  const [artifactLoading, setArtifactLoading] = useState<Set<string>>(new Set());

  // Keep refs in sync for use in async callbacks
  const lineageNodesRef = useRef(lineageNodes);
  lineageNodesRef.current = lineageNodes;
  const lineageEdgesRef = useRef(lineageEdges);
  lineageEdgesRef.current = lineageEdges;
  const artifactExpandedStateRef = useRef(artifactExpanded);
  artifactExpandedStateRef.current = artifactExpanded;
  const viewOffsetRef = useRef(viewOffset);
  viewOffsetRef.current = viewOffset;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  /**
   * Probe an artifact's real connections and store _hasLeft/_hasRight in metadata.
   * Called once when an artifact is placed on canvas. Chevrons derive from this.
   */
  /** Verify which directions an artifact actually has data for. Sets _hasLeft/_hasRight in metadata.
   *  Only sets a direction if we got a definitive answer — leaves undefined (optimistic) on failure. */
  const probeDirections = useCallback(async (nodeId: string, type: string, srcId: string, knownLeft?: boolean, knownRight?: boolean) => {
    const result: Record<string, boolean> = {};
    if (knownLeft != null) result._hasLeft = knownLeft;
    if (knownRight != null) result._hasRight = knownRight;
    try {
      if (type === 'credential' && knownRight == null) {
        const r = await fetch(`/api/datasets?userId=${encodeURIComponent(userId)}&credentialId=${encodeURIComponent(srcId)}&limit=1`);
        if (r.ok) { const j = await r.json(); result._hasRight = (j.datasets || []).length > 0; }
      } else if (type === 'dataset') {
        if (knownLeft == null) {
          try {
            const r = await fetch(`/api/datasets?userId=${encodeURIComponent(userId)}&datasetId=${encodeURIComponent(srcId)}`);
            if (r.ok) { const j = await r.json(); result._hasLeft = !!(j.dataset?.credential_id); }
          } catch {}
        }
        if (knownRight == null) {
          try {
            const r = await fetch(`/api/data-lineage?scope=by_dataset&datasetId=${encodeURIComponent(srcId)}&userId=${encodeURIComponent(userId)}`);
            if (r.ok) { const j = await r.json(); result._hasRight = (j.objectTypes || []).length > 0; }
          } catch {}
        }
      } else if (type === 'object_type' && knownLeft == null) {
        const r = await fetch(`/api/data-lineage?objectTypeId=${encodeURIComponent(srcId)}&userId=${encodeURIComponent(userId)}`);
        if (r.ok) { const j = await r.json(); result._hasLeft = ((j.nodes || []) as any[]).some((nd: any) => nd.type === 'dataset'); }
      }
    } catch {}
    // Only update fields we actually resolved — leave others untouched
    if (Object.keys(result).length > 0) {
      setLineageNodes(prev => prev.map(n => n.id === nodeId ? { ...n, metadata: { ...n.metadata, ...result } } : n));
    }
  }, [userId]);

  /** Global relation index — pre-loaded when lineage sidebar opens, before any node is placed. */
  const relationCacheRef = useRef<{
    credToDs: Map<string, Set<string>>;
    dsToCred: Map<string, string>;
    dsToOt: Map<string, Set<string>>;
    otToDs: Map<string, Set<string>>;
  } | null>(null);

  // Build relation cache from API response
  const buildRelationCache = useCallback((j: any) => {
    const cache = {
      credToDs: new Map<string, Set<string>>(),
      dsToCred: new Map<string, string>(),
      dsToOt: new Map<string, Set<string>>(),
      otToDs: new Map<string, Set<string>>(),
    };
    for (const r of (j.datasetCredentials || [])) {
      cache.dsToCred.set(r.datasetId, r.credentialId);
      if (!cache.credToDs.has(r.credentialId)) cache.credToDs.set(r.credentialId, new Set());
      cache.credToDs.get(r.credentialId)!.add(r.datasetId);
    }
    for (const r of (j.datasetObjectTypes || [])) {
      if (!cache.dsToOt.has(r.datasetId)) cache.dsToOt.set(r.datasetId, new Set());
      cache.dsToOt.get(r.datasetId)!.add(r.objectTypeId);
      if (!cache.otToDs.has(r.objectTypeId)) cache.otToDs.set(r.objectTypeId, new Set());
      cache.otToDs.get(r.objectTypeId)!.add(r.datasetId);
    }
    relationCacheRef.current = cache;
    return cache;
  }, []);

  const fetchRelationCache = useCallback(async () => {
    if (relationCacheRef.current) return relationCacheRef.current;
    const r = await fetch(`/api/data-lineage?scope=relation_index&userId=${encodeURIComponent(userId)}`);
    const j = r.ok ? await r.json() : { datasetCredentials: [], datasetObjectTypes: [] };
    return buildRelationCache(j);
  }, [userId, buildRelationCache]);

  // Pre-load on mount + when sidebar opens
  useEffect(() => {
    if (relationCacheRef.current) return;
    fetchRelationCache();
  }, [lineageSidebarOpen, fetchRelationCache]);

  /** Link a node to all related nodes on canvas. Sync if cache ready, async fallback if not. */
  const autoLinkNode = useCallback((nodeId: string, nodeType: string, srcId: string) => {
    const doLink = (cache: NonNullable<typeof relationCacheRef.current>) => {
      const others = lineageNodesRef.current.filter(n => n.id !== nodeId);
      if (others.length === 0) return;
      const newEdges: LineageEdge[] = [];
      const otherBySrc = new Map(others.map(o => [o.metadata?._sourceItemId || o.id.replace('la-', ''), o]));

      if (nodeType === 'credential') {
        for (const dsId of cache.credToDs.get(srcId) || []) {
          const o = otherBySrc.get(dsId);
          if (o?.type === 'dataset') newEdges.push({ id: `e-${[nodeId, o.id].sort().join('-')}`, sourceId: nodeId, targetId: o.id, type: 'sources' });
        }
      } else if (nodeType === 'dataset') {
        const credId = cache.dsToCred.get(srcId);
        if (credId) {
          const o = otherBySrc.get(credId);
          if (o?.type === 'credential') newEdges.push({ id: `e-${[nodeId, o.id].sort().join('-')}`, sourceId: o.id, targetId: nodeId, type: 'sources' });
        }
        for (const otId of cache.dsToOt.get(srcId) || []) {
          const o = otherBySrc.get(otId);
          if (o?.type === 'object_type') newEdges.push({ id: `e-${[nodeId, o.id].sort().join('-')}`, sourceId: nodeId, targetId: o.id, type: 'backs' });
        }
      } else if (nodeType === 'object_type') {
        for (const dsId of cache.otToDs.get(srcId) || []) {
          const o = otherBySrc.get(dsId);
          if (o?.type === 'dataset') newEdges.push({ id: `e-${[nodeId, o.id].sort().join('-')}`, sourceId: o.id, targetId: nodeId, type: 'backs' });
        }
      }

      if (newEdges.length > 0) {
        setLineageEdges(prev => {
          const ids = new Set(prev.map(e => e.id));
          const fresh = newEdges.filter(e => !ids.has(e.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      }
    };

    // Sync path: cache ready → instant
    if (relationCacheRef.current) {
      doLink(relationCacheRef.current);
    } else {
      // Fallback: fetch cache then link
      fetchRelationCache().then(cache => { if (cache) doLink(cache); });
    }
  }, [fetchRelationCache]);

  /**
   * Toggle-expand a sidebar artifact: > expands (fetch + connect), < collapses
   * (remove edges from this artifact in that direction; prune orphaned nodes).
   * Ecosystem rule: never duplicate — reuse existing canvas nodes.
   */
  const expandArtifact = useCallback(async (artifactId: string, direction: 'left' | 'right') => {
    // Guard prevents concurrent in-flight calls for the same artifact+direction
    const guardKey = `${artifactId}:${direction}`;
    if (artifactExpandedRef.current.has(guardKey)) return;
    artifactExpandedRef.current.add(guardKey);

    const artifact = lineageNodesRef.current.find(n => n.id === artifactId);
    if (!artifact) { artifactExpandedRef.current.delete(guardKey); return; }

    // ── COLLAPSE: recursive — remove this artifact's children in this direction,
    //    and everything downstream of them (their children, their children's children, etc.)
    const artState = artifactExpandedStateRef.current.get(artifactId);
    if (artState?.[direction]) {
      const currentEdges = lineageEdgesRef.current || [];
      const currentNodes = lineageNodesRef.current;

      // Walk the tree from artifactId in the given direction, collecting all downstream node IDs
      const toRemove = new Set<string>();
      const queue = [artifactId];
      while (queue.length > 0) {
        const parentId = queue.shift()!;
        for (const e of currentEdges) {
          const isOutgoing = direction === 'right' ? e.sourceId === parentId : e.targetId === parentId;
          if (!isOutgoing) continue;
          const childId = e.sourceId === parentId ? e.targetId : e.sourceId;
          if (childId !== artifactId && childId.startsWith('la-') && !toRemove.has(childId)) {
            toRemove.add(childId);
            queue.push(childId); // recurse into this child's children
          }
        }
      }

      // Keep nodes that still have edges from OTHER artifacts (not in the removal tree)
      const survivorIds = new Set<string>();
      for (const e of currentEdges) {
        const srcInTree = toRemove.has(e.sourceId) || e.sourceId === artifactId;
        const tgtInTree = toRemove.has(e.targetId) || e.targetId === artifactId;
        // Edge connects something outside the tree to a node we want to remove → survivor
        if (!srcInTree && toRemove.has(e.targetId)) survivorIds.add(e.targetId);
        if (!tgtInTree && toRemove.has(e.sourceId)) survivorIds.add(e.sourceId);
      }
      for (const sid of survivorIds) toRemove.delete(sid);

      // Remove edges that connect artifactId to its direct children in this direction
      const edgesToRemove = new Set<string>();
      for (const e of currentEdges) {
        const isDirectEdge = direction === 'right' ? e.sourceId === artifactId : e.targetId === artifactId;
        if (isDirectEdge) edgesToRemove.add(e.id);
        // Also remove edges between removed nodes
        if (toRemove.has(e.sourceId) || toRemove.has(e.targetId)) edgesToRemove.add(e.id);
      }

      // Animate orphaned nodes back to parent, then remove
      const collapseX = artifact.x || 0, collapseY = artifact.y || 0;
      if (toRemove.size > 0) {
        // Capture start positions
        const startPos = new Map<string, { x: number; y: number }>();
        for (const n of lineageNodesRef.current) {
          if (toRemove.has(n.id)) startPos.set(n.id, { x: n.x || 0, y: n.y || 0 });
        }
        const DURATION = 300;
        const startTime = performance.now();
        const ease = (t: number) => t * (2 - t); // easeOutQuad
        const step = (now: number) => {
          const t = Math.min((now - startTime) / DURATION, 1);
          const e = ease(t);
          setLineageNodes(prev => prev.map(n => {
            const sp = startPos.get(n.id);
            if (!sp) return n;
            return { ...n, x: sp.x + (collapseX - sp.x) * e, y: sp.y + (collapseY - sp.y) * e };
          }));
          if (t < 1) { requestAnimationFrame(step); }
          else {
            // Animation done — remove nodes + edges
            setLineageEdges(prev => prev.filter(e2 => !edgesToRemove.has(e2.id)));
            setLineageNodes(p => p.filter(n => !toRemove.has(n.id)));
            setArtifactExpanded(p => {
              const m = new Map(p);
              for (const rid of toRemove) m.delete(rid);
              return m;
            });
          }
        };
        requestAnimationFrame(step);
      } else {
        // No nodes to animate, just remove edges
        setLineageEdges(prev => prev.filter(e2 => !edgesToRemove.has(e2.id)));
      }

      setArtifactExpanded(prev => {
        const n = new Map(prev);
        const cur = n.get(artifactId) || { left: false, right: false };
        n.set(artifactId, { ...cur, [direction]: false });
        return n;
      });
      artifactExpandedRef.current.delete(guardKey);
      return;
    }

    // ── EXPAND: fetch related items and connect ──
    setArtifactLoading(prev => new Set(prev).add(`${artifactId}-${direction}`));

    try {
      let candidates: { id: string; type: LineageNode['type']; name: string; metadata: Record<string, any> }[] = [];
      let edgeType: LineageEdge['type'] = 'sources';
      let edgeDirection: 'outgoing' | 'incoming' = direction === 'right' ? 'outgoing' : 'incoming';
      const srcItemId = artifact.metadata?._sourceItemId || artifact.id.replace('la-', '');

      if (artifact.type === 'credential' && direction === 'right') {
        const res = await fetch(`/api/datasets?userId=${encodeURIComponent(userId)}&limit=500`);
        if (res.ok) {
          const json = await res.json();
          candidates = (json.datasets || [])
            .filter((ds: any) => ds.credential_id === srcItemId)
            .map((ds: any) => ({
              id: ds.id, type: 'dataset' as const, name: ds.display_name || ds.name,
              metadata: { service: ds.service, rowCount: ds.row_count, columnCount: ds.column_count, _sourceItemId: ds.id },
            }));
          edgeType = 'sources';
        }
      } else if (artifact.type === 'dataset' && direction === 'left') {
        const res = await fetch(`/api/datasets?userId=${encodeURIComponent(userId)}&limit=500`);
        if (res.ok) {
          const json = await res.json();
          const ds = (json.datasets || []).find((d: any) => d.id === srcItemId);
          if (ds?.credential_id) {
            const credRes = await fetch('/api/credentials', { headers: { 'X-User-Id': userId } });
            if (credRes.ok) {
              const credJson = await credRes.json();
              const cred = (credJson.data || []).find((c: any) => c.id === ds.credential_id);
              if (cred) {
                candidates = [{ id: cred.id, type: 'credential', name: cred.service_type, metadata: { service_type: cred.service_type, _sourceItemId: cred.id } }];
                edgeType = 'sources';
              }
            }
          }
        }
      } else if (artifact.type === 'dataset' && direction === 'right') {
        const res = await fetch(`/api/data-lineage?scope=by_dataset&datasetId=${encodeURIComponent(srcItemId)}&userId=${encodeURIComponent(userId)}`);
        if (res.ok) {
          const json = await res.json();
          candidates = (json.objectTypes || []).map((ot: any) => ({
            id: ot.id, type: 'object_type' as const, name: ot.name,
            metadata: { objectTypeId: ot.id, color: ot.color, icon: ot.icon, _sourceItemId: ot.id },
          }));
          edgeType = 'backs';
        }
      } else if (artifact.type === 'object_type' && direction === 'left') {
        // Object type → datasets that back it
        const res = await fetch(`/api/data-lineage?objectTypeId=${encodeURIComponent(srcItemId)}&userId=${encodeURIComponent(userId)}`);
        if (res.ok) {
          const json = await res.json();
          candidates = ((json.nodes || []) as any[])
            .filter((n: any) => n.type === 'dataset')
            .map((n: any) => ({
              id: n.id.replace('ds-', ''), type: 'dataset' as const, name: n.name,
              metadata: { service: n.metadata?.service, rowCount: n.metadata?.rowCount, columnCount: n.metadata?.columnCount, _sourceItemId: n.id.replace('ds-', '') },
            }));
          edgeType = 'backs';
          edgeDirection = 'incoming';
        }
      }

      if (candidates.length === 0) {
        // Update metadata to hide this chevron
        const key = direction === 'right' ? '_hasRight' : '_hasLeft';
        setLineageNodes(prev => prev.map(n => n.id === artifactId ? { ...n, metadata: { ...n.metadata, [key]: false } } : n));
        return;
      }

      // ── Ecosystem: find-or-create nodes, always create edges ──
      const currentNodes = lineageNodesRef.current;
      const existingById = new Map(currentNodes.map(n => [n.id, n]));
      const GAP_X = 260, GAP_Y = 70;
      const parentX = artifact.x || 0, parentY = artifact.y || 0;
      const targetX = parentX + (direction === 'right' ? GAP_X : -GAP_X);

      // Spawn point: center of the user's current viewport
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const vo = viewOffsetRef.current, z = zoomRef.current;
      const spawnX = rect ? (rect.width / 2 - vo.x) / z : parentX;
      const spawnY = rect ? (rect.height / 2 - vo.y) / z : parentY;

      const newNodes: LineageNode[] = [];
      const newEdges: LineageEdge[] = [];
      const targetPositions: { id: string; x: number; y: number }[] = [];
      let slotIndex = 0;

      for (const c of candidates) {
        const nodeId = `la-${c.id}`;
        if (!existingById.has(nodeId)) {
          const targetY = parentY + slotIndex * GAP_Y - (candidates.length - 1) * GAP_Y / 2;
          // Born at viewport center — CSS transition will animate to target
          newNodes.push({ id: nodeId, type: c.type, name: c.name, metadata: c.metadata, depth: 0, x: spawnX, y: spawnY });
          targetPositions.push({ id: nodeId, x: targetX, y: targetY });
          slotIndex++;
        }
        const sourceId = edgeDirection === 'outgoing' ? artifactId : nodeId;
        const targetId = edgeDirection === 'outgoing' ? nodeId : artifactId;
        const edgeId = `e-${[artifactId, nodeId].sort().join('-')}`;
        newEdges.push({ id: edgeId, sourceId, targetId, type: edgeType });
      }

      setLineageNodes(prev => {
        const ids = new Set(prev.map(n => n.id));
        const fresh = newNodes.filter(n => { if (ids.has(n.id)) return false; ids.add(n.id); return true; });
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });

      setLineageEdges(prev => {
        const ids = new Set(prev.map(e => e.id));
        const fresh = newEdges.filter(e => { if (ids.has(e.id)) return false; ids.add(e.id); return true; });
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });

      // Animate nodes from spawn to target — edges follow because both use state
      if (targetPositions.length > 0) {
        const DURATION = 350;
        const start = performance.now();
        const tpMap = new Map(targetPositions.map(t => [t.id, t]));
        const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        const step = (now: number) => {
          const t = Math.min((now - start) / DURATION, 1);
          const e = ease(t);
          setLineageNodes(prev => prev.map(n => {
            const tp = tpMap.get(n.id);
            if (!tp) return n;
            return { ...n, x: spawnX + (tp.x - spawnX) * e, y: spawnY + (tp.y - spawnY) * e };
          }));
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }

      setArtifactExpanded(prev => {
        const n = new Map(prev);
        const cur = n.get(artifactId) || { left: false, right: false };
        n.set(artifactId, { ...cur, [direction]: true });
        return n;
      });

      // Probe child nodes + auto-link them to any related nodes already on canvas
      for (const nn of newNodes) {
        const nnSrcId = nn.metadata?._sourceItemId || nn.id.replace('la-', '');
        const knownLeft = direction === 'right' ? true : undefined;
        const knownRight = direction === 'left' ? true : undefined;
        probeDirections(nn.id, nn.type, nnSrcId, knownLeft, knownRight);
        autoLinkNode(nn.id, nn.type, nnSrcId);
      }

    } catch (err) {
      console.error('[GraphEditor] expandArtifact error:', err);
    } finally {
      setArtifactLoading(prev => { const n = new Set(prev); n.delete(`${artifactId}-${direction}`); return n; });
      artifactExpandedRef.current.delete(guardKey);
    }
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps — uses refs for lineageNodes + artifactExpandedStateRef

  // Artifact types render as LineageArtifactElement, not the two-band card
  const ARTIFACT_TYPES = new Set<string>(['data_source', 'dataset', 'file', 'object_type']);

  const handleLineageSelect = useCallback((item: LineageItemSelection) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const isArtifact = ARTIFACT_TYPES.has(item.type);
    const targetZoom = 2.2;

    // ── Ecosystem: if the item already exists as a LineageNode, select + pan to it ──
    const existingLineage = lineageNodes.find(n => n.id === `la-${item.id}`);
    if (existingLineage) {
      const wx = existingLineage.x ?? 0;
      const wy = existingLineage.y ?? 0;
      setSelectedLineageId(existingLineage.id);
      const sidebarW = sidebarCollapsed ? 20 : 300;
      const availW = rect.width - sidebarW;
      setZoom(targetZoom);
      setViewOffset({ x: sidebarW + availW / 2 - wx * targetZoom, y: rect.height / 2 - wy * targetZoom });
      return;
    }
    // If it exists as a legacy GraphNode, remove it so we can re-create as a proper artifact
    const existingGraph = nodes.find(n => n.objectId === item.id && n.isLineageMode);
    if (existingGraph) {
      setNodes(prev => prev.filter(n => n.id !== existingGraph.id));
    }

    // ── Find next free position (check both arrays) ──
    const allPositions = [
      ...nodes.map(n => ({ x: n.x, y: n.y })),
      ...lineageNodes.filter(n => n.x != null).map(n => ({ x: n.x!, y: n.y! })),
    ];
    const GAP = 260;
    let wx = 400, wy = 300;
    if (allPositions.length > 0) {
      const maxX = Math.max(...allPositions.map(p => p.x));
      const atMaxX = allPositions.filter(p => p.x === maxX);
      wx = maxX + GAP;
      wy = atMaxX.reduce((s, p) => s + p.y, 0) / atMaxX.length;
    }

    const nodeId = isArtifact ? `la-${item.id}` : `lineage-${item.type}-${item.id}-${Date.now()}`;

    if (isArtifact) {
      const artifactType = item.type === 'data_source' ? 'credential'
        : item.type === 'dataset' ? 'dataset'
        : item.type === 'object_type' ? 'object_type'
        : (item.meta?.file_type as string) || 'file';
      const newArtifact: LineageNode = {
        id: nodeId,
        type: artifactType as LineageNode['type'],
        name: item.name,
        metadata: { ...item.meta, icon: item.icon, color: item.color, _sourceItemId: item.id },
        depth: 0,
        x: wx,
        y: wy,
      };
      setLineageNodes(prev => [...prev, newArtifact]);
      setSelectedLineageId(nodeId);
      // Probe directions + auto-link to any related nodes already on canvas
      const knownLeft = artifactType === 'dataset' && item.meta?.credential_id ? true : undefined;
      const knownRight = artifactType === 'credential' && item.meta?.dataset_count != null ? (item.meta.dataset_count > 0) : undefined;
      probeDirections(nodeId, artifactType, item.id, knownLeft, knownRight);
      autoLinkNode(nodeId, artifactType, item.id);
    } else {
      const newNode: GraphNode = {
        id: nodeId,
        objectId: item.id,
        objectTypeId: item.type === 'object_type' ? item.id : '',
        objectTypeName: item.name,
        color: item.color,
        icon: item.icon,
        label: item.name,
        properties: item.meta || {},
        x: wx,
        y: wy,
        isLineageMode: true,
      };
      setNodes(prev => [...prev, newNode]);
      setSelectedNodeId(nodeId);
    }

    // Animate camera toward the new node
    const sidebarW = sidebarCollapsed ? 20 : 300;
    const availW = rect.width - sidebarW;
    const ofsX = sidebarW + availW / 2 - wx * targetZoom;
    const ofsY = rect.height / 2 - wy * targetZoom;

    setCameraAnimating(true);
    setZoom(targetZoom);
    setViewOffset({ x: ofsX, y: ofsY });

    const revealId = nodeId;
    setTimeout(() => {
      setCameraAnimating(false);
      setRevealNodeId(revealId);
      setTimeout(() => setRevealNodeId(null), 650);
    }, 420);
  }, [sidebarCollapsed, nodes, lineageNodes]);

  const handleCreateLinkFromNode = useCallback((nodeId: string) => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node || node.isPending) return;
    if (node.isCluster) {
      setLinkTypeWizardSource({ id: node.objectTypeId, name: node.objectTypeName, color: node.color, icon: node.icon });
      setShowLinkTypeWizard(true); setContextMenu(null);
      return;
    }
    setCreateLinkSourceNode({ objectId: node.objectId, objectName: node.label, objectTypeId: node.objectTypeId, objectTypeName: node.objectTypeName, objectTypeColor: node.color, objectTypeIcon: node.icon });
    setShowCreateLink(true); setContextMenu(null);
  }, [nodes]);

  // ── Lineage: "View in Data Lineage" — create or focus an artifact for this node ──
  const handleToggleLineage = useCallback((nodeId: string) => {
    setContextMenu(null);
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;

    const artifactId = `la-${node.objectTypeId || node.objectId}`;

    // If the artifact already exists, just select + pan to it
    const existing = lineageNodes.find(n => n.id === artifactId);
    if (existing) {
      setSelectedLineageId(artifactId);
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const targetZoom = 2.2;
        const sidebarW = sidebarCollapsed ? 20 : 300;
        const availW = rect.width - sidebarW;
        setZoom(targetZoom);
        setViewOffset({
          x: sidebarW + availW / 2 - (existing.x || 0) * targetZoom,
          y: rect.height / 2 - (existing.y || 0) * targetZoom,
        });
      }
      return;
    }

    // Create a new artifact at a position near the graph node
    const newArtifact: LineageNode = {
      id: artifactId,
      type: 'object_type',
      name: node.objectTypeName || node.label || '?',
      metadata: {
        objectTypeId: node.objectTypeId,
        color: node.color,
        icon: node.icon,
        _sourceItemId: node.objectTypeId || node.objectId,
      },
      depth: 0,
      x: node.x + 240,
      y: node.y,
    };
    setLineageNodes(prev => [...prev, newArtifact]);
    setSelectedLineageId(artifactId);
    probeDirections(artifactId, 'object_type', node.objectTypeId || node.objectId);
    autoLinkNode(artifactId, 'object_type', node.objectTypeId || node.objectId);
  }, [nodes, lineageNodes, sidebarCollapsed, probeDirections, autoLinkNode]);

  const handleLinkCreated = useCallback((result: CreateLinkResult) => {
    setShowCreateLink(false); setCreateLinkSourceNode(null);
    setLinkBuilderComplete(true);
    const srcNode = nodes.find(n => n.objectId === result.sourceObjectId);
    if (!srcNode) return;
    const existingTarget = nodes.find(n => n.objectId === result.targetObjectId);
    let targetNodeId: string;
    if (existingTarget) { targetNodeId = existingTarget.id; }
    else {
      targetNodeId = `node-${result.targetObjectId}-${Date.now()}`;
      const newNode: GraphNode = { id: targetNodeId, objectId: result.targetObjectId, objectTypeId: result.targetObjectTypeId, objectTypeName: result.targetObjectTypeName, color: result.targetObjectTypeColor, icon: result.targetObjectTypeIcon || 'cube', label: result.targetObjectName, properties: result.targetProperties, x: srcNode.x + 200 + Math.random() * 60 - 30, y: srcNode.y + Math.random() * 120 - 60, isDiscovered: false };
      setNodes(prev => [...prev, newNode]);
    }
    const newEdge: GraphEdge = { id: `edge-link-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sourceNodeId: srcNode.id, targetNodeId, linkTypeName: result.relationship, direction: 'outgoing', confidence: 1.0 };
    setEdges(prev => [...prev, newEdge]);
  }, [nodes]);

  // ── Color group: paint a node ──
  const handlePaintNode = useCallback((nodeId: string) => {
    if (!activeColorGroupId) return;
    setColorGroups(prev => prev.map(g => {
      if (g.id === activeColorGroupId) {
        // Toggle: if already in this group, remove it
        if (g.nodeIds.includes(nodeId)) {
          return { ...g, nodeIds: g.nodeIds.filter(id => id !== nodeId) };
        }
        return { ...g, nodeIds: [...g.nodeIds, nodeId] };
      }
      // Remove from other groups
      if (g.nodeIds.includes(nodeId)) {
        return { ...g, nodeIds: g.nodeIds.filter(id => id !== nodeId) };
      }
      return g;
    }));
  }, [activeColorGroupId]);

  // Paint lineage artifact
  const handlePaintLineageNode = useCallback((nodeId: string) => {
    if (!activeColorGroupId) return;
    setColorGroups(prev => prev.map(g => {
      if (g.id === activeColorGroupId) {
        const key = `lineage-${nodeId}`;
        if (g.nodeIds.includes(key)) {
          return { ...g, nodeIds: g.nodeIds.filter(id => id !== key) };
        }
        return { ...g, nodeIds: [...g.nodeIds, key] };
      }
      if (g.nodeIds.includes(`lineage-${nodeId}`)) {
        return { ...g, nodeIds: g.nodeIds.filter(id => id !== `lineage-${nodeId}`) };
      }
      return g;
    }));
  }, [activeColorGroupId]);

  // Get color override for a node from color groups
  const getColorOverride = useCallback((nodeId: string): string | null => {
    for (const g of colorGroups) {
      if (g.nodeIds.includes(nodeId)) return g.color;
    }
    return null;
  }, [colorGroups]);

  // Get color override for a lineage artifact
  const getLineageColorOverride = useCallback((nodeId: string): string | null => {
    const key = `lineage-${nodeId}`;
    for (const g of colorGroups) {
      if (g.nodeIds.includes(key)) return g.color;
    }
    return null;
  }, [colorGroups]);

  // Check if lineage mode is active on any node
  const isAnyLineageActive = nodes.some(n => n.isLineageMode);

  // Get the set of node IDs belonging to the highlighted group (for dimming)
  const highlightedGroup = highlightedGroupId ? colorGroups.find(g => g.id === highlightedGroupId) : null;
  const highlightedNodeIds = highlightedGroup ? new Set(highlightedGroup.nodeIds) : null;

  // Check if a graph node is dimmed by group highlight
  const isNodeDimmedByGroup = useCallback((nodeId: string): boolean => {
    if (!highlightedNodeIds) return false;
    return !highlightedNodeIds.has(nodeId);
  }, [highlightedNodeIds]);

  // Check if a lineage artifact is dimmed by group highlight
  const isArtifactDimmedByGroup = useCallback((nodeId: string): boolean => {
    if (!highlightedNodeIds) return false;
    return !highlightedNodeIds.has(`lineage-${nodeId}`);
  }, [highlightedNodeIds]);

  const handleNodeDragStart = useCallback((e: React.MouseEvent, nodeId: string) => { const node = nodes.find(n => n.id === nodeId); if (!node) return; dragRef.current = { nodeId, startX: e.clientX, startY: e.clientY, nodeStartX: node.x, nodeStartY: node.y }; setSelectedNodeId(nodeId); }, [nodes]);

  // Lineage artifact drag
  const lineageDragRef = useRef<DragState | null>(null);
  const [draggingLineageId, setDraggingLineageId] = useState<string | null>(null);
  const [selectedLineageId, setSelectedLineageId] = useState<string | null>(null);
  // Artifact context menu
  const [artifactContextMenu, setArtifactContextMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null);

  // ── Lineage: expand parents or children for a node ──
  const handleExpandParents = useCallback((nodeId: string) => {
    if (!lineageCache || lineageWidgetNodeId !== nodeId) return;
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;

    // If parents already expanded, collapse them
    if (lineageNodes.some(n => n.depth > 0)) {
      setLineageNodes(prev => prev.filter(n => n.depth === 0));
      setLineageEdges(prev => {
        const remainingIds = new Set(lineageNodes.filter(n => n.depth === 0).map(n => n.id));
        remainingIds.add(nodeId);
        return prev.filter(e => remainingIds.has(e.sourceId) && remainingIds.has(e.targetId));
      });
      return;
    }

    // Expand all parents
    const parents = lineageCache.nodes.filter(n => n.depth > 0);
    const GAP_X = 220, GAP_Y = 60;
    const layers = new Map<number, LineageNode[]>();
    for (const n of parents) {
      if (!layers.has(n.depth)) layers.set(n.depth, []);
      layers.get(n.depth)!.push(n);
    }
    const positioned: LineageNode[] = [];
    for (const [depth, layerNodes] of layers) {
      const totalH = (layerNodes.length - 1) * GAP_Y;
      const startY = (node.y + 26) - totalH / 2;
      const x = node.x - depth * GAP_X;
      for (let i = 0; i < layerNodes.length; i++) {
        positioned.push({ ...layerNodes[i], x, y: startY + i * GAP_Y });
      }
    }

    const allIds = new Set([...positioned.map(n => n.id), ...lineageNodes.map(n => n.id), nodeId]);
    const validEdges = lineageCache.edges.filter(e => allIds.has(e.sourceId) && allIds.has(e.targetId));

    setLineageNodes(prev => [...prev.filter(n => n.depth === 0), ...positioned]);
    setLineageEdges(validEdges);
    setLineageForNodeId(nodeId);
  }, [lineageCache, lineageWidgetNodeId, lineageNodes, nodes]);

  const handleExpandChildren = useCallback((nodeId: string) => {
    if (!lineageCache || lineageWidgetNodeId !== nodeId) return;
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;

    // If children already expanded, collapse them
    if (lineageNodes.some(n => n.depth === 0)) {
      setLineageNodes(prev => prev.filter(n => n.depth > 0));
      setLineageEdges(prev => {
        const remainingIds = new Set(lineageNodes.filter(n => n.depth > 0).map(n => n.id));
        remainingIds.add(nodeId);
        return prev.filter(e => remainingIds.has(e.sourceId) && remainingIds.has(e.targetId));
      });
      return;
    }

    // Expand all children (depth 0 = link types + connected OTs)
    const children = lineageCache.nodes.filter(n => n.depth === 0);
    const GAP_X = 220, GAP_Y = 60;
    const totalH = (children.length - 1) * GAP_Y;
    const startY = (node.y + 26) - totalH / 2;
    const x = node.x + GAP_X + 40;
    const positioned = children.map((n, i) => ({ ...n, x, y: startY + i * GAP_Y }));

    const allIds = new Set([...positioned.map(n => n.id), ...lineageNodes.map(n => n.id), nodeId]);
    const validEdges = lineageCache.edges.filter(e => allIds.has(e.sourceId) && allIds.has(e.targetId));

    setLineageNodes(prev => [...prev.filter(n => n.depth > 0), ...positioned]);
    setLineageEdges(validEdges);
    setLineageForNodeId(nodeId);
  }, [lineageCache, lineageWidgetNodeId, lineageNodes, nodes]);

  // ── Lineage: expand/collapse a specific depth layer from an artifact ──
  const handleArtifactExpandLeft = useCallback((artifactId: string) => {
    if (!lineageCache) return;
    const artifact = lineageNodes.find(n => n.id === artifactId);
    if (!artifact) return;
    const deeperDepth = artifact.depth + 1;
    const deeperInCache = lineageCache.nodes.filter(n => n.depth === deeperDepth);
    if (deeperInCache.length === 0) return;

    // If deeper layer is already visible, collapse it (and everything deeper)
    if (lineageNodes.some(n => n.depth === deeperDepth)) {
      const maxKeep = artifact.depth;
      setLineageNodes(prev => prev.filter(n => n.depth <= maxKeep || n.depth === 0));
      setLineageEdges(prev => {
        const visibleIds = new Set([...lineageNodes.filter(n => n.depth <= maxKeep || n.depth === 0).map(n => n.id), lineageForNodeId || '']);
        return lineageCache.edges.filter(e => visibleIds.has(e.sourceId) && visibleIds.has(e.targetId));
      });
      return;
    }

    // Expand: position deeper layer to the left of this artifact
    const GAP_X = 220, GAP_Y = 60;
    const totalH = (deeperInCache.length - 1) * GAP_Y;
    const startY = (artifact.y || 0) - totalH / 2;
    const xPos = (artifact.x || 0) - GAP_X;
    const positioned = deeperInCache.map((n, i) => ({ ...n, x: xPos, y: startY + i * GAP_Y }));

    const allIds = new Set([...lineageNodes.map(n => n.id), ...positioned.map(n => n.id), lineageForNodeId || '']);
    const validEdges = lineageCache.edges.filter(e => allIds.has(e.sourceId) && allIds.has(e.targetId));

    setLineageNodes(prev => [...prev, ...positioned]);
    setLineageEdges(validEdges);
  }, [lineageCache, lineageNodes, lineageForNodeId]);

  const handleArtifactExpandRight = useCallback((artifactId: string) => {
    if (!lineageCache) return;
    const artifact = lineageNodes.find(n => n.id === artifactId);
    if (!artifact || artifact.depth <= 0) return;
    const shallowerDepth = artifact.depth - 1;

    // For depth-1 artifacts, "right" would connect to the graph node (depth 0 in terms of lineage = the object type)
    // If shallowerDepth === 0, there's nothing to expand (the graph node is always visible)
    if (shallowerDepth === 0) return;

    const shallowerInCache = lineageCache.nodes.filter(n => n.depth === shallowerDepth);
    if (shallowerInCache.length === 0) return;

    // If shallower layer is already visible, collapse it (and everything shallower except depth 0 children)
    if (lineageNodes.some(n => n.depth === shallowerDepth)) {
      const minKeep = artifact.depth;
      setLineageNodes(prev => prev.filter(n => n.depth >= minKeep || n.depth === 0));
      setLineageEdges(prev => {
        const visibleIds = new Set([...lineageNodes.filter(n => n.depth >= minKeep || n.depth === 0).map(n => n.id), lineageForNodeId || '']);
        return lineageCache.edges.filter(e => visibleIds.has(e.sourceId) && visibleIds.has(e.targetId));
      });
      return;
    }

    // Expand: position shallower layer to the right
    const GAP_X = 220, GAP_Y = 60;
    const totalH = (shallowerInCache.length - 1) * GAP_Y;
    const startY = (artifact.y || 0) - totalH / 2;
    const xPos = (artifact.x || 0) + GAP_X;
    const positioned = shallowerInCache.map((n, i) => ({ ...n, x: xPos, y: startY + i * GAP_Y }));

    const allIds = new Set([...lineageNodes.map(n => n.id), ...positioned.map(n => n.id), lineageForNodeId || '']);
    const validEdges = lineageCache.edges.filter(e => allIds.has(e.sourceId) && allIds.has(e.targetId));

    setLineageNodes(prev => [...prev, ...positioned]);
    setLineageEdges(validEdges);
  }, [lineageCache, lineageNodes, lineageForNodeId]);

  const handleLineageDragStart = useCallback((e: React.MouseEvent, id: string) => {
    const node = lineageNodes.find(n => n.id === id);
    if (!node) return;
    lineageDragRef.current = { nodeId: id, startX: e.clientX, startY: e.clientY, nodeStartX: node.x || 0, nodeStartY: node.y || 0 };
    setDraggingLineageId(id);
    setSelectedLineageId(id);
  }, [lineageNodes]);

  const handleCanvasPanStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return; const target = e.target as Element; if (target.closest('g[style*="cursor"]')) return;
    setContextMenu(null); setArtifactContextMenu(null); didPanRef.current = false; panRef.current = { startX: e.clientX, startY: e.clientY, offsetStartX: viewOffset.x, offsetStartY: viewOffset.y }; setIsPanning(true);
  }, [viewOffset]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const drag = dragRef.current; if (drag) { e.preventDefault(); const dx = (e.clientX - drag.startX) / zoom; const dy = (e.clientY - drag.startY) / zoom; const nid = drag.nodeId, nsx = drag.nodeStartX, nsy = drag.nodeStartY; setNodes(prev => prev.map(n => n.id === nid ? { ...n, x: nsx + dx, y: nsy + dy } : n)); }
      // Lineage artifact drag
      const lDrag = lineageDragRef.current; if (lDrag) { e.preventDefault(); const dx = (e.clientX - lDrag.startX) / zoom; const dy = (e.clientY - lDrag.startY) / zoom; const nid = lDrag.nodeId, nsx = lDrag.nodeStartX, nsy = lDrag.nodeStartY; setLineageNodes(prev => prev.map(n => n.id === nid ? { ...n, x: nsx + dx, y: nsy + dy } : n)); }
      const pan = panRef.current; if (pan) { e.preventDefault(); const dx = e.clientX - pan.startX; const dy = e.clientY - pan.startY; if (Math.abs(dx) > 3 || Math.abs(dy) > 3) { didPanRef.current = true; } setViewOffset({ x: pan.offsetStartX + dx, y: pan.offsetStartY + dy }); }
    };
    const handleMouseUp = () => { dragRef.current = null; lineageDragRef.current = null; panRef.current = null; setIsPanning(false); setDraggingLineageId(null); };
    document.addEventListener('mousemove', handleMouseMove); document.addEventListener('mouseup', handleMouseUp);
    return () => { document.removeEventListener('mousemove', handleMouseMove); document.removeEventListener('mouseup', handleMouseUp); };
  }, [zoom]);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const handleWheel = (e: WheelEvent) => { e.preventDefault(); const rect = canvas.getBoundingClientRect(); const mouseX = e.clientX - rect.left; const mouseY = e.clientY - rect.top; const worldX = (mouseX - viewOffset.x) / zoom; const worldY = (mouseY - viewOffset.y) / zoom; const delta = e.deltaY > 0 ? 0.9 : 1.1; const newZoom = Math.max(0.15, Math.min(4, zoom * delta)); const newOffsetX = mouseX - worldX * newZoom; const newOffsetY = mouseY - worldY * newZoom; setZoom(newZoom); setViewOffset({ x: newOffsetX, y: newOffsetY }); };
    const handleDblClick = (e: MouseEvent) => { const rect = canvas.getBoundingClientRect(); const mouseX = e.clientX - rect.left; const mouseY = e.clientY - rect.top; const worldX = (mouseX - viewOffset.x) / zoom; const worldY = (mouseY - viewOffset.y) / zoom; const newZoom = Math.min(4, zoom * 1.5); setZoom(newZoom); setViewOffset({ x: mouseX - worldX * newZoom, y: mouseY - worldY * newZoom }); };
    canvas.addEventListener('wheel', handleWheel, { passive: false }); canvas.addEventListener('dblclick', handleDblClick);
    return () => { canvas.removeEventListener('wheel', handleWheel); canvas.removeEventListener('dblclick', handleDblClick); };
  }, [zoom, viewOffset]);

  const handleContextMenu = useCallback((e: React.MouseEvent, nodeId: string) => { e.preventDefault(); e.stopPropagation(); setSelectedNodeId(nodeId); setContextMenu({ x: e.clientX, y: e.clientY, nodeId }); setArtifactContextMenu(null); }, []);

  // Artifact context menu handler
  const handleArtifactContextMenu = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.preventDefault(); e.stopPropagation();
    setArtifactContextMenu({ x: e.clientX, y: e.clientY, nodeId });
    setContextMenu(null);
  }, []);

  // Assign color group from context menu (node)
  const handleAssignColorFromMenu = useCallback((nodeId: string, groupId: string | null) => {
    if (!groupId) {
      // Remove from all groups
      setColorGroups(prev => prev.map(g => g.nodeIds.includes(nodeId) ? { ...g, nodeIds: g.nodeIds.filter(id => id !== nodeId) } : g));
      return;
    }
    setColorGroups(prev => prev.map(g => {
      if (g.id === groupId) {
        if (!g.nodeIds.includes(nodeId)) return { ...g, nodeIds: [...g.nodeIds, nodeId] };
        return g;
      }
      // Remove from other groups
      if (g.nodeIds.includes(nodeId)) return { ...g, nodeIds: g.nodeIds.filter(id => id !== nodeId) };
      return g;
    }));
  }, []);

  // Assign color group from context menu (lineage artifact)
  const handleAssignArtifactColorFromMenu = useCallback((nodeId: string, groupId: string | null) => {
    const key = `lineage-${nodeId}`;
    if (!groupId) {
      setColorGroups(prev => prev.map(g => g.nodeIds.includes(key) ? { ...g, nodeIds: g.nodeIds.filter(id => id !== key) } : g));
      return;
    }
    setColorGroups(prev => prev.map(g => {
      if (g.id === groupId) {
        if (!g.nodeIds.includes(key)) return { ...g, nodeIds: [...g.nodeIds, key] };
        return g;
      }
      if (g.nodeIds.includes(key)) return { ...g, nodeIds: g.nodeIds.filter(id => id !== key) };
      return g;
    }));
  }, []);

  // Add new color group from context menu (no auto-assign)
  const handleAddColorGroupFromMenu = useCallback(() => {
    const idx = colorGroups.length + 1;
    const PALETTE = ['#2d72d2', '#2196f3', '#00bcd4', '#009688', '#4caf50', '#8bc34a', '#cddc39', '#ffc107', '#ff9800', '#ff5722', '#e91e63', '#9c27b0', '#673ab7', '#3f51b5', '#795548', '#607d8b'];
    const color = PALETTE[(idx - 1) % PALETTE.length];
    setColorGroups(prev => [...prev, { id: `cg-${Date.now()}-${idx}`, name: `New color (${idx})`, color, nodeIds: [] }]);
  }, [colorGroups.length]);

  // Create a new color group with specific name/color AND assign a node to it
  const handleCreateColorAndAssign = useCallback((nodeId: string, name: string, color: string, isArtifact?: boolean) => {
    const key = isArtifact ? `lineage-${nodeId}` : nodeId;
    const newGroupId = `cg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setColorGroups(prev => {
      // Remove node from any existing group
      const cleaned = prev.map(g => g.nodeIds.includes(key) ? { ...g, nodeIds: g.nodeIds.filter(id => id !== key) } : g);
      return [...cleaned, { id: newGroupId, name, color, nodeIds: [key] }];
    });
  }, []);

  // Remove lineage artifact
  const handleRemoveArtifact = useCallback((nodeId: string) => {
    setLineageNodes(prev => prev.filter(n => n.id !== nodeId));
    setLineageEdges(prev => prev.filter(e => e.sourceId !== nodeId && e.targetId !== nodeId));
    // Also remove from color groups
    const key = `lineage-${nodeId}`;
    setColorGroups(prev => prev.map(g => g.nodeIds.includes(key) ? { ...g, nodeIds: g.nodeIds.filter(id => id !== key) } : g));
    setArtifactContextMenu(null);
  }, []);

  // Get current color group id for a node
  const getNodeColorGroupId = useCallback((nodeId: string): string | null => {
    for (const g of colorGroups) { if (g.nodeIds.includes(nodeId)) return g.id; }
    return null;
  }, [colorGroups]);

  // Get current color group id for a lineage artifact
  const getArtifactColorGroupId = useCallback((nodeId: string): string | null => {
    const key = `lineage-${nodeId}`;
    for (const g of colorGroups) { if (g.nodeIds.includes(key)) return g.id; }
    return null;
  }, [colorGroups]);

  const isEmpty = nodes.length === 0;
  const nodeMap = new Map<string, GraphNode>(); nodes.forEach(n => nodeMap.set(n.id, n));
  const visibleNodes = linksVisible ? nodes : nodes.filter(n => !n.isDiscovered && !n.isPending);
  const primaryNodes = visibleNodes.filter(n => !n.isPending);
  const ghostNodes = linksVisible ? visibleNodes.filter(n => n.isPending) : [];
  const realEdges = linksVisible ? edges.filter(e => !e.isPending) : [];
  const pendingEdges = linksVisible ? edges.filter(e => e.isPending) : [];
  const getPendingEdgeForNode = (nodeId: string) => pendingEdges.find(e => e.sourceNodeId === nodeId || e.targetNodeId === nodeId);

  return (
    <div className={styles.container}>
      <div className={styles.topBar}>
        {/* Green icon — matches NerveCenterTopNav position exactly */}
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName('layout', 20, '#CF3F38')}</span>
        <button onClick={onBack} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 12px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 500, color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1, whiteSpace: 'nowrap', transition: 'border-color 0.12s, color 0.12s' }}
          onMouseEnter={e => { e.currentTarget.style.borderColor = '#2d72d2'; e.currentTarget.style.color = '#2d72d2'; }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--ws-border, #e5e7eb)'; e.currentTarget.style.color = 'var(--ws-text-secondary, #57606a)'; }}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
          Back
        </button>
        <div style={{ width: 1, height: 20, background: 'var(--ws-border, #e5e7eb)', flexShrink: 0 }} />
        {isEditingName ? (<input className={styles.topBarNameInput} value={graphName} onChange={e => setGraphName(e.target.value)} onBlur={() => setIsEditingName(false)} onKeyDown={e => { if (e.key === 'Enter') setIsEditingName(false); }} autoFocus />) : (<span className={styles.topBarName} onDoubleClick={() => setIsEditingName(true)}>{graphName}</span>)}
        <span className={styles.topBarBreadcrumb}>New graph* …</span>
        <div className={styles.topBarRight}>
          <div><div className={styles.topBarDataLabel}>default</div><div className={styles.topBarDataValue}>· Latest Data</div></div>
          {autoSaveStatus === 'saving' && (<span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 500 }}><div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />Saving…</span>)}
          {autoSaveStatus === 'saved' && (<span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#34d399', fontWeight: 500 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 8l3.5 3.5L13 5" /></svg>Saved</span>)}
          {autoSaveStatus === 'error' && (<span style={{ fontSize: 11, color: '#ef4444', fontWeight: 500 }}>Save failed</span>)}
          <button className={styles.topBarSettingsBtn}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="2.5" /><path d="M13.5 8a5.5 5.5 0 11-11 0 5.5 5.5 0 0111 0z" /></svg></button>
        </div>
      </div>

      <div className={styles.body}>
        <div className={`${styles.sidebar} ${sidebarCollapsed ? styles.sidebarCollapsed : ''}`}>
          <div className={styles.sidebarTabs}>
            {(['layers', 'selection', 'search', 'histogram', 'info'] as SidebarTab[]).map(tab => (<button key={tab} className={`${styles.sidebarTab} ${sidebarTab === tab ? styles.sidebarTabActive : ''}`} onClick={() => setSidebarTab(tab)}>{tab.charAt(0).toUpperCase() + tab.slice(1)}</button>))}
            <button className={styles.sidebarCollapseBtn} onClick={() => setSidebarCollapsed(true)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 4l-4 4 4 4" /></svg></button>
          </div>
          <div className={styles.sidebarBody}>
            {sidebarTab === 'selection' && selectedNode ? (<SelectionPanel node={selectedNode} onDismiss={selectedNode.isPending ? () => { const pe = getPendingEdgeForNode(selectedNode.id); if (pe?.pendingLinkId) dismissPendingLink(pe.pendingLinkId, selectedNode.id); } : undefined} onMaterialize={selectedNode.isPending ? () => doMaterialize(selectedNode) : undefined} />
            ) : sidebarTab === 'selection' ? (<div style={{ padding: '16px 4px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.5 }}>To see object details or styling controls, select objects on the graph</div>) : (<>
              <button className={styles.sidebarAddBtn} onClick={() => setShowAddModal(true)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>Add object</button>
              {primaryNodes.length > 0 && (<div className={styles.sidebarSection}><div className={styles.sidebarSectionTitle}>Nodes ({primaryNodes.length})</div>{primaryNodes.slice(0, 30).map(n => (<div key={n.id} onClick={() => { setSelectedNodeId(n.id); setSidebarTab('selection'); }} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px', cursor: 'pointer', borderRadius: 4, fontSize: 11.5, background: selectedNodeId === n.id ? 'var(--ws-bg-active, #f0f7ff)' : 'transparent' }} onMouseEnter={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }} onMouseLeave={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = 'transparent'; }}><div style={{ width: 16, height: 16, borderRadius: 3, background: `${n.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(n.icon || 'cube', 10, n.color)}</div><span style={{ color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</span></div>))}</div>)}
              {realEdges.length > 0 && (<div className={styles.sidebarSection}><div className={styles.sidebarSectionTitle}>Links ({realEdges.length})</div>{realEdges.slice(0, 10).map(e => { const src = nodeMap.get(e.sourceNodeId); const tgt = nodeMap.get(e.targetNodeId); return (<div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 2px', fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}><span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(src?.label || '?').substring(0, 8)}</span><span>→</span><span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 8)}</span>{e.linkTypeName && <span style={{ fontSize: 9, background: 'var(--ws-bg-hover, #f3f4f6)', padding: '1px 4px', borderRadius: 3 }}>{e.linkTypeName}</span>}</div>); })}</div>)}
              {pendingEdges.length > 0 && (<div className={styles.sidebarSection}><div className={styles.sidebarSectionTitle} style={{ color: '#d97706' }}>⏳ Pending ({pendingEdges.length})</div>{pendingEdges.slice(0, 15).map(pe => { const src = nodeMap.get(pe.sourceNodeId); const tgt = nodeMap.get(pe.targetNodeId); const ghostNode = src?.isPending ? src : tgt?.isPending ? tgt : null; return (<div key={pe.id} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 2px', fontSize: 10.5 }}><span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(src?.label || '?').substring(0, 6)}</span><span style={{ color: '#d97706' }}>⇢</span><span style={{ color: '#92400e', fontStyle: 'italic', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 6)}</span><button onClick={() => { if (pe.pendingLinkId && ghostNode) dismissPendingLink(pe.pendingLinkId, ghostNode.id); }} style={{ marginLeft: 'auto', width: 16, height: 16, borderRadius: 3, border: '1px solid #fca5a5', background: '#fef2f2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }} title="Dismiss"><svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="#dc2626" strokeWidth="1.5"><path d="M1 1l6 6M7 1l-6 6" /></svg></button></div>); })}</div>)}
              <div className={styles.sidebarSection}><div className={styles.sidebarSectionTitle}>Saved styles</div><select className={styles.sidebarStyleSelect}><option>Default styling</option></select></div>
            </>)}
          </div>
        </div>

        {sidebarCollapsed && (<button onClick={() => setSidebarCollapsed(false)} style={{ position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', zIndex: 12, width: 20, height: 40, borderRadius: '0 6px 6px 0', border: '1px solid var(--ws-border, #e5e7eb)', borderLeft: 'none', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg></button>)}

        <div ref={canvasRef} className={styles.canvas} onContextMenu={e => { if (!(e.target as HTMLElement).closest('g')) { e.preventDefault(); setContextMenu(null); setArtifactContextMenu(null); } }} onMouseMove={pendingPlacement ? handlePlacementMouseMove : undefined} onClick={pendingPlacement ? handlePlacementClick : undefined} style={pendingPlacement ? { cursor: 'crosshair' } : undefined}>
          <GraphToolbar onAddObjects={() => setShowAddModal(true)} onRemove={() => selectedNodeId && removeNode(selectedNodeId)} hasSelection={!!selectedNodeId} onLayout={handleLayout} shifted={isAnyLineageActive} onLineage={() => setLineageSidebarOpen(p => !p)} lineageActive={lineageSidebarOpen} />
          {isLoadingLinks && (<div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 8, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 2px 8px var(--ws-shadow, rgba(0,0,0,0.06))', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}><div className={styles.spinner} /> Discovering links…</div>)}
          {loadingLineage && (<div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 8, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 2px 8px var(--ws-shadow, rgba(0,0,0,0.06))', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}><div className={styles.spinner} /> Loading data lineage…</div>)}
          {isEmpty && !pendingPlacement ? (<div className={styles.canvasEmpty}>This graph is empty,<button className={styles.canvasEmptyLink} onClick={() => setShowAddModal(true)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>add objects</button>to get started.</div>) : (
            <svg ref={svgRef} width="100%" height="100%" style={{ position: 'absolute', top: 0, left: 0, cursor: pendingPlacement ? 'crosshair' : isPanning ? 'grabbing' : 'grab', userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: pendingPlacement ? 'none' : 'auto' }} onMouseDown={pendingPlacement ? undefined : handleCanvasPanStart} onClick={pendingPlacement ? undefined : () => { if (didPanRef.current) { didPanRef.current = false; return; } setSelectedNodeId(null); setSelectedLineageId(null); setContextMenu(null); setArtifactContextMenu(null); setHighlightedGroupId(null); }}>
              <CamoPatternDefs />
              <g transform={`translate(${viewOffset.x}, ${viewOffset.y}) scale(${zoom})`} style={cameraAnimating ? { transition: 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)' } : undefined}>
                <g opacity={(selectedLineageId || highlightedGroupId) ? 0.15 : 1}>
                {linksVisible && realEdges.map(e => { const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId); if (!src || !tgt) return null; return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />; })}
                {linksVisible && pendingEdges.map(e => { const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId); if (!src || !tgt) return null; return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />; })}
                </g>
                {/* Lineage artifacts */}
                {lineageNodes.length > 0 && (() => {
                  const lineageNodeMap = new Map(lineageNodes.map(n => [n.id, n]));
                  const anchorGraphNode = lineageForNodeId ? nodeMap.get(lineageForNodeId) : null;

                  // ── Highlight set: selected artifact + all connected by edges ──
                  let highlightedIds: Set<string> | null = null;
                  if (selectedLineageId) {
                    highlightedIds = new Set<string>([selectedLineageId]);
                    for (const e of lineageEdges) {
                      if (e.sourceId === selectedLineageId) highlightedIds.add(e.targetId);
                      if (e.targetId === selectedLineageId) highlightedIds.add(e.sourceId);
                    }
                    // Also include the anchor graph node if connected
                    if (lineageForNodeId) highlightedIds.add(lineageForNodeId);
                  }

                  // Dedup by id to prevent React duplicate-key warnings (can happen when saved state contains legacy collisions)
                  const seenEdgeIds = new Set<string>();
                  const dedupedEdges = lineageEdges.filter(e => { if (seenEdgeIds.has(e.id)) return false; seenEdgeIds.add(e.id); return true; });
                  const seenNodeIds = new Set<string>();
                  const dedupedNodes = lineageNodes.filter(n => { if (seenNodeIds.has(n.id)) return false; seenNodeIds.add(n.id); return true; });

                  return (
                    <>
                      {dedupedEdges.map(e => {
                        let src = lineageNodeMap.get(e.sourceId);
                        let tgt = lineageNodeMap.get(e.targetId);
                        let isGraphNode: 'source' | 'target' | null = null;
                        if (!tgt && e.targetId === lineageForNodeId && anchorGraphNode) {
                          tgt = { id: e.targetId, type: 'object_type', name: '', metadata: {}, depth: 0, x: anchorGraphNode.x, y: anchorGraphNode.y + 30 };
                          isGraphNode = 'target';
                        }
                        if (!src && e.sourceId === lineageForNodeId && anchorGraphNode) {
                          src = { id: e.sourceId, type: 'object_type', name: '', metadata: {}, depth: 0, x: anchorGraphNode.x, y: anchorGraphNode.y + 30 };
                          isGraphNode = 'source';
                        }
                        if (!src || !tgt) return null;
                        const edgeDimmedBySelection = highlightedIds ? !(highlightedIds.has(e.sourceId) && highlightedIds.has(e.targetId)) : false;
                        const edgeDimmedByGroup = highlightedNodeIds ? !(highlightedNodeIds.has(`lineage-${e.sourceId}`) || highlightedNodeIds.has(`lineage-${e.targetId}`) || e.sourceId === lineageForNodeId || e.targetId === lineageForNodeId) : false;
                        return <LineageEdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} isGraphNode={isGraphNode} dimmed={edgeDimmedBySelection || edgeDimmedByGroup} />;
                      })}
                      {dedupedNodes.map(n => {
                        const isSidebarArtifact = n.id.startsWith('la-');
                        const artState = artifactExpanded.get(n.id);
                        const artLeftLoading = artifactLoading.has(`${n.id}-left`);
                        const artRightLoading = artifactLoading.has(`${n.id}-right`);

                        // Chevrons: tri-state metadata (_hasLeft/_hasRight):
                        //   true  = confirmed has data → show
                        //   false = confirmed empty → hide
                        //   undefined = not probed yet → show optimistic if type allows
                        const hasEdgeLeft = lineageEdges.some(e => e.targetId === n.id);
                        const hasEdgeRight = lineageEdges.some(e => e.sourceId === n.id);
                        const canLeft = n.type === 'dataset' || n.type === 'object_type';
                        const canRight = n.type === 'credential' || n.type === 'dataset';
                        const metaL = n.metadata?._hasLeft;
                        const metaR = n.metadata?._hasRight;
                        const hasLeftData = isSidebarArtifact
                          ? (hasEdgeLeft || metaL === true || (metaL === undefined && canLeft))
                          : (n.depth > 0 && (lineageCache?.nodes.some(ln => ln.depth > n.depth) || false));
                        const leftIsExpanded = isSidebarArtifact
                          ? (artState?.left || false)
                          : (hasLeftData && lineageNodes.some(ln => ln.depth === n.depth + 1));
                        const hasRightData = isSidebarArtifact
                          ? (hasEdgeRight || metaR === true || (metaR === undefined && canRight))
                          : (n.depth > 1 && (lineageCache?.nodes.some(ln => ln.depth === n.depth - 1) || false));
                        const rightIsExpanded = isSidebarArtifact
                          ? (artState?.right || false)
                          : (hasRightData && lineageNodes.some(ln => ln.depth === n.depth - 1));

                        const isArtHidden = cameraAnimating && n.id === (selectedLineageId) && !revealNodeId;
                        return (
                          <g key={n.id} opacity={isArtHidden ? 0 : undefined}>
                          <LineageArtifactElement node={n}
                            isSelected={selectedLineageId === n.id}
                            onSelect={id => {
                              if (activeColorGroupId) { handlePaintLineageNode(id); return; }
                              setSelectedLineageId(id);
                            }}
                            onContextMenu={handleArtifactContextMenu}
                            onDragStart={handleLineageDragStart}
                            colorOverride={getLineageColorOverride(n.id)}
                            isPaintMode={!!activeColorGroupId}
                            hasLeft={hasLeftData}
                            hasRight={hasRightData}
                            leftExpanded={leftIsExpanded}
                            rightExpanded={rightIsExpanded}
                            onExpandLeft={hasLeftData ? () => (isSidebarArtifact ? expandArtifact(n.id, 'left') : handleArtifactExpandLeft(n.id)) : undefined}
                            onExpandRight={hasRightData ? () => (isSidebarArtifact ? expandArtifact(n.id, 'right') : handleArtifactExpandRight(n.id)) : undefined}
                            dimmed={(highlightedIds ? !highlightedIds.has(n.id) : false) || isArtifactDimmedByGroup(n.id)}
                            isDragging={draggingLineageId === n.id}
                          />
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
                {primaryNodes.map(n => {
                  const isLineage = n.isLineageMode && (lineageWidgetNodeId === n.id || lineageWidgetNodeId === null);
                  const hasP = isLineage && (lineageCache?.nodes.some(ln => ln.depth > 0) || false);
                  const hasC = isLineage && (lineageCache?.nodes.some(ln => ln.depth === 0) || false);
                  const pExpanded = isLineage && lineageNodes.some(ln => ln.depth > 0);
                  const cExpanded = isLineage && lineageNodes.some(ln => ln.depth === 0);
                  const nodeDimmedByGroup = isNodeDimmedByGroup(n.id);
                  const nodeDimmedBySelection = !!selectedLineageId;
                  const nodeOpacity = (nodeDimmedByGroup || nodeDimmedBySelection) ? 0.3 : 1;
                  const isRevealing = revealNodeId === n.id;
                  const isAwaitingReveal = cameraAnimating && n.id === selectedNodeId && !revealNodeId;
                  return (
                    <g key={n.id} opacity={isAwaitingReveal ? 0 : nodeOpacity} className={isRevealing ? styles.nodeReveal : undefined}>
                    <NodeElement node={n} isSelected={selectedNodeId === n.id}
                      onSelect={id => {
                        if (activeColorGroupId) { handlePaintNode(id); return; }
                        setSelectedNodeId(id);
                      }}
                      onContextMenu={handleContextMenu} onDragStart={handleNodeDragStart}
                      hasParents={hasP} hasChildren={hasC}
                      parentsExpanded={pExpanded} childrenExpanded={cExpanded}
                      onExpandParents={isLineage ? () => handleExpandParents(n.id) : undefined}
                      onExpandChildren={isLineage ? () => handleExpandChildren(n.id) : undefined}
                      colorOverride={getColorOverride(n.id)}
                      isPaintMode={!!activeColorGroupId}
                    />
                    </g>
                  );
                })}
                {ghostNodes.map(n => (<g key={n.id} opacity={(isNodeDimmedByGroup(n.id) || !!selectedLineageId) ? 0.3 : 1}><NodeElement node={n} isSelected={selectedNodeId === n.id} onSelect={id => { if (activeColorGroupId) { handlePaintNode(id); return; } setSelectedNodeId(id); }} onContextMenu={handleContextMenu} onDragStart={handleNodeDragStart} colorOverride={getColorOverride(n.id)} isPaintMode={!!activeColorGroupId} /></g>))}
              </g>
            </svg>
          )}
          {/* Placement cursor indicator */}
          {pendingPlacement && placementCursor && (() => {
            const first = pendingPlacement[0];
            const label = first?.isCluster ? first.objectTypeName : pendingPlacement.length === 1 ? (first?.label || '?') : `${pendingPlacement.length} objects`;
            const color = first?.color || '#2d72d2';
            return (
              <div style={{ position: 'absolute', left: placementCursor.x, top: placementCursor.y, transform: 'translate(8, 8)', zIndex: 50, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: `${color}14`, border: `1.5px solid ${color}40`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {renderIconByName(first?.icon || 'cube', 20, color)}
                </div>
                <div style={{ background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', borderRadius: 6, padding: '4px 10px', boxShadow: '0 2px 8px var(--ws-shadow, rgba(0,0,0,0.1))', fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', whiteSpace: 'nowrap' }}>
                  {label}
                  {first?.isCluster && <span style={{ fontWeight: 400, color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 4 }}>({first.objectCount})</span>}
                </div>
              </div>
            );
          })()}
          {/* Placement hint banner */}
          {pendingPlacement && (
            <div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 50, display: 'flex', alignItems: 'center', gap: 10, padding: '8px 18px', borderRadius: 10, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 4px 16px var(--ws-shadow, rgba(0,0,0,0.1))', fontSize: 13, color: 'var(--ws-text, #1d1d1f)' }}>
              <span style={{ fontWeight: 600 }}>Click on the canvas</span>
              <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>to place — or press</span>
              <kbd style={{ padding: '2px 6px', borderRadius: 4, background: 'var(--ws-bg-hover, #f3f4f6)', border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)', fontFamily: 'inherit' }}>Esc</kbd>
              <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>to cancel</span>
            </div>
          )}
          {/* Color Group Editor — visible when any node is in lineage mode */}
          {isAnyLineageActive && (
            <ColorGroupEditor
              groups={colorGroups}
              onChange={setColorGroups}
              activeGroupId={activeColorGroupId}
              onActivatePaint={setActiveColorGroupId}
              highlightedGroupId={highlightedGroupId}
              onHighlightGroup={setHighlightedGroupId}
            />
          )}
          {/* Paint mode indicator */}
          {activeColorGroupId && (() => {
            const activeGroup = colorGroups.find(g => g.id === activeColorGroupId);
            if (!activeGroup) return null;
            return (
              <div className={styles.colorGroupPaintMode}>
                <span className={styles.colorGroupPaintSwatch} style={{ background: activeGroup.color }} />
                <span>Painting: <strong>{activeGroup.name}</strong></span>
                <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>Click nodes to color</span>
                <button className={styles.colorGroupPaintCancel} onClick={() => setActiveColorGroupId(null)}>
                  Cancel
                </button>
              </div>
            );
          })()}
          <div className={styles.rightTabs}>{([{ id: 'model_config' as RightTab, label: 'Model config' }, { id: 'simulation' as RightTab, label: 'Simulation' }, { id: 'search_around' as RightTab, label: 'Search Around' }]).map(t => (<button key={t.id} className={`${styles.rightTab} ${rightTab === t.id ? styles.rightTabActive : ''}`} onClick={() => setRightTab(rightTab === t.id ? null : t.id)}>{t.label}</button>))}</div>
          <div className={styles.zoomControls}>
            <button className={styles.zoomBtn} title="Fit" onClick={() => { setViewOffset({ x: 0, y: 0 }); setZoom(1); }}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 6V3a1 1 0 011-1h3M10 2h3a1 1 0 011 1v3M14 10v3a1 1 0 01-1 1h-3M6 14H3a1 1 0 01-1-1v-3" /></svg></button>
            <button className={styles.zoomBtn} title="Zoom in" onClick={() => setZoom(z => Math.min(3, z + 0.15))}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M7 5v4M5 7h4" /></svg></button>
            <button className={styles.zoomBtn} title="Zoom out" onClick={() => setZoom(z => Math.max(0.2, z - 0.15))}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M5 7h4" /></svg></button>
          </div>
          <div className={styles.timelineLabel}>Timeline</div>
          <div className={styles.seriesLabel}>Series</div>
        </div>

        <LineageSidebar open={lineageSidebarOpen} onClose={() => setLineageSidebarOpen(false)} userId={userId} onSelectItem={handleLineageSelect} />
      </div>

      {showAddModal && <AddObjectsModal userId={userId} onClose={() => setShowAddModal(false)} onAdd={handleAddObjects} />}

      {showCreateLink && createLinkSourceNode && (
        <CreateLinkModal userId={userId} sourceNode={createLinkSourceNode} onClose={() => { setShowCreateLink(false); setCreateLinkSourceNode(null); }} onLinkCreated={handleLinkCreated} />
      )}

      {showLinkTypeWizard && linkTypeWizardSource && (
        <CreateLinkTypeWizard sourceObjectType={linkTypeWizardSource} userId={userId} onClose={() => { setShowLinkTypeWizard(false); setLinkTypeWizardSource(null); }} onCreated={() => { setShowLinkTypeWizard(false); setLinkTypeWizardSource(null); }} />
      )}

      {contextMenu && (() => {
        const cmNode = nodes.find(n => n.id === contextMenu.nodeId);
        const pe = cmNode ? getPendingEdgeForNode(cmNode.id) : null;
        const isLM = !!cmNode?.isLineageMode;
        const lmHasParents = isLM && (lineageCache?.nodes.some(ln => ln.depth > 0) || false);
        const lmHasChildren = isLM && (lineageCache?.nodes.some(ln => ln.depth === 0) || false);
        return (<NodeContextMenu x={contextMenu.x} y={contextMenu.y} isPending={!!cmNode?.isPending} isCluster={!!cmNode?.isCluster} isLineageMode={isLM} onClose={() => setContextMenu(null)} onRemove={() => removeNode(contextMenu.nodeId)}
          onDismiss={cmNode?.isPending && pe?.pendingLinkId ? () => dismissPendingLink(pe.pendingLinkId!, cmNode.id) : undefined}
          onMaterialize={() => { if (cmNode?.isPending) doMaterialize(cmNode); }}
          onCreateLink={!cmNode?.isPending && !cmNode?.isCluster ? () => handleCreateLinkFromNode(contextMenu.nodeId) : undefined}
          onCreateLinkType={cmNode?.isCluster ? () => handleCreateLinkFromNode(contextMenu.nodeId) : undefined}
          onShowLineage={!cmNode?.isPending ? () => handleToggleLineage(contextMenu.nodeId) : undefined}
          onExpandParents={lmHasParents ? () => { handleExpandParents(contextMenu.nodeId); setContextMenu(null); } : undefined}
          onExpandChildren={lmHasChildren ? () => { handleExpandChildren(contextMenu.nodeId); setContextMenu(null); } : undefined}
          onViewInModelManager={() => {
            if (cmNode) {
              const url = cmNode.isCluster
                ? `/workspace?tab=model&objectTypeId=${cmNode.objectTypeId}`
                : `/workspace?tab=model&objectTypeId=${cmNode.objectTypeId}&objectId=${cmNode.objectId}`;
              window.open(url, '_blank');
            }
            setContextMenu(null);
          }}
          lineageVisible={isLM}
          hasParents={lmHasParents}
          hasChildren={lmHasChildren}
          colorGroups={colorGroups}
          currentColorGroupId={getNodeColorGroupId(contextMenu.nodeId)}
          onAssignColor={(groupId) => handleAssignColorFromMenu(contextMenu.nodeId, groupId)}
          onAddColorGroup={handleAddColorGroupFromMenu}
          onCreateColorAndAssign={(name, color) => handleCreateColorAndAssign(contextMenu.nodeId, name, color)}
        />);
      })()}

      {artifactContextMenu && (() => {
        const artNode = lineageNodes.find(n => n.id === artifactContextMenu.nodeId);
        if (!artNode) return null;
        return (
          <ArtifactContextMenu
            x={artifactContextMenu.x}
            y={artifactContextMenu.y}
            artifactName={artNode.name}
            artifactType={artNode.type}
            onClose={() => setArtifactContextMenu(null)}
            onRemove={() => handleRemoveArtifact(artifactContextMenu.nodeId)}
            colorGroups={colorGroups}
            currentColorGroupId={getArtifactColorGroupId(artifactContextMenu.nodeId)}
            onAssignColor={(groupId) => handleAssignArtifactColorFromMenu(artifactContextMenu.nodeId, groupId)}
            onAddColorGroup={handleAddColorGroupFromMenu}
            onCreateColorAndAssign={(name, color) => handleCreateColorAndAssign(artifactContextMenu.nodeId, name, color, true)}
          />
        );
      })()}
    </div>
  );
}