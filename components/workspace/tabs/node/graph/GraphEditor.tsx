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

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import styles from './graph.module.css';
import { timer, type Timer } from 'd3-timer';
import GraphToolbar, { LAYOUT_MIN_SELECTION } from './GraphToolbar';
import type { LayoutType } from './GraphToolbar';
import FlowParticleLayer, { type FlowEdge } from './FlowParticleLayer';
import AddObjectsModal from './AddObjectsModal';
import type { AddObjectsResult } from './AddObjectsModal';
import CreateLinkModal from './links/CreateLinkModal';
import type { LinkSourceNode, CreateLinkResult } from './links/CreateLinkModal';
import { BP, renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import CanvasIcon from '@/components/workspace/shared/CanvasIcon';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import SaveToProjectModal, { type SaveResult } from './SaveToProjectModal';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import { ORPHAN_ORANGE } from '@/components/sources/OrphanIndicator';
import { resolveColor, isCamoColor, getCamoRectSvg } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { getModelIconPath } from '@/components/workspace/tabs/studio/modelIcons';
import { resolveChevrons } from './lineage-relations';
import { useAnnotationLayer, AnnotationSVGLayer, AnnotationOverlay, type AnnotationItem } from './AnnotationLayer';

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
import type { ColorGroup } from './ColorGroupEditor';
import PipelineLegend from '@/components/workspace/tabs/pipelines/PipelineLegend';
import LineageSidebar from './LineageSidebar';
import type { LineageItemSelection } from './LineageSidebar';
import SchedulesSidebar from './SchedulesSidebar';
import ScheduleRolePopover from './ScheduleRolePopover';
import { canBeTarget, canBeTrigger, isSchedulable } from '@/lib/schedules/buildable';
import { computeWillAttemptBuild, resolveScheduleColor } from '@/lib/schedules/roles';
import { SCHEDULE_ROLE_COLORS, type ScheduleAssignment, type ScheduleResource, type ScheduleRole } from '@/lib/schedules/types';
import { resolveBuildSet, type ResourceRef } from '@/lib/schedules/buildSet';
import GraphSidebar from './GraphSidebar';
import type { SidebarTab } from './GraphSidebar';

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
export interface LineageNode {
  id: string;
  type: 'credential' | 'dataset' | 'sync' | 'mapping' | 'object_type' | 'link_type'
    | 'file' | 'graph' | 'page' | 'workflow' | 'dashboard' | 'notebook'
    | 'training_run' | 'trained_model' | 'action_type'
    // Project & Files first-class artifacts that also live in the lineage DAG:
    //   media_set / unstructured_dataset = browse-visible data containers (leaf)
    //   table_export = a dataset/object pushed OUT to an external destination
    | 'media_set' | 'unstructured_dataset' | 'table_export';
  name: string;
  metadata: Record<string, any>;
  depth: number;
  x?: number;
  y?: number;
}

export interface LineageEdge {
  id: string;
  sourceId: string;  // upstream (parent)
  targetId: string;  // downstream (child)
  type: string;      // relation label — uniform display, kept for data only
  metadata?: Record<string, any>;
}

// 1-hop type filter: restricts expansion to the NEXT level in the lineage chain.
//
// Camino Z: `sync` is now a first-class hinge between credential and dataset.
//   credential → sync → dataset   is the modern chain
//   credential → dataset          remains the legacy fallback (for datasets
//                                  ingested before sync files existed); the
//                                  relation_index API only emits this direct
//                                  edge when no sync file claims the pair.
const ONE_HOP_DOWN: Record<string, Set<string>> = {
  credential:   new Set(['sync', 'dataset', 'graph', 'table_export']),
  sync:         new Set(['dataset']),
  dataset:      new Set(['mapping', 'object_type', 'training_run', 'file', 'table_export']),
  mapping:      new Set(['object_type']),
  object_type:  new Set(['link_type', 'file', 'action_type', 'table_export']),
  link_type:    new Set(['action_type']),
  training_run: new Set(['trained_model']),
};
const ONE_HOP_UP: Record<string, Set<string>> = {
  sync:          new Set(['credential']),
  dataset:       new Set(['sync', 'credential']),
  mapping:       new Set(['dataset']),
  object_type:   new Set(['mapping', 'dataset']),
  link_type:     new Set(['object_type']),
  training_run:  new Set(['dataset']),
  trained_model: new Set(['training_run']),
  file:          new Set(['dataset', 'object_type', 'link_type']),
  graph:         new Set(['credential']),
  action_type:   new Set(['object_type', 'link_type']),
  // A table export converges TWO upstream parents at the same level: the
  // dataset/object it pushes out AND the destination source it writes to.
  // media_set / unstructured_dataset are standalone leaves (their backing
  // dataset is intermediate/hidden), so they declare no hops.
  table_export:  new Set(['dataset', 'object_type', 'credential']),
};

interface GraphData {
  id: string;
  name: string;
  graph_data: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    viewport: { x: number; y: number; zoom: number };
    colorGroups?: ColorGroup[];
    annotations?: AnnotationItem[];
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
  /** Breadcrumb deep-link — opens Project & Files at the project root or a folder. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
  /** Seed a fresh canvas straight into "create schedule" for one artifact: opens
   *  the Schedules sidebar in the New-schedule form with the artifact selected. */
  scheduleSeed?: { artifactId: string; listOnly?: boolean } | null;
  openScheduleId?: string | null;
  /** Ephemeral scratch canvas: no autosave, no DB row until the user hits
   *  "Save new…". Leaving the app (which unmounts this) discards it. */
  ephemeral?: boolean;
  /** Fired once the scratch is adopted into a real `lineage` artifact. */
  onSavedAsArtifact?: (result: SaveResult) => void;
  /** +New seed: pre-populate the Save-new modal's destination folder. */
  createSeed?: { projectId: string; folderId: string | null; folderName: string | null } | null;
}

type RightTab = 'model_config' | 'simulation' | 'search_around';

interface ContextMenu { x: number; y: number; nodeId: string; }
interface DragState { nodeId: string; startX: number; startY: number; nodeStartX: number; nodeStartY: number; }
interface PanState { startX: number; startY: number; offsetStartX: number; offsetStartY: number; }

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

// Cubic in-out easing — same curve Node / d3-ease use for graph tweens.
// Smooth start, smooth end, no overshoot. Keeps long travels feeling weighted.
function easeCubicInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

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
      // Lineage cards are ~200px wide. 208 center-to-center gives a tight ~8px
      // breathing gap that matches the Node reference. Sorting by current x
      // preserves the user's left-to-right reading order across the cluster
      // (otherwise insertion order would shuffle visually identical layouts).
      const SPACING = 208;
      const totalW = (N - 1) * SPACING;
      const ordered = [...nodes].sort((a, b) => a.x - b.x);
      return ordered.map((n, i) => ({ ...n, x: cx - totalW / 2 + i * SPACING, y: cy }));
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

  // ── Lineage mode: Node-style two-band card ──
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
export const LINEAGE_TYPE_ACCENT: Record<string, string> = {
  credential: '#2d72d2', sync: '#E07B39', dataset: '#2D8659',
  mapping: '#c2410c', link_type: '#64748b', object_type: '#2d72d2',
  file: '#78909C', graph: '#2d72d2', page: '#2d72d2', workflow: '#F59E0B',
  dashboard: '#7c3aed', notebook: '#845EF7', training_run: '#8B5CF6', trained_model: '#8B5CF6',
  action_type: '#5c7080',
  // Project & Files first-class artifacts — colors mirror FileTypeIcon:
  // media-set blue, unstructured grey (intermediate), export source-grey.
  media_set: '#2d72d2', unstructured_dataset: '#8A9BA8', table_export: '#8b949e',
};

// Default appearance: white/neutral cards waiting to be painted
// Camino Z paleta — credential/sync match Project & Files (database #2d72d2, data-sync #E07B39)
export const LINEAGE_COLORS: Record<string, { bg: string; border: string; text: string; icon: string }> = {
  credential: { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'database' },
  sync:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#E07B39', icon: 'data-sync' },
  dataset:    { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2D8659', icon: 'th' },
  mapping:    { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#c2410c', icon: 'property' },
  link_type:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#64748b', icon: 'link' },
  object_type:{ bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'cube' },
  file:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#78909C', icon: 'document' },
  graph:      { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'graph' },
  page:       { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'page-layout' },
  workflow:   { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#F59E0B', icon: 'flow-branch' },
  dashboard:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#7c3aed', icon: 'timeline-area-chart' },
  notebook:   { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#845EF7', icon: 'manual' },
  training_run:  { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8B5CF6', icon: 'learning' },
  trained_model: { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8B5CF6', icon: 'model' },
  action_type:   { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#5c7080', icon: 'take-action' },
  // Project & Files first-class artifacts — icon/color synced with FileTypeIcon.
  media_set:            { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#2d72d2', icon: 'media' },
  unstructured_dataset: { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8A9BA8', icon: 'th' },
  table_export:         { bg: 'var(--ws-bg-elevated, #fff)', border: 'var(--ws-border, #e5e7eb)', text: '#8b949e', icon: 'cloud-upload' },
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
  const [hovered, setHovered] = useState(false);

  // Chevron logic:
  //   expand  (‹/›  outward, "discover") = always visible
  //   collapse (›/‹ inward, "retract")   = only on hover
  const showLeftExpand = hasLeft && !leftExpanded;      // ‹  — always visible
  const showLeftCollapse = leftExpanded && hovered;     // ›  — hover only
  const showRightExpand = hasRight && !rightExpanded;   // ›  — always visible
  const showRightCollapse = rightExpanded && hovered;   // ‹  — hover only

  const W = 180, H = 44;
  const scheme = LINEAGE_COLORS[node.type] || LINEAGE_COLORS.dataset;
  const typeAccent = LINEAGE_TYPE_ACCENT[node.type] || '#64748b';
  const icon = node.metadata?.icon || scheme.icon;
  // Training runs / trained models → resolve real model brand SVG via the
  // same helper FileTypeIcon uses, so canvas cards match the sidebar icons.
  // When the card is painted with a dark color, use the dark (white) variant
  // so the logo stays visible — same logic as text turning white on painted cards.
  const modelIcon = (node.type === 'training_run' || node.type === 'trained_model')
    ? (getModelIconPath(
        node.metadata?.model_family as string | undefined,
        node.metadata?.provider as string | undefined,
        node.metadata?.base_model as string | undefined,
        !!(colorOverride && (() => {
          const hex = (isCamoColor(colorOverride) ? resolveColor(colorOverride) : colorOverride).replace('#', '');
          if (hex.length < 6) return true;
          const r = parseInt(hex.substring(0, 2), 16), g = parseInt(hex.substring(2, 4), 16), b = parseInt(hex.substring(4, 6), 16);
          return (r * 299 + g * 587 + b * 114) / 1000 < 160;
        })()), // dark painted bg → use white icon variant
      ) || undefined)
    : undefined;
  // Camino Z: render the real brand logo for credentials (postgres elephant,
  // mysql dolphin, etc.) instead of the generic BP database icon. The
  // service identifier is normalized as `service_type` across both pathways
  // (Data Sources category + source file in Projects browser).
  const brandLogo = node.type === 'credential'
    ? (() => {
        const svc = (node.metadata?.service_type || node.metadata?.serviceType || node.metadata?.service) as string | undefined;
        if (!svc) return undefined;
        return IntegrationRegistry.getById(svc)?.logo;
      })()
    : undefined;
  const renderedImageIcon = modelIcon || brandLogo;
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
    training_run: 'TRAINING RUN', trained_model: 'MODEL', action_type: 'ACTION TYPE',
    media_set: 'MEDIA SET', unstructured_dataset: 'UNSTRUCTURED', table_export: 'TABLE EXPORT',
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
  else if (node.type === 'action_type') {
    const op = node.metadata?.operation;
    const contract = node.metadata?.contract;
    subtitle = [op, contract].filter(Boolean).join(' · ');
  }
  // Export destination — only when the satellite has hydrated it; honest blank otherwise.
  else if (node.type === 'table_export') {
    const dest = node.metadata?.destination_table || node.metadata?.dataset_name;
    subtitle = dest ? `→ ${dest}` : '';
  }

  // ── Colors: dimmed = painted keeps color but tenue, unpainted goes gray ──
  // Determine if painted color is dark (needs white text) or light (keeps dark text).
  const paintedIsDark = painted && (() => {
    const hex = (paintedSolid || colorOverride || '').replace('#', '');
    if (hex.length < 6) return true; // fallback: assume dark
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    // Relative luminance (perceived brightness)
    return (r * 299 + g * 587 + b * 114) / 1000 < 160;
  })();
  const dim = dimmed && !isSelected;
  const dimPainted = dim && painted; // painted + dimmed = keep color, just lower opacity
  const dimUnpainted = dim && !painted; // unpainted + dimmed = gray
  const cardBg = dimUnpainted ? 'var(--ws-bg-elevated, #f3f4f6)' : (painted ? (paintedFill || colorOverride!) : scheme.bg);
  const cardStroke = dimUnpainted ? 'var(--ws-border, #d1d5db)' : (painted ? 'rgba(140,140,140,0.45)' : (isSelected ? '#8b5cf6' : scheme.border));
  const pillBg = dimUnpainted ? '#9ca3af' : (painted ? (paintedFill || colorOverride!) : typeAccent);
  const pillText = painted && !paintedIsDark ? 'var(--ws-text, #1d1d1f)' : '#fff';
  const iconColor = dimUnpainted ? '#9ca3af' : (painted ? (paintedIsDark ? 'white' : typeAccent) : typeAccent);
  const nameColor = dimUnpainted ? '#9ca3af' : (painted ? (paintedIsDark ? 'white' : 'var(--ws-text, #1d1d1f)') : 'var(--ws-text, #1d1d1f)');
  const subtitleColor = dimUnpainted ? '#b0b7c3' : (painted ? (paintedIsDark ? 'rgba(255,255,255,0.7)' : 'var(--ws-text-tertiary, #8b949e)') : 'var(--ws-text-tertiary, #8b949e)');
  // Dimmed artifacts get lower opacity
  const groupOpacity = dim ? 0.35 : 1;

  // Chevron area width
  const chevW = 20;
  // Text area start (after left chevron if present)
  const textX = -W / 2 + (hasLeft ? chevW + 8 : 12);
  // No CSS transition for position — animation is driven by state updates so edges follow

  // ── Two-band card for object_type / link_type (matches graph node lineage style) ──
  const isTwoBand = node.type === 'object_type' || node.type === 'link_type';
  if (isTwoBand) {
    const LW = 200, topH = 32, botH = 28, LH = topH + botH;
    // colorOverride wins (e.g. a trigger-marked object_type goes orange in
    // schedule mode); otherwise the type's own customized color.
    const color = colorOverride || node.metadata?.color || typeAccent;
    const lmIsCamo = isCamoColor(color);
    const lmSolid = lmIsCamo ? resolveColor(color) : color;
    const lmFill = lmIsCamo ? `url(#${camoPatternId(color)})` : color;
    const truncLabel = node.name.length > 18 ? node.name.substring(0, 18) + '…' : node.name;

    return (
      <g style={{ transform: `translate(${x}px, ${y}px)`, opacity: groupOpacity }}
        onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      >
        {/* Selection ring — purple */}
        {isSelected && (
          <rect x={-LW / 2 - 4} y={-LH / 2 - 4} width={LW + 8} height={LH + 8} rx={12}
            fill="none" stroke="#8b5cf6" strokeWidth={3} />
        )}

        <g onClick={e => { e.stopPropagation(); onSelect(node.id); }}
          onContextMenu={e => { if (onContextMenu) { e.preventDefault(); e.stopPropagation(); onContextMenu(e, node.id); } }}
          onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); } }}
          style={{ cursor: isPaintMode ? 'pointer' : 'grab' }}
        >
          <rect x={-LW / 2} y={-LH / 2} width={LW} height={LH} rx={8}
            fill="none" stroke={lmSolid} strokeWidth={1.5} />
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + 0.5} width={LW - 1} height={topH} rx={7.5}
            fill={lmFill} opacity={0.85} />
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH - 8} width={LW - 1} height={9}
            fill={lmFill} opacity={0.85} />
          <g transform={`translate(-10, ${-LH / 2 + topH / 2 - 10})`}>
            <svg width={20} height={20} viewBox="0 0 16 16" fill="white" opacity={0.9}>
              {(BP[icon] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>
          <g transform={`translate(${LW / 2 - 20}, ${-LH / 2 + topH / 2 - 7})`} opacity={0.7}>
            <svg width={14} height={14} viewBox="0 0 16 16" fill="white">
              {(BP['link'] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          </g>
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH} width={LW - 1} height={botH}
            fill="var(--ws-lineage-card-bg, #1a1a2e)" />
          <rect x={-LW / 2 + 0.5} y={-LH / 2 + topH} width={LW - 1} height={botH - 0.5}
            fill="var(--ws-lineage-card-bg, #1a1a2e)" rx={0}
            style={{ clipPath: 'inset(0 round 0 0 7px 7px)' }} />
        </g>

        {/* Left: expand ‹ (always) or collapse › (hover only) */}
        {(showLeftExpand || showLeftCollapse) && (
          <g onClick={e => { e.stopPropagation(); onExpandLeft?.(); }}
            style={{ cursor: 'pointer' }}>
            <text x={-LW / 2 + 10} y={-LH / 2 + topH + botH / 2 + 5}
              fontSize={18} fontWeight={700} fontFamily="inherit"
              fill={showLeftCollapse ? 'white' : 'rgba(255,255,255,0.55)'}
            >{showLeftCollapse ? '›' : '‹'}</text>
          </g>
        )}
        <text x={0} y={-LH / 2 + topH + botH / 2 + 5}
          textAnchor="middle" fontSize={12} fontWeight={600}
          fill="white" fontFamily="inherit"
        >{truncLabel}</text>
        {/* Right: expand › (always) or collapse ‹ (hover only) */}
        {(showRightExpand || showRightCollapse) && (
          <g onClick={e => { e.stopPropagation(); onExpandRight?.(); }}
            style={{ cursor: 'pointer' }}>
            <text x={LW / 2 - 16} y={-LH / 2 + topH + botH / 2 + 5}
              fontSize={18} fontWeight={700} fontFamily="inherit"
              fill={showRightCollapse ? 'white' : 'rgba(255,255,255,0.55)'}
            >{showRightCollapse ? '‹' : '›'}</text>
          </g>
        )}
      </g>
    );
  }

  // ── Orphan flag for sync/dataset artifacts ──
  // Set by /api/integrations/[service]/disconnect → orphanSourceArtifacts.
  // For datasets the source of truth is `datasets.status === 'orphaned'`,
  // for syncs it's `project_files.metadata.orphaned === true`. Both are
  // hydrated above into the artifact's metadata so we can read them in
  // a single check here. Color comes from the canonical OrphanIndicator
  // export so the SVG inline icon matches every other orphan badge in
  // the app exactly — no drift possible.
  const isOrphaned =
    (node.type === 'dataset' && node.metadata?.status === 'orphaned') ||
    (node.type === 'sync' && node.metadata?.orphaned === true);

  // ── Single-band card for other artifact types (credential, dataset, etc.) ──
  return (
    <g style={{ transform: `translate(${x}px, ${y}px)`, opacity: groupOpacity }}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    >
      <g onClick={e => { e.stopPropagation(); onSelect(node.id); }}
        onContextMenu={e => { if (onContextMenu) { e.preventDefault(); e.stopPropagation(); onContextMenu(e, node.id); } }}
        onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); onDragStart(e, node.id); } }}
        style={{ cursor: isPaintMode ? 'pointer' : 'grab' }}
      >
        {isSelected && (
          <rect x={-W / 2 - 3} y={-H / 2 - 3} width={W + 6} height={H + 6} rx={10}
            fill="none" stroke="#8b5cf6" strokeWidth={2.5}
          />
        )}
        <rect x={-W / 2 + 1} y={-H / 2 + 2} width={W} height={H} rx={8}
          fill="var(--ws-text, #1d1d1f)" opacity={0.04}
        />
        <rect x={-W / 2} y={-H / 2} width={W} height={H} rx={8}
          fill={cardBg} stroke={cardStroke}
          strokeWidth={isSelected ? 1.5 : 1}
          strokeDasharray={node.type === 'sync' ? '4 3' : undefined}
        />
        <rect x={-W / 2 + 8} y={-H / 2 - 8} width={typeLabel.length * 5.5 + 12} height={14} rx={3}
          fill={pillBg} opacity={0.85}
          stroke="rgba(140,140,140,0.45)" strokeWidth={0.75}
        />
        <text x={-W / 2 + 8 + (typeLabel.length * 5.5 + 12) / 2} y={-H / 2 + 2} textAnchor="middle"
          fontSize={7} fontWeight={700} fill={pillText} fontFamily="inherit" letterSpacing={0.5}
        >{typeLabel}</text>
        <g transform={`translate(${textX}, -8)`}>
          {renderedImageIcon ? (
            <image href={renderedImageIcon} width={16} height={16} preserveAspectRatio="xMidYMid meet" />
          ) : (
            <svg width={16} height={16} viewBox="0 0 16 16" fill={iconColor}>
              {(BP[icon] || BP['cube']).map((d: string, i: number) => <path key={i} d={d} fillRule="evenodd" />)}
            </svg>
          )}
        </g>
        <text x={textX + 22} y={subtitle ? -1 : 4} fontSize={11.5} fontWeight={600}
          fill={nameColor} fontFamily="inherit"
        >{node.name.length > 16 ? node.name.substring(0, 16) + '…' : node.name}</text>
        {subtitle && (
          <text x={textX + 22} y={13} fontSize={9} fill={subtitleColor} fontFamily="inherit" fontWeight={500}>
            {subtitle}
          </text>
        )}
        {/* Orphan indicator — small BP warning-sign in the top-right of the
            card, only on dataset/sync artifacts that lost their source.
            Pure SVG (no <foreignObject>) so it scales with the canvas zoom
            and exports cleanly. */}
        {isOrphaned && (
          <g transform={`translate(${W / 2 - 18}, ${-H / 2 + 4})`}>
            <title>Orphaned — source has been removed.</title>
            <svg width={12} height={12} viewBox="0 0 16 16" fill={ORPHAN_ORANGE}>
              {(BP['warning-sign'] || []).map((d: string, i: number) => (
                <path key={i} d={d} fillRule="evenodd" />
              ))}
            </svg>
          </g>
        )}
      </g>

      {/* Left: expand ‹ (always) or collapse › (hover only) */}
      {(showLeftExpand || showLeftCollapse) && (
        <g onClick={e => { e.stopPropagation(); onExpandLeft?.(); }}
          style={{ cursor: 'pointer' }}>
          <rect x={-W / 2} y={-H / 2} width={chevW} height={H} rx={0} fill="transparent" />
          <text x={-W / 2 + 7} y={4}
            fontSize={16} fontWeight={700} fontFamily="inherit"
            fill={painted ? (showLeftCollapse ? 'white' : 'rgba(255,255,255,0.55)') : (showLeftCollapse ? typeAccent : 'var(--ws-text-tertiary, #8b949e)')}
          >{showLeftCollapse ? '›' : '‹'}</text>
        </g>
      )}

      {/* Right: expand › (always) or collapse ‹ (hover only) */}
      {(showRightExpand || showRightCollapse) && (
        <g onClick={e => { e.stopPropagation(); onExpandRight?.(); }}
          style={{ cursor: 'pointer' }}>
          <rect x={W / 2 - chevW} y={-H / 2} width={chevW} height={H} rx={0} fill="transparent" />
          <text x={W / 2 - 14} y={4}
            fontSize={16} fontWeight={700} fontFamily="inherit"
            fill={painted ? (showRightCollapse ? 'white' : 'rgba(255,255,255,0.55)') : (showRightCollapse ? typeAccent : 'var(--ws-text-tertiary, #8b949e)')}
          >{showRightCollapse ? '‹' : '›'}</text>
        </g>
      )}
    </g>
  );
}

// ── Lineage edge (different style from object link edges) ──

// Uniform lineage edge color — all artifacts are equal citizens
const LINEAGE_EDGE_COLOR = 'rgba(71,85,105,0.8)'; // robust slate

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

function LineageEdgeElement({ edge, sourceNode, targetNode, isGraphNode, dimmed, highlighted }: { edge: LineageEdge; sourceNode: LineageNode; targetNode: LineageNode; isGraphNode?: 'source' | 'target' | null; dimmed?: boolean; highlighted?: boolean }) {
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

  const [sx, sy] = rectEdgePoint(srcCx, srcCy, srcHW, srcHH, tgtCx, tgtCy);
  const [tx, ty] = rectEdgePoint(tgtCx, tgtCy, tgtHW, tgtHH, srcCx, srcCy);

  const edgeColor = highlighted ? '#8b5cf6' : dimmed ? 'rgba(180,180,190,0.2)' : LINEAGE_EDGE_COLOR;

  // Arrowhead — proportional to edge stroke for a robust, clean look
  const angle = Math.atan2(ty - sy, tx - sx);
  const al = 11;
  const aw = 0.35; // half-angle in radians (~20°)
  const ax1 = tx - al * Math.cos(angle - aw), ay1 = ty - al * Math.sin(angle - aw);
  const ax2 = tx - al * Math.cos(angle + aw), ay2 = ty - al * Math.sin(angle + aw);

  return (
    <g>
      <line x1={sx} y1={sy} x2={tx} y2={ty} stroke={edgeColor} strokeWidth={2.4} />
      <polygon points={`${tx},${ty} ${ax1},${ay1} ${ax2},${ay2}`} fill={edgeColor} />
    </g>
  );
}

// ── Lineage DAG layout ──


// NodeContextMenu — extracted to ./NodeContextMenu.tsx
// SelectionPanel + sidebar — extracted to ./GraphSidebar.tsx

// ─────────────────────────────────────────────────────────────────
// GRAPH EDITOR — Main (v8)
// ───────────────────────────────────────────────���─────────────────

export default function GraphEditor({ graph, userId, onBack, onSave, onMaterialize, linkBuilderMode, linkBuilderSourceNode, fileId, onOpenInFiles, scheduleSeed, openScheduleId, ephemeral, onSavedAsArtifact, createSeed }: Props) {
  const [graphName, setGraphName] = useState(graph.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [lineageSidebarOpen, setLineageSidebarOpen] = useState(false);
  // Schedules tool sidebar — shares the right-side slot with Lineage, so the
  // two are mutually exclusive (opening one closes the other).
  const [schedulesSidebarOpen, setSchedulesSidebarOpen] = useState(false);
  // Schedule configuration session: scheduleConfiguring is true while the
  // "New schedule" form is open; scheduleAssignments maps a canvas node id →
  // its role (target/trigger/excluded). While configuring, node colors come
  // from these roles instead of color groups (see getColorOverride). SSOT lives
  // here so the canvas, the role popover, the legend and the sidebar all share
  // one source — mirrors the colorGroups lift. See lib/schedules.
  const [scheduleConfiguring, setScheduleConfiguring] = useState(false);
  const [scheduleAssignments, setScheduleAssignments] = useState<Map<string, ScheduleAssignment>>(new Map());
  // Full ('selected') vs Connecting build, and "Exclude some resources" — lifted
  // here so the canvas role popover + sidebar stay in sync (the popover offers
  // Input only in a connecting build, Exclude only when excludeSome is on).
  const [scheduleBuildType, setScheduleBuildType] = useState<'selected' | 'connecting'>('selected');
  const [scheduleExcludeSome, setScheduleExcludeSome] = useState(false);
  // Raw relation_index ({edges, nodes}) stashed from the fetch — used to detect
  // schedule resources (build set + roles) that aren't expanded on the canvas.
  const [relationRaw, setRelationRaw] = useState<{ edges: any[]; nodes: any[] }>({ edges: [], nodes: [] });
  const [rightTab, setRightTab] = useState<RightTab | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  const [nodes, setNodes] = useState<GraphNode[]>(graph.graph_data?.nodes || []);
  const [edges, setEdges] = useState<GraphEdge[]>(graph.graph_data?.edges || []);

  // ── Ephemeral scratch → saved artifact (the Map pattern) ──
  // While ephemeral, the canvas lives only in memory: autosave is suppressed and
  // nothing hits the DB until the user clicks "Save new…". On save the scratch is
  // adopted IN PLACE (no remount) — autoSaveGraphId, localFileId, name and the
  // ephemeral flag all flip together, and autosave takes over from there.
  const [isEphemeral, setIsEphemeral] = useState(!!ephemeral);
  const ephemeralRef = useRef(isEphemeral); ephemeralRef.current = isEphemeral;
  const [showSaveModal, setShowSaveModal] = useState(false);
  // Effective project_files id: starts from the prop, updated on Save-new. The
  // prop resolves async for deep-opened graphs, so sync it in until we own one.
  const [localFileId, setLocalFileId] = useState<string | null>(fileId ?? null);
  useEffect(() => { if (fileId && !localFileId) setLocalFileId(fileId); }, [fileId, localFileId]);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  // Multi-selection set produced by artifact expansion (children auto-selected).
  // Hoisted up here so handleLayout / flowEdges memo (defined further down)
  // can read it from the closure without TDZ errors.
  const [expandSelectionIds, setExpandSelectionIds] = useState<Set<string> | null>(null);
  // Single-click lineage selection. Hoisted for the same TDZ reason —
  // flowEdges memo needs it to mirror the renderer's purple-edge rule.
  const [selectedLineageId, setSelectedLineageId] = useState<string | null>(null);
  // Seed (from "Add schedule" on a table_export overview): open Schedules into the
  // New-schedule form with the seeded artifact selected, ready to mark as target.
  const scheduleSeedDone = useRef(false);
  useEffect(() => {
    if (!scheduleSeed?.artifactId || scheduleSeedDone.current) return;
    scheduleSeedDone.current = true;
    setLineageSidebarOpen(false);
    setSchedulesSidebarOpen(true);
    setSelectedLineageId(`la-${scheduleSeed.artifactId}`);
  }, [scheduleSeed?.artifactId]);
  // Deep-link from a schedule card/recent: open the Schedules sidebar so it can
  // surface the requested schedule's overview (SchedulesSidebar consumes the id).
  const openScheduleDone = useRef(false);
  useEffect(() => {
    if (!openScheduleId || openScheduleDone.current) return;
    openScheduleDone.current = true;
    setLineageSidebarOpen(false);
    setSchedulesSidebarOpen(true);
  }, [openScheduleId]);
  // Flow visualization toggle (animated particles flowing along lineage edges).
  // Pure visual layer — no business logic touched.
  const [flowActive, setFlowActive] = useState(false);
  const toggleFlow = useCallback(() => setFlowActive(p => !p), []);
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
  // Layout animation timer (d3-timer). Stored in a ref so a new layout
  // request cleanly cancels any in-flight tween.
  const layoutAnimRef = useRef<Timer | null>(null);
  useEffect(() => () => { layoutAnimRef.current?.stop(); }, []);

  // Annotation layer (text, shapes, arrows, freehand)
  const ann = useAnnotationLayer({ viewOffset, zoom, canvasRef, initial: graph.graph_data?.annotations });
  const initialLayoutApplied = useRef(false);

  // ── Flow visualization: derived endpoints for the lineage edges ──
  // Computes the *visible* sx/sy/tx/ty of every lineage edge using the same
  // rectEdgePoint geometry as LineageEdgeElement, so the particle stream
  // sits exactly on top of the line. Returns [] when Flow is off, so the
  // host pays nothing while the layer is disabled.
  //
  // Selection gating mirrors the renderer's "purple edge" rule (same source
  // of truth as line ~2340 below): when nothing is selected → flow on every
  // edge; when an artifact is selected (single click → selectedLineageId,
  // or expansion → expandSelectionIds), flow only over the edges that touch
  // the selection — i.e., the exact set the renderer paints in purple.
  const flowEdges = useMemo<FlowEdge[]>(() => {
    if (!flowActive) return [];
    if (lineageEdges.length === 0) return [];
    const activeSelection = expandSelectionIds || (selectedLineageId ? new Set([selectedLineageId]) : null);
    const selectionGated = !!(activeSelection && activeSelection.size > 0);
    const lineageNodeMap = new Map(lineageNodes.map(n => [n.id, n]));
    const nodeMapForAnchor = new Map<string, GraphNode>();
    nodes.forEach(n => nodeMapForAnchor.set(n.id, n));
    const anchor = lineageForNodeId ? nodeMapForAnchor.get(lineageForNodeId) : null;
    const seen = new Set<string>();
    const out: FlowEdge[] = [];
    for (const e of lineageEdges) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      // Selection-gated mode: only edges touching the active selection flow.
      if (selectionGated && !(activeSelection!.has(e.sourceId) || activeSelection!.has(e.targetId))) continue;
      let src = lineageNodeMap.get(e.sourceId);
      let tgt = lineageNodeMap.get(e.targetId);
      let srcIsGraph = false, tgtIsGraph = false;
      if (!tgt && e.targetId === lineageForNodeId && anchor) {
        tgt = { id: e.targetId, type: 'object_type', name: '', metadata: {}, depth: 0, x: anchor.x, y: anchor.y + 30 };
        tgtIsGraph = true;
      }
      if (!src && e.sourceId === lineageForNodeId && anchor) {
        src = { id: e.sourceId, type: 'object_type', name: '', metadata: {}, depth: 0, x: anchor.x, y: anchor.y + 30 };
        srcIsGraph = true;
      }
      if (!src || !tgt) continue;
      const srcCx = src.x ?? 0, srcCy = src.y ?? 0;
      const tgtCx = tgt.x ?? 0, tgtCy = tgt.y ?? 0;
      const srcHW = srcIsGraph ? 100 : 90;
      const srcHH = srcIsGraph ? 30 : 22;
      const tgtHW = tgtIsGraph ? 100 : 90;
      const tgtHH = tgtIsGraph ? 30 : 22;
      const GAP = 4;
      const [sx, sy] = rectEdgePoint(srcCx, srcCy, srcHW + GAP, srcHH + GAP, tgtCx, tgtCy);
      const [tx, ty] = rectEdgePoint(tgtCx, tgtCy, tgtHW + GAP, tgtHH + GAP, srcCx, srcCy);
      // Inherit color from the source artifact's paint group
      const srcColorKey = `lineage-${e.sourceId}`;
      let edgeColor: string | undefined;
      for (const g of colorGroups) {
        if (g.nodeIds.includes(srcColorKey)) { edgeColor = g.color; break; }
      }
      out.push({ id: e.id, sx, sy, tx, ty, color: edgeColor });
    }
    return out;
  }, [flowActive, lineageEdges, lineageNodes, lineageForNodeId, nodes, expandSelectionIds, selectedLineageId, colorGroups]);

  const selectedNode = nodes.find(n => n.id === selectedNodeId) || null;

  // Auto-pop the Selection tab whenever something becomes selected — applies
  // uniformly to legacy GraphNodes (via selectedNodeId) AND lineage artifacts
  // (via selectedLineageId). Same elegant invariant for both surfaces.
  useEffect(() => {
    if (selectedNodeId || selectedLineageId) setSidebarTab('selection');
  }, [selectedNodeId, selectedLineageId]);

  // ── Mutual exclusion between the two selection surfaces ──
  // GraphNode selection (selectedNodeId) and lineage artifact selection
  // (selectedLineageId) live in two separate states, but they must NEVER both
  // be set at the same time — otherwise GraphSidebar's render order picks the
  // node panel and the user clicks an artifact but sees the previous node's
  // inspector. Two tiny effects enforce the invariant: setting one clears the
  // other. The `if (truthy)` guards prevent feedback loops because clearing
  // an already-null state is a React no-op (skips re-render).
  useEffect(() => {
    if (selectedNodeId) setSelectedLineageId(null);
  }, [selectedNodeId]);
  useEffect(() => {
    if (selectedLineageId) setSelectedNodeId(null);
  }, [selectedLineageId]);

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
      const rect = canvas.getBoundingClientRect(); const sidebarWidth = sidebarCollapsed ? 20 : 360; const availW = rect.width - sidebarWidth;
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

  // Snapshot the live canvas into a graph_data payload — shared by autosave and
  // the Save-new modal, so a freshly-saved artifact captures exactly what's on
  // screen.
  const buildGraphData = useCallback(() => {
    const lineageState = lineageNodes.length > 0 ? { forNodeId: lineageForNodeId, widgetNodeId: lineageWidgetNodeId, nodes: lineageNodes, edges: lineageEdges } : undefined;
    return { nodes, edges, viewport: { x: viewOffset.x, y: viewOffset.y, zoom }, colorGroups, annotations: ann.items.length > 0 ? ann.items : undefined, lineageState };
  }, [nodes, edges, viewOffset, zoom, colorGroups, ann.items, lineageNodes, lineageEdges, lineageForNodeId, lineageWidgetNodeId]);

  const doAutoSave = useCallback(async () => {
    if (ephemeralRef.current) return; // scratch canvas: never touch the DB until "Save new…"
    const graphDataPayload = buildGraphData();
    const gid = autoSaveGraphId.current;

    // Only auto-save if graph has a real (non-temp) id
    if (!gid || gid.startsWith('temp-')) {
      // First save: create graph in DB
      try {
        setAutoSaveStatus('saving');
        const res = await fetch('/api/node/graphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: graphName, graph_data: graphDataPayload }),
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
          body: JSON.stringify({ id: gid, updates: { name: graphName, graph_data: graphDataPayload } }),
        });
        if (res.ok) {
          onSave({ ...graph, id: gid, name: graphName, graph_data: graphDataPayload });
          setAutoSaveStatus('saved');
        } else { setAutoSaveStatus('error'); }
      } catch { setAutoSaveStatus('error'); }
    }
    // Reset status after 2s
    setTimeout(() => setAutoSaveStatus(prev => prev === 'saved' || prev === 'error' ? 'idle' : prev), 2000);
  }, [buildGraphData, graphName, graph, onSave]);

  // Trigger autosave 1.5s after any change to nodes, edges, or graphName
  useEffect(() => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    if (ephemeralRef.current) return; // scratch canvas: no autosave until "Save new…"
    // Skip initial render / empty state
    if (nodes.length === 0 && edges.length === 0 && lineageNodes.length === 0) return;
    autoSaveTimer.current = setTimeout(() => { doAutoSave(); }, 1500);
    return () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current); };
  }, [nodes, edges, graphName, colorGroups, ann.items, lineageNodes]); // eslint-disable-line react-hooks/exhaustive-deps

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
    // Subset mode kicks in when the user has 3+ artifacts auto-selected via
    // lineage expansion. Those nodes live in `lineageNodes`, NOT `nodes`, so
    // the subset path must read/write the lineage state.
    const subsetIds = (expandSelectionIds && expandSelectionIds.size >= LAYOUT_MIN_SELECTION)
      ? expandSelectionIds
      : null;

    if (!subsetIds) {
      // Legacy full-graph path: instant snap on the canvas nodes.
      if (nodes.length === 0) return;
      const cx = 400, cy = 300;
      const laid = applyLayout(type, nodes, edges, cx, cy);
      setNodes(laid);
      return;
    }

    // ── Subset path on lineageNodes: animate only the selected ones ──
    const subsetLineage = lineageNodes.filter(n => subsetIds.has(n.id));
    // eslint-disable-next-line no-console
    console.log('[handleLayout]', { type, requested: subsetIds.size, found: subsetLineage.length, totalLineage: lineageNodes.length });
    if (subsetLineage.length === 0) {
      toast.error('Layout: selected artifacts not found in lineage state');
      return;
    }

    // Centroid keeps the cluster anchored in place — no scroll jump.
    const cx = subsetLineage.reduce((s, n) => s + (n.x ?? 0), 0) / subsetLineage.length;
    const cy = subsetLineage.reduce((s, n) => s + (n.y ?? 0), 0) / subsetLineage.length;

    // Adapt LineageNode/LineageEdge → GraphNode/GraphEdge shape so the existing
    // applyLayout engine (which expects GraphNode/GraphEdge) can be reused
    // without duplicating the layout math. We only need x/y/id for the maths.
    const adaptedNodes = subsetLineage.map(n => ({
      ...n,
      x: n.x ?? cx,
      y: n.y ?? cy,
    })) as unknown as GraphNode[];
    const adaptedEdges = lineageEdges
      .filter(e => subsetIds.has(e.sourceId) && subsetIds.has(e.targetId))
      .map(e => ({
        id: e.id,
        sourceNodeId: e.sourceId,
        targetNodeId: e.targetId,
      })) as unknown as GraphEdge[];

    const laidSubset = applyLayout(type, adaptedNodes, adaptedEdges, cx, cy);
    const targets = new Map<string, { x: number; y: number }>(
      laidSubset.map(n => [n.id, { x: n.x, y: n.y }])
    );
    const starts = new Map<string, { x: number; y: number }>(
      subsetLineage.map(n => [n.id, { x: n.x ?? cx, y: n.y ?? cy }])
    );

    // Tween with d3-timer + cubic-in-out. Cancels any in-flight layout tween.
    layoutAnimRef.current?.stop();
    const DURATION = 520;
    layoutAnimRef.current = timer((elapsed) => {
      const t = Math.min(1, elapsed / DURATION);
      const e = easeCubicInOut(t);
      setLineageNodes(prev => prev.map(n => {
        const s = starts.get(n.id);
        const tg = targets.get(n.id);
        if (!s || !tg) return n;
        return { ...n, x: s.x + (tg.x - s.x) * e, y: s.y + (tg.y - s.y) * e };
      }));
      if (t >= 1) {
        layoutAnimRef.current?.stop();
        layoutAnimRef.current = null;
      }
    });
    return;
  }, [nodes, edges, lineageNodes, lineageEdges, expandSelectionIds]);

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
      const linkPromises = objectIds.map(objId => fetch(`/api/model/objects/links?objectId=${objId}`).then(r => r.ok ? r.json() : { links: [], pendingLinks: [] }).catch(() => ({ links: [], pendingLinks: [] })));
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

  /** Global relation graph: for any entity ID, get all connected entity IDs + their types + direction.
   *  Bidirectional — both directions stored for instant lookup from either side.
   *  direction: 'downstream' = this entity is a parent of the related entity
   *             'upstream'   = this entity is a child of the related entity */
  const relationCacheRef = useRef<{
    graph: Map<string, Set<{ id: string; type: string; rel: string; direction: 'upstream' | 'downstream' }>>;
  } | null>(null);

  const buildRelationCache = useCallback((j: any) => {
    const graph = new Map<string, Set<{ id: string; type: string; rel: string; direction: 'upstream' | 'downstream' }>>();
    const addEdge = (fromId: string, toId: string, toType: string, rel: string, direction: 'upstream' | 'downstream') => {
      if (!graph.has(fromId)) graph.set(fromId, new Set());
      graph.get(fromId)!.add({ id: toId, type: toType, rel, direction });
    };

    // Universal edges from API — from is upstream (parent), to is downstream (child)
    for (const e of (j.edges || [])) {
      addEdge(e.from, e.to, e.toType, e.rel, 'downstream');   // from's perspective: child is downstream
      addEdge(e.to, e.from, e.fromType, e.rel, 'upstream');    // to's perspective: parent is upstream
    }

    // Backward compat: also process old format if edges not present
    if (!(j.edges?.length)) {
      for (const r of (j.datasetCredentials || [])) {
        addEdge(r.credentialId, r.datasetId, 'dataset', 'sources', 'downstream');
        addEdge(r.datasetId, r.credentialId, 'credential', 'sources', 'upstream');
      }
      for (const r of (j.datasetObjectTypes || [])) {
        addEdge(r.datasetId, r.objectTypeId, 'object_type', 'backs', 'downstream');
        addEdge(r.objectTypeId, r.datasetId, 'dataset', 'backs', 'upstream');
      }
    }

    const cache = { graph };
    relationCacheRef.current = cache;
    setRelationRaw({ edges: j.edges || [], nodes: j.nodes || [] });
    return cache;
  }, []);

  const fetchRelationCache = useCallback(async () => {
    if (relationCacheRef.current) return relationCacheRef.current;
    const r = await fetch(`/api/data-lineage?scope=relation_index`);
    const j = r.ok ? await r.json() : { datasetCredentials: [], datasetObjectTypes: [] };
    return buildRelationCache(j);
  }, [userId, buildRelationCache]);

  // Pre-load on mount, when sidebar opens, or when artifacts exist
  useEffect(() => {
    if (relationCacheRef.current) return;
    if (lineageSidebarOpen || lineageNodes.length > 0 || scheduleConfiguring) {
      fetchRelationCache();
    }
  }, [lineageSidebarOpen, lineageNodes.length, scheduleConfiguring, fetchRelationCache]);

  /** Verify which directions an artifact actually has data for. Sets _hasLeft/_hasRight in metadata.
   *  Respects the 1-hop type filter so chevrons only show for valid next-hop types. */
  const probeDirections = useCallback(async (nodeId: string, nodeType: string, srcId: string, knownLeft?: boolean, knownRight?: boolean) => {
    const result: Record<string, boolean> = {};
    if (knownLeft != null) result._hasLeft = knownLeft;
    if (knownRight != null) result._hasRight = knownRight;
    try {
      const cache = relationCacheRef.current || await fetchRelationCache();
      if (cache) {
        const rels = cache.graph.get(srcId);
        if (rels) {
          const upTypes = ONE_HOP_UP[nodeType];
          const downTypes = ONE_HOP_DOWN[nodeType];
          if (knownLeft == null) result._hasLeft = [...rels].some(r => r.direction === 'upstream' && (!upTypes || upTypes.has(r.type)));
          if (knownRight == null) result._hasRight = [...rels].some(r => r.direction === 'downstream' && (!downTypes || downTypes.has(r.type)));
        } else {
          if (knownLeft == null) result._hasLeft = false;
          if (knownRight == null) result._hasRight = false;
        }
      }
    } catch {}
    // Metadata-based fallback: some types carry their parent reference
    // directly in metadata, so we can infer upstream even when the
    // relation_index cache doesn't have the edge yet.
    if (result._hasLeft === false) {
      // Use ref to avoid stale closure — probeDirections is often called
      // right after setLineageNodes, before the new state has committed.
      const node = lineageNodesRef.current.find(n => n.id === nodeId);
      const meta = node?.metadata;
      if (meta) {
        if (nodeType === 'trained_model' && meta.training_run_id) result._hasLeft = true;
        else if (nodeType === 'training_run' && Array.isArray(meta.data_sources) && meta.data_sources.length > 0) result._hasLeft = true;
        else if (nodeType === 'graph' && meta.credential_id) result._hasLeft = true;
      }
    }
    if (Object.keys(result).length > 0) {
      setLineageNodes(prev => prev.map(n => n.id === nodeId ? { ...n, metadata: { ...n.metadata, ...result } } : n));
    }
  }, [fetchRelationCache]);

  /**
   * Global edge reconciliation: if two related nodes BOTH exist on canvas,
   * the edge between them MUST exist. Period. Called after any node mutation.
   */
  const reconcileEdges = useCallback(() => {
    const cache = relationCacheRef.current;
    if (!cache) return;
    const currentNodes = lineageNodesRef.current.filter(n => n.id.startsWith('la-'));
    if (currentNodes.length < 2) return;

    // srcId → nodeId lookup
    const srcToNode = new Map<string, string>();
    for (const n of currentNodes) {
      srcToNode.set(n.metadata?._sourceItemId || n.id.replace('la-', ''), n.id);
    }

    const needed: LineageEdge[] = [];
    const seenEdgeIds = new Set<string>();

    for (const n of currentNodes) {
      const srcId = n.metadata?._sourceItemId || n.id.replace('la-', '');
      const rels = cache.graph.get(srcId);
      if (!rels) continue;
      for (const r of rels) {
        const otherNodeId = srcToNode.get(r.id);
        if (!otherNodeId || otherNodeId === n.id) continue;
        const edgeId = `e-${[n.id, otherNodeId].sort().join('-')}`;
        if (seenEdgeIds.has(edgeId)) continue;
        seenEdgeIds.add(edgeId);
        const sourceId = r.direction === 'downstream' ? n.id : otherNodeId;
        const targetId = r.direction === 'downstream' ? otherNodeId : n.id;
        needed.push({ id: edgeId, sourceId, targetId, type: r.rel });
      }
    }

    if (needed.length > 0) {
      setLineageEdges(prev => {
        const ids = new Set(prev.map(e => e.id));
        const fresh = needed.filter(e => !ids.has(e.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    }
  }, []);

  // ── Edge reconciliation: whenever lineage nodes change, ensure all related pairs have edges ──
  useEffect(() => {
    if (lineageNodes.length < 2 || !relationCacheRef.current) return;
    reconcileEdges();
  }, [lineageNodes, reconcileEdges]);

  /**
   * Node-style expand/collapse for a sidebar artifact.
   *
   * Toggle logic uses explicit state (artifactExpandedStateRef), NOT edge presence.
   * This avoids the bug where a partial re-connection (e.g. 1 out of 10 edges)
   * tricks the toggle into collapsing when the user wants to expand.
   *
   * EXPAND:  fetch 1-hop candidates from cache → create missing nodes + ALL edges.
   * COLLAPSE: remove direct neighbor node(s) in that direction + their edges.
   *           Siblings at the same level stay on canvas as visual orphans.
   */
  const expandArtifact = useCallback(async (artifactId: string, direction: 'left' | 'right') => {
    const guardKey = `${artifactId}:${direction}`;
    if (artifactExpandedRef.current.has(guardKey)) return;
    artifactExpandedRef.current.add(guardKey);

    const artifact = lineageNodesRef.current.find(n => n.id === artifactId);
    if (!artifact) { artifactExpandedRef.current.delete(guardKey); return; }

    // ── Toggle decision: use explicit state, not edge heuristic ──
    const artState = artifactExpandedStateRef.current.get(artifactId);
    const isExpanded = artState?.[direction === 'left' ? 'left' : 'right'] || false;

    // ════════════════════════════════════════════════════════════════
    // COLLAPSE — remove neighbor level, siblings stay as orphans
    // ════════════════════════════════════════════════════════════════
    if (isExpanded) {
      const currentEdges = lineageEdgesRef.current || [];

      // 1. Recursive walk: collect ALL layers in this direction
      const edgesToRemove = new Set<string>();
      const toRemove = new Set<string>();
      const queue = [artifactId];
      const visited = new Set<string>([artifactId]);
      while (queue.length > 0) {
        const nid = queue.shift()!;
        for (const e of currentEdges) {
          const isInDir = direction === 'right'
            ? e.sourceId === nid
            : e.targetId === nid;
          if (!isInDir) continue;
          edgesToRemove.add(e.id);
          const neighborId = e.sourceId === nid ? e.targetId : e.sourceId;
          if (neighborId.startsWith('la-') && !visited.has(neighborId)) {
            visited.add(neighborId);
            toRemove.add(neighborId);
            queue.push(neighborId);
          }
        }
      }

      // 2. Also remove edges that touch removed nodes (they're leaving the canvas)
      //    but do NOT sweep unrelated orphans — nodes placed independently should
      //    survive even if they temporarily lose all connections.
      for (const e of currentEdges) {
        if (!edgesToRemove.has(e.id) && (toRemove.has(e.sourceId) || toRemove.has(e.targetId))) {
          edgesToRemove.add(e.id);
        }
      }

      // 3. Animate collapse + remove
      const cx = artifact.x || 0, cy = artifact.y || 0;
      if (toRemove.size > 0) {
        const startPos = new Map<string, { x: number; y: number }>();
        for (const n of lineageNodesRef.current) {
          if (toRemove.has(n.id)) startPos.set(n.id, { x: n.x || 0, y: n.y || 0 });
        }
        const DURATION = 300, t0 = performance.now();
        const ease = (t: number) => t * (2 - t);
        const step = (now: number) => {
          const t = Math.min((now - t0) / DURATION, 1), e = ease(t);
          setLineageNodes(prev => prev.map(n => {
            const sp = startPos.get(n.id);
            return sp ? { ...n, x: sp.x + (cx - sp.x) * e, y: sp.y + (cy - sp.y) * e } : n;
          }));
          if (t < 1) { requestAnimationFrame(step); }
          else {
            setLineageEdges(prev => prev.filter(e2 => !edgesToRemove.has(e2.id)));
            setLineageNodes(p => p.filter(n => !toRemove.has(n.id)));
            setArtifactExpanded(p => { const m = new Map(p); for (const rid of toRemove) m.delete(rid); return m; });
          }
        };
        requestAnimationFrame(step);
      } else {
        setLineageEdges(prev => prev.filter(e2 => !edgesToRemove.has(e2.id)));
      }

      setArtifactExpanded(prev => {
        const m = new Map(prev);
        const cur = m.get(artifactId) || { left: false, right: false };
        m.set(artifactId, { ...cur, [direction]: false });
        return m;
      });
      artifactExpandedRef.current.delete(guardKey);
      return;
    }

    // ════════════════════════════════════════════════════════════════
    // EXPAND — 1-hop candidates, create missing nodes, ALL edges
    // ════════════════════════════════════════════════════════════════
    setArtifactLoading(prev => new Set(prev).add(`${artifactId}-${direction}`));

    try {
      const srcItemId = artifact.metadata?._sourceItemId || artifact.id.replace('la-', '');
      const cache = relationCacheRef.current || await fetchRelationCache();

      // 1. Candidates from cache — filtered by 1-hop type guard
      const targetDir = direction === 'right' ? 'downstream' : 'upstream';
      const validTypes = direction === 'right' ? ONE_HOP_DOWN[artifact.type] : ONE_HOP_UP[artifact.type];
      const candidateIds: { id: string; type: string; rel: string }[] = [];
      if (cache) {
        const rels = cache.graph.get(srcItemId);
        if (rels) {
          const seen = new Set<string>();
          for (const r of rels) {
            if (r.direction === targetDir && !seen.has(r.id) && (!validTypes || validTypes.has(r.type))) {
              seen.add(r.id);
              candidateIds.push(r);
            }
          }
        }
      }

      // Metadata-based fallback: if cache has no edges for this artifact but
      // the metadata carries a direct parent reference, synthesize a candidate.
      if (candidateIds.length === 0 && direction === 'left') {
        const meta = artifact.metadata;
        if (artifact.type === 'trained_model' && meta?.training_run_id) {
          candidateIds.push({ id: meta.training_run_id as string, type: 'training_run', rel: 'produces' });
        } else if (artifact.type === 'training_run' && Array.isArray(meta?.data_sources)) {
          for (const ds of meta.data_sources as { id: string }[]) {
            if (ds.id) candidateIds.push({ id: ds.id, type: 'dataset', rel: 'feeds' });
          }
        } else if (artifact.type === 'graph' && meta?.credential_id) {
          candidateIds.push({ id: meta.credential_id as string, type: 'credential', rel: 'feeds' });
        }
      }

      if (candidateIds.length === 0) {
        const key = direction === 'right' ? '_hasRight' : '_hasLeft';
        setLineageNodes(prev => prev.map(n => n.id === artifactId ? { ...n, metadata: { ...n.metadata, [key]: false } } : n));
        return;
      }

      // 2. Fetch metadata for items not yet on canvas
      const existingOnCanvas = new Map(lineageNodesRef.current.map(n => [n.metadata?._sourceItemId || n.id.replace('la-', ''), n]));
      const needDetails = candidateIds.filter(c => !existingOnCanvas.has(c.id));
      const detailMap = new Map<string, { name: string; metadata: Record<string, any> }>();

      if (needDetails.length > 0) {
        const byType = new Map<string, string[]>();
        for (const c of needDetails) { if (!byType.has(c.type)) byType.set(c.type, []); byType.get(c.type)!.push(c.id); }
        const fetches: Promise<void>[] = [];
        if (byType.has('dataset')) {
          fetches.push(fetch(`/api/datasets?limit=500`).then(r => r.ok ? r.json() : { datasets: [] }).then(j => {
            const ids = new Set(byType.get('dataset'));
            for (const ds of (j.datasets || [])) { if (ids?.has(ds.id)) detailMap.set(ds.id, { name: ds.display_name || ds.name, metadata: { service: ds.service, rowCount: ds.row_count, columnCount: ds.column_count, credential_id: ds.credential_id, status: ds.status, _sourceItemId: ds.id } }); }
          }).catch(() => {}));
        }
        if (byType.has('credential')) {
          fetches.push(fetch('/api/credentials', { }).then(r => r.ok ? r.json() : { data: [] }).then(j => {
            const ids = new Set(byType.get('credential'));
            for (const c of (j.data || [])) { if (ids?.has(c.id)) detailMap.set(c.id, { name: c.service_type, metadata: { service_type: c.service_type, _sourceItemId: c.id } }); }
          }).catch(() => {}));
        }
        if (byType.has('object_type')) {
          fetches.push(fetch(`/api/model?`).then(r => r.ok ? r.json() : { objectTypes: [] }).then(j => {
            const ids = new Set(byType.get('object_type'));
            for (const ot of (j.objectTypes || [])) { if (ids?.has(ot.id)) detailMap.set(ot.id, { name: ot.name, metadata: { objectTypeId: ot.id, color: ot.color, icon: ot.icon, _sourceItemId: ot.id } }); }
          }).catch(() => {}));
        }
        if (byType.has('link_type')) {
          fetches.push(fetch(`/api/model?&scope=all_link_types`).then(r => r.ok ? r.json() : { linkTypes: [] }).then(j => {
            const ids = new Set(byType.get('link_type'));
            for (const lt of (j.linkTypes || [])) { if (ids?.has(lt.id)) detailMap.set(lt.id, { name: lt.display_name || lt.name, metadata: { _sourceItemId: lt.id } }); }
          }).catch(() => {}));
        }
        if (byType.has('action_type')) {
          fetches.push(fetch('/api/actiontypes').then(r => r.ok ? r.json() : { actionTypes: [] }).then(j => {
            const ids = new Set(byType.get('action_type'));
            for (const at of (j.actionTypes || [])) {
              if (ids?.has(at.id)) {
                detailMap.set(at.id, {
                  name: at.name,
                  metadata: {
                    kind: at.kind,
                    operation: at.operation,
                    contract: at.contract,
                    status: at.status,
                    icon: at.icon || 'take-action',
                    color: at.color || '#5c7080',
                    target_object_type_id: at.target_object_type?.id ?? null,
                    target_link_type_id: at.target_link_type?.id ?? null,
                    _sourceItemId: at.id,
                  },
                });
              }
            }
          }).catch(() => {}));
        }
        // Camino Z: `sync` is a project_files row, hydrated via files_by_ids
        // alongside the other project_files-based artifact types.
        const fileTypes = ['training_run', 'trained_model', 'notebook', 'sync', 'media_set', 'unstructured_dataset', 'table_export'];
        const fileIds = fileTypes.flatMap(t => byType.get(t) || []);
        if (fileIds.length > 0) {
          fetches.push(fetch(`/api/projects?userId=${encodeURIComponent(userId)}&scope=files_by_ids&ids=${fileIds.join(',')}`).then(r => r.ok ? r.json() : { files: [] }).then(j => {
            for (const f of (j.files || [])) {
              detailMap.set(f.id, {
                name: f.name,
                metadata: {
                  file_type: f.type,
                  _sourceItemId: f.id,
                  // Generic provider/base_model passthroughs (training_run/trained_model)
                  provider: f.metadata?.provider,
                  base_model: f.metadata?.base_model,
                  // Sync-specific passthroughs so the artifact card and inspector
                  // can render meaningful info without an extra fetch.
                  ...(f.type === 'sync' ? {
                    credentialId: f.metadata?.credentialId,
                    service: f.metadata?.service,
                    selectedTables: f.metadata?.selectedTables,
                    syncCount: Array.isArray(f.metadata?.selectedTables) ? f.metadata.selectedTables.length : undefined,
                    outputFolder: f.metadata?.outputFolder,
                    lastFullSync: f.metadata?.lastFullSync,
                    lastSyncStats: f.metadata?.lastSyncStats,
                    // Surface the orphan flag from project_files.metadata so the
                    // artifact card can render the orange warning indicator.
                    orphaned: f.metadata?.orphaned === true,
                  } : {}),
                },
              });
            }
          }).catch(() => {}));
        }
        await Promise.all(fetches);
      }

      // 3. Build candidates with rel
      const candidates: { id: string; type: LineageNode['type']; name: string; metadata: Record<string, any>; rel: string }[] = [];
      for (const c of candidateIds) {
        const detail = detailMap.get(c.id);
        const existing = existingOnCanvas.get(c.id);
        const name = existing?.name || detail?.name || c.type;
        const meta = existing ? existing.metadata : (detail?.metadata || { _sourceItemId: c.id });
        candidates.push({ id: c.id, type: c.type as LineageNode['type'], name, metadata: meta, rel: c.rel });
      }

      // 4. Create missing nodes + ALL edges (reconnect orphans too)
      const currentNodes = lineageNodesRef.current;
      const existingById = new Map(currentNodes.map(n => [n.id, n]));
      const GAP_X = 260, GAP_Y = 70;
      const parentX = artifact.x || 0, parentY = artifact.y || 0;
      const targetX = parentX + (direction === 'right' ? GAP_X : -GAP_X);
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
          newNodes.push({ id: nodeId, type: c.type, name: c.name, metadata: c.metadata, depth: 0, x: spawnX, y: spawnY });
          targetPositions.push({ id: nodeId, x: targetX, y: targetY });
          slotIndex++;
        }
        const sourceId = direction === 'right' ? artifactId : nodeId;
        const targetId = direction === 'right' ? nodeId : artifactId;
        const edgeId = `e-${[artifactId, nodeId].sort().join('-')}`;
        newEdges.push({ id: edgeId, sourceId, targetId, type: c.rel || 'lineage' });
      }

      // 5. Commit nodes + edges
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

      // 6. Animate new nodes into position
      if (targetPositions.length > 0) {
        const DURATION = 350, t0 = performance.now();
        const tpMap = new Map(targetPositions.map(t => [t.id, t]));
        const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        const step = (now: number) => {
          const t = Math.min((now - t0) / DURATION, 1), e = ease(t);
          setLineageNodes(prev => prev.map(n => { const tp = tpMap.get(n.id); return tp ? { ...n, x: spawnX + (tp.x - spawnX) * e, y: spawnY + (tp.y - spawnY) * e } : n; }));
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }

      // 7. Mark as expanded + auto-select + probe children for chevrons
      setArtifactExpanded(prev => {
        const m = new Map(prev);
        const cur = m.get(artifactId) || { left: false, right: false };
        m.set(artifactId, { ...cur, [direction]: true });
        return m;
      });
      // Auto-select expanded children (not the parent)
      setSelectedLineageId(null);
      setExpandSelectionIds(new Set(newNodes.map(nn => nn.id)));
      for (const nn of newNodes) {
        const nnSrcId = nn.metadata?._sourceItemId || nn.id.replace('la-', '');
        probeDirections(nn.id, nn.type, nnSrcId);
      }

    } catch (err) {
      console.error('[GraphEditor] expandArtifact error:', err);
    } finally {
      setArtifactLoading(prev => { const n = new Set(prev); n.delete(`${artifactId}-${direction}`); return n; });
      artifactExpandedRef.current.delete(guardKey);
    }
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Artifact types render as LineageArtifactElement, not the two-band card
  const ARTIFACT_TYPES = new Set<string>(['data_source', 'dataset', 'file', 'object_type', 'training_run', 'trained_model', 'graph', 'action_type']);

  const handleLineageSelect = useCallback((item: LineageItemSelection) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const isArtifact = ARTIFACT_TYPES.has(item.type);
    const targetZoom = 2.2;

    // ─────────────────────────────────────────────────────────────────
    // CAMINO Z resolution: collapse alias entities to a single canvas node
    //
    //   • A `source` file in project_files IS the credential's representation —
    //     they share the same conceptual entity. We collapse them to the
    //     credential id (passed via meta.source_id from LineageSidebar) so the
    //     same node appears regardless of whether the user pushed it from the
    //     Data Sources category or from the Projects browser.
    //   • A `sync` file in project_files is its own entity — its row id IS
    //     the canvas id. The relation cache indexes it by that id.
    //   • Everything else uses item.id directly.
    // ─────────────────────────────────────────────────────────────────
    const fileType = item.meta?.file_type as string | undefined;
    const isSourceFile = item.type === 'file' && fileType === 'source';
    const canonicalEntityId = isSourceFile
      ? ((item.meta?.source_id as string) || item.id)
      : item.id;

    // ── Ecosystem: if the entity already exists as a LineageNode, select + pan to it ──
    // Idempotency works across BOTH pathways (Data Sources category AND Projects browser)
    // because both resolve to the same canonicalEntityId for source files.
    const existingLineage = lineageNodes.find(n => n.id === `la-${canonicalEntityId}`);
    if (existingLineage) {
      const wx = existingLineage.x ?? 0;
      const wy = existingLineage.y ?? 0;
      setSelectedLineageId(existingLineage.id);
      const sidebarW = sidebarCollapsed ? 20 : 360;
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

    const nodeId = isArtifact ? `la-${canonicalEntityId}` : `lineage-${item.type}-${item.id}-${Date.now()}`;

    if (isArtifact) {
      // Type resolution mirrors the canonical id resolution above:
      //   source file → credential   (same entity, different surface)
      //   sync file   → sync         (its own entity)
      const artifactType: LineageNode['type'] =
          item.type === 'data_source' ? 'credential'
        : item.type === 'dataset' ? 'dataset'
        : item.type === 'object_type' ? 'object_type'
        : item.type === 'action_type' ? 'action_type'
        : item.type === 'training_run' ? 'training_run'
        : item.type === 'trained_model' ? 'trained_model'
        : item.type === 'graph' ? 'graph'
        : isSourceFile ? 'credential'
        : fileType === 'sync' ? 'sync'
        : ((fileType as LineageNode['type']) || 'file');

      const newArtifact: LineageNode = {
        id: nodeId,
        type: artifactType,
        name: item.name,
        metadata: { ...item.meta, icon: item.icon, color: item.color, _sourceItemId: canonicalEntityId },
        depth: 0,
        x: wx,
        y: wy,
      };
      setLineageNodes(prev => [...prev, newArtifact]);
      setSelectedLineageId(nodeId);
      // Probe directions so chevrons appear — edges only created on explicit expand
      probeDirections(nodeId, artifactType, canonicalEntityId);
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
    const sidebarW = sidebarCollapsed ? 20 : 360;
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
        const sidebarW = sidebarCollapsed ? 20 : 360;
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
    // reconcileEdges runs after state update via the useEffect below
  }, [nodes, lineageNodes, sidebarCollapsed, probeDirections]);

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

  // ── Schedule role derivations ──────────────────────────────────
  // Buildable nodes are the only ones a schedule can target/build. Models are
  // buildable only when tabular/classical (see lib/schedules/buildable).
  // Target-capable nodes: feed "will attempt build" + the "Unbuilt" legend count.
  const buildableNodeIds = useMemo(
    () => lineageNodes.filter(n => canBeTarget({ type: n.type, metadata: n.metadata })).map(n => n.id),
    [lineageNodes],
  );
  const buildableIdSet = useMemo(() => new Set(buildableNodeIds), [buildableNodeIds]);
  // Schedulable nodes (target OR trigger capable): drive which nodes show the
  // role popover. Broader than buildable — includes trigger-only object_types.
  const schedulableIdSet = useMemo(
    () => new Set(lineageNodes.filter(n => isSchedulable({ type: n.type, metadata: n.metadata })).map(n => n.id)),
    [lineageNodes],
  );
  // "Will attempt build" = transitive upstream buildable deps of the targets.
  const scheduleWillBuild = useMemo(
    () => computeWillAttemptBuild(
      scheduleAssignments,
      lineageEdges.map(e => ({ sourceId: e.sourceId, targetId: e.targetId })),
      id => buildableIdSet.has(id),
    ),
    [scheduleAssignments, lineageEdges, buildableIdSet],
  );
  // Schedule roles rendered through the SHARED PipelineLegend (read-only): each
  // role is a synthetic color group whose nodeIds give the live count. Order +
  // colors match the build-state legend; 'unbuilt' = buildable nodes with no role.
  const scheduleLegendGroups = useMemo<ColorGroup[]>(() => {
    const target: string[] = [], trigger: string[] = [], excluded: string[] = [], input: string[] = [];
    for (const a of scheduleAssignments.values()) {
      if (a.role === 'target') target.push(a.id);
      else if (a.role === 'trigger') trigger.push(a.id);
      else if (a.role === 'excluded') excluded.push(a.id);
      else if (a.role === 'input') input.push(a.id);
    }
    const unbuilt = buildableNodeIds.filter(id => !scheduleAssignments.has(id) && !scheduleWillBuild.has(id));
    return [
      { id: '__sched-wab', name: 'Will attempt build', color: SCHEDULE_ROLE_COLORS.will_attempt_build!, nodeIds: [...scheduleWillBuild] },
      { id: '__sched-target', name: 'Target', color: SCHEDULE_ROLE_COLORS.target!, nodeIds: target },
      // Input boundary is a connecting-build concept — omit it from a full build.
      ...(scheduleBuildType === 'connecting' ? [{ id: '__sched-input', name: 'Input', color: SCHEDULE_ROLE_COLORS.input!, nodeIds: input }] : []),
      { id: '__sched-excluded', name: 'Excluded', color: SCHEDULE_ROLE_COLORS.excluded!, nodeIds: excluded },
      { id: '__sched-trigger', name: 'Trigger', color: SCHEDULE_ROLE_COLORS.trigger!, nodeIds: trigger },
      { id: '__sched-unbuilt', name: 'Unbuilt', color: '#e5e7eb', nodeIds: unbuilt },
    ];
  }, [scheduleAssignments, scheduleWillBuild, buildableNodeIds, scheduleBuildType]);
  const scheduleTargets = useMemo(
    () => [...scheduleAssignments.values()].filter(a => a.role === 'target') as ScheduleResource[],
    [scheduleAssignments],
  );
  const scheduleTriggers = useMemo(
    () => [...scheduleAssignments.values()].filter(a => a.role === 'trigger') as ScheduleResource[],
    [scheduleAssignments],
  );
  const scheduleExcluded = useMemo(
    () => [...scheduleAssignments.values()].filter(a => a.role === 'excluded') as ScheduleResource[],
    [scheduleAssignments],
  );
  const scheduleInputs = useMemo(
    () => [...scheduleAssignments.values()].filter(a => a.role === 'input') as ScheduleResource[],
    [scheduleAssignments],
  );
  // Canonical artifact ids currently on the canvas — the overview uses this to
  // flag saved schedule resources that aren't on the graph.
  const scheduleCanvasArtifactIds = useMemo(
    () => new Set(lineageNodes.map(n => (n.metadata?._sourceItemId as string) || n.id.replace(/^la-/, ''))),
    [lineageNodes],
  );
  // Schedule resources (the resolved build set + marked roles) that are NOT
  // expanded on the canvas — walks the FULL relation_index, not just on-canvas
  // edges, so it catches e.g. a target's backing dataset that wasn't expanded.
  const scheduleOffGraphResources = useMemo<Array<{ id: string; type: string; name: string }>>(() => {
    if (!scheduleConfiguring) return [];
    const targets: ResourceRef[] = [], excluded: ResourceRef[] = [], inputs: ResourceRef[] = [];
    const triggerIds: string[] = [];
    const canon = (a: ScheduleAssignment) => (a.metadata?._sourceItemId as string) || a.id.replace(/^la-/, '');
    for (const a of scheduleAssignments.values()) {
      const cid = canon(a);
      if (a.role === 'target') targets.push({ id: cid, type: a.type, name: a.name });
      else if (a.role === 'excluded') excluded.push({ id: cid, type: a.type, name: a.name });
      else if (a.role === 'input') inputs.push({ id: cid, type: a.type, name: a.name });
      else if (a.role === 'trigger') triggerIds.push(cid);
    }
    if (targets.length === 0) return [];
    const nodes = relationRaw.nodes || [];
    if (nodes.length === 0) return []; // relation index not loaded yet
    const edges = (relationRaw.edges || []).map((e: any) => ({ sourceId: e.from, targetId: e.to }));
    const plan = resolveBuildSet({ buildType: scheduleBuildType, targets, excluded, inputs, edges, nodes });
    const nodeMap = new Map<string, any>(nodes.map((n: any) => [n.id, n]));
    // Genuinely relevant FOR THE BUILD: the resolved build set (what's rebuilt)
    // + the triggers that fire it. Excluded / inputs are config boundaries that
    // are NOT built, so they don't count toward the "not on the graph" warning.
    const relevant = new Set<string>([
      ...plan.ordered.map(n => n.id), ...triggerIds,
    ]);
    const missing: Array<{ id: string; type: string; name: string }> = [];
    for (const id of relevant) {
      if (scheduleCanvasArtifactIds.has(id)) continue;
      const n = nodeMap.get(id);
      if (!n) continue;
      missing.push({ id, type: n.type, name: n.name || '' });
    }
    return missing;
  }, [scheduleConfiguring, scheduleAssignments, scheduleBuildType, relationRaw, scheduleCanvasArtifactIds]);

  // "Add" on the warning: expand ALL missing artifacts onto the canvas in one
  // batch (spread down a column to the right), then let edge-reconciliation wire
  // them up. Done in a single setLineageNodes so N>1 nodes don't stack.
  const handleAddMissingToGraph = useCallback(async () => {
    // Reveal each missing relevant resource exactly the way its chevron would:
    // walk from an on-canvas anchor toward the target and drive expandArtifact(),
    // so nodes spawn-and-ease into their lineage slot (animation/positioning/edges)
    // and the anchor's arrow flips to expanded — as if the arrow had been pressed.
    const targetIds = new Set(scheduleOffGraphResources.map(r => r.id));
    if (targetIds.size === 0) return;
    const cache = relationCacheRef.current || await fetchRelationCache();
    if (!cache) return;
    const tried = new Set<string>();
    for (let guard = 0; guard < 24; guard++) {
      const onCanvas = new Map(
        lineageNodesRef.current.map(n => [(n.metadata?._sourceItemId as string) || n.id.replace('la-', ''), n] as const),
      );
      if ([...targetIds].every(id => onCanvas.has(id))) break;
      let anchorId: string | null = null;
      let dir: 'left' | 'right' | null = null;
      let key = '';
      for (const [srcItemId, anchor] of onCanvas) {
        const rels = cache.graph.get(srcItemId);
        if (!rels) continue;
        for (const r of rels) {
          if (!targetIds.has(r.id) || onCanvas.has(r.id)) continue;
          const d: 'left' | 'right' = r.direction === 'downstream' ? 'right' : 'left';
          const k = `${anchor.id}:${d}`;
          // Don't re-press an arrow already expanded that way (would collapse it),
          // and don't loop on an anchor whose 1-hop type filter can't reach the target.
          if (tried.has(k) || artifactExpandedStateRef.current.get(anchor.id)?.[d]) continue;
          anchorId = anchor.id; dir = d; key = k; break;
        }
        if (anchorId) break;
      }
      if (!anchorId || !dir) break;
      tried.add(key);
      await expandArtifact(anchorId, dir);
    }
  }, [scheduleOffGraphResources, expandArtifact, fetchRelationCache]);
  // Derived "will attempt build" nodes as resources (for the project-scope grouping).
  const scheduleWillBuildResources = useMemo(
    () => [...scheduleWillBuild]
      .map(id => lineageNodes.find(n => n.id === id))
      .filter((n): n is LineageNode => !!n)
      .map(n => ({ id: n.id, name: n.name, type: n.type, metadata: n.metadata } as ScheduleResource)),
    [scheduleWillBuild, lineageNodes],
  );

  // Assign / clear a role on a set of resources (canvas popover + sidebar share this).
  const assignScheduleRole = useCallback((resources: ScheduleResource[], role: ScheduleRole) => {
    setScheduleAssignments(prev => {
      const next = new Map(prev);
      for (const r of resources) next.set(r.id, { ...r, role });
      return next;
    });
    // Excluding anything auto-reveals the "Exclude some resources" list.
    if (role === 'excluded') setScheduleExcludeSome(true);
  }, []);
  const clearScheduleRole = useCallback((ids: string[]) => {
    setScheduleAssignments(prev => {
      const next = new Map(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  }, []);
  // Drop every excluded assignment (used when exclude is turned off).
  const clearExcludedRoles = useCallback(() => {
    setScheduleAssignments(prev => {
      let changed = false;
      const next = new Map<string, ScheduleAssignment>();
      for (const [k, v] of prev) { if (v.role === 'excluded') { changed = true; continue; } next.set(k, v); }
      return changed ? next : prev;
    });
  }, []);
  // Drop every input assignment (the input boundary only exists in a connecting build).
  const clearInputRoles = useCallback(() => {
    setScheduleAssignments(prev => {
      let changed = false;
      const next = new Map<string, ScheduleAssignment>();
      for (const [k, v] of prev) { if (v.role === 'input') { changed = true; continue; } next.set(k, v); }
      return changed ? next : prev;
    });
  }, []);
  const handleBuildTypeChange = useCallback((t: 'selected' | 'connecting') => {
    setScheduleBuildType(t);
    if (t === 'selected') clearInputRoles(); // inputs are connecting-build only
  }, [clearInputRoles]);
  const handleExcludeSomeChange = useCallback((v: boolean) => {
    setScheduleExcludeSome(v);
    if (!v) clearExcludedRoles();
  }, [clearExcludedRoles]);
  // Re-open a saved schedule: rebuild scheduleAssignments from its stored refs
  // (canonical artifact id → canvas node id `la-<id>`). Nodes present on the
  // canvas get re-coloured; absent ones still surface as sidebar chips.
  const loadScheduleRoles = useCallback((
    targets: Array<{ id: string; type: string; name: string }>,
    triggers: Array<{ id: string; type: string; name: string }>,
    excluded: Array<{ id: string; type: string; name: string }>,
    inputs: Array<{ id: string; type: string; name: string }>,
  ) => {
    const next = new Map<string, ScheduleAssignment>();
    const add = (refs: Array<{ id: string; type: string; name: string }> | undefined, role: ScheduleRole) => {
      for (const r of (refs || [])) {
        if (!r?.id) continue;
        const nodeId = `la-${r.id}`;
        next.set(nodeId, { id: nodeId, name: r.name, type: r.type, metadata: { _sourceItemId: r.id }, role });
      }
    };
    add(targets, 'target'); add(triggers, 'trigger'); add(excluded, 'excluded'); add(inputs, 'input');
    setScheduleAssignments(next);
  }, []);
  // Stable identity (the sidebar effect depends on it) + a guarded wipe so the
  // empty-Map case is a no-op state update — without both, the false-on-mount
  // path loops (fresh callback identity × always-fresh `new Map()`).
  const handleConfiguringChange = useCallback((v: boolean) => {
    setScheduleConfiguring(v);
    if (!v) {
      setScheduleAssignments(prev => (prev.size === 0 ? prev : new Map()));
      setScheduleBuildType('selected');
      setScheduleExcludeSome(false);
    }
  }, []);

  // Get color override for a node from color groups (or schedule roles while configuring)
  const getColorOverride = useCallback((nodeId: string): string | null => {
    if (scheduleConfiguring) return resolveScheduleColor(nodeId, scheduleAssignments, scheduleWillBuild);
    for (const g of colorGroups) {
      if (g.nodeIds.includes(nodeId)) return g.color;
    }
    return null;
  }, [scheduleConfiguring, scheduleAssignments, scheduleWillBuild, colorGroups]);

  // Get color override for a lineage artifact
  const getLineageColorOverride = useCallback((nodeId: string): string | null => {
    if (scheduleConfiguring) return resolveScheduleColor(nodeId, scheduleAssignments, scheduleWillBuild);
    const key = `lineage-${nodeId}`;
    for (const g of colorGroups) {
      if (g.nodeIds.includes(key)) return g.color;
    }
    return null;
  }, [scheduleConfiguring, scheduleAssignments, scheduleWillBuild, colorGroups]);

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

  // ── Fit view: compute bounding box of all nodes + artifacts, animate to fit ──
  const handleFitView = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const allPositions = [
      ...nodes.map(n => ({ x: n.x, y: n.y })),
      ...lineageNodes.filter(n => n.x != null).map(n => ({ x: n.x!, y: n.y! })),
    ];
    if (allPositions.length === 0) { setViewOffset({ x: 0, y: 0 }); setZoom(1); return; }
    const minX = Math.min(...allPositions.map(p => p.x));
    const maxX = Math.max(...allPositions.map(p => p.x));
    const minY = Math.min(...allPositions.map(p => p.y));
    const maxY = Math.max(...allPositions.map(p => p.y));
    const PAD = 200;
    const graphW = maxX - minX + PAD;
    const graphH = maxY - minY + PAD;
    const graphCx = (minX + maxX) / 2;
    const graphCy = (minY + maxY) / 2;
    const rect = canvas.getBoundingClientRect();
    const sidebarW = sidebarCollapsed ? 20 : 360;
    const availW = rect.width - sidebarW;
    const fitZoom = Math.max(0.25, Math.min(1.8, availW / graphW, rect.height / graphH));
    const targetX = sidebarW + availW / 2 - graphCx * fitZoom;
    const targetY = rect.height / 2 - graphCy * fitZoom;
    // Animate
    const startZoom = zoom, startX = viewOffset.x, startY = viewOffset.y;
    const DURATION = 400;
    const t0 = performance.now();
    const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const step = (now: number) => {
      const t = Math.min((now - t0) / DURATION, 1);
      const e = ease(t);
      setZoom(startZoom + (fitZoom - startZoom) * e);
      setViewOffset({ x: startX + (targetX - startX) * e, y: startY + (targetY - startY) * e });
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [nodes, lineageNodes, sidebarCollapsed, zoom, viewOffset]);

  const isEmpty = nodes.length === 0 && lineageNodes.length === 0;
  const nodeMap = new Map<string, GraphNode>(); nodes.forEach(n => nodeMap.set(n.id, n));
  const visibleNodes = linksVisible ? nodes : nodes.filter(n => !n.isDiscovered && !n.isPending);
  const primaryNodes = visibleNodes.filter(n => !n.isPending);
  const ghostNodes = linksVisible ? visibleNodes.filter(n => n.isPending) : [];
  const realEdges = linksVisible ? edges.filter(e => !e.isPending) : [];
  const pendingEdges = linksVisible ? edges.filter(e => e.isPending) : [];
  const getPendingEdgeForNode = (nodeId: string) => pendingEdges.find(e => e.sourceNodeId === nodeId || e.targetNodeId === nodeId);
  const selectedLineageNode = selectedLineageId ? lineageNodes.find(n => n.id === selectedLineageId) || null : null;
  // Nothing on the canvas yet → "Save new…" is disabled (can't save an empty
  // canvas). Same emptiness test the autosave gate uses.
  const isCanvasEmpty = nodes.length === 0 && edges.length === 0 && lineageNodes.length === 0;

  return (
    <div className={styles.container}>
      <AppTopBar
        iconNode={<CanvasIcon />}
        iconColor="#C9A227"
        iconBg="rgba(255,196,0,0.12)"
        onIconClick={onBack}
        content={
          <ArtifactBreadcrumb
            fileId={localFileId}
            name={graphName}
            fallbackRoot="Canvas"
            onOpenInFiles={onOpenInFiles}
            onRootClick={onBack}
            onLeafDoubleClick={() => setIsEditingName(true)}
            renameNode={isEditingName ? (
              <input className={styles.topBarNameInput} value={graphName} onChange={e => setGraphName(e.target.value)} onBlur={() => setIsEditingName(false)} onKeyDown={e => { if (e.key === 'Enter') setIsEditingName(false); }} autoFocus />
            ) : undefined}
          />
        }
        right={
          isEphemeral ? (
            isCanvasEmpty ? (
              <DarkTooltip label="Add artifacts to the canvas before saving" placement="left" style={{ cursor: 'not-allowed' }}>
                <TopBarButton variant="primary" disabled>Save new…</TopBarButton>
              </DarkTooltip>
            ) : (
              <TopBarButton variant="primary" onClick={() => setShowSaveModal(true)}>Save new…</TopBarButton>
            )
          ) : (
            <>
              {autoSaveStatus === 'saving' && (<span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 500 }}><div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />Saving…</span>)}
              {autoSaveStatus === 'saved' && (<span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#34d399', fontWeight: 500 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 8l3.5 3.5L13 5" /></svg>Saved</span>)}
              {autoSaveStatus === 'error' && (<span style={{ fontSize: 11, color: '#ef4444', fontWeight: 500 }}>Save failed</span>)}
              {localFileId && (
                <TopBarButton onClick={() => setSharing(true)} ariaLabel="Share">
                  {renderIconByName('people', 14, 'currentColor')} Share
                </TopBarButton>
              )}
            </>
          )
        }
      />

      <div className={styles.body}>
        <GraphSidebar
          collapsed={sidebarCollapsed}
          tab={sidebarTab}
          onTabChange={setSidebarTab}
          selectedNode={selectedNode}
          selectedNodeId={selectedNodeId}
          onSelectNode={(id) => { setSelectedNodeId(id); setSidebarTab('selection'); }}
          primaryNodes={primaryNodes}
          realEdges={realEdges}
          pendingEdges={pendingEdges}
          nodeMap={nodeMap}
          onAddObject={() => setShowAddModal(true)}
          getPendingEdgeForNode={getPendingEdgeForNode}
          dismissPendingLink={dismissPendingLink}
          doMaterialize={doMaterialize}
          userId={userId}
          lineageNodes={lineageNodes}
          lineageEdges={lineageEdges}
          selectedLineageId={selectedLineageId}
          selectedLineageNode={selectedLineageNode}
          onSelectArtifact={(id) => { setSelectedLineageId(id); setSidebarTab('selection'); }}
        />

        <div ref={canvasRef} className={styles.canvas} onContextMenu={ann.canvasHandlers.onContextMenu || (e => { if (!(e.target as HTMLElement).closest('g')) { e.preventDefault(); setContextMenu(null); setArtifactContextMenu(null); } })} onMouseMove={pendingPlacement ? handlePlacementMouseMove : ann.canvasHandlers.onMouseMove} onMouseDown={ann.canvasHandlers.onMouseDown} onClick={pendingPlacement ? handlePlacementClick : ann.canvasHandlers.onClick} style={(pendingPlacement || ann.active) ? { cursor: ann.canvasHandlers.cursor || 'crosshair' } : undefined}>
          {/* Selection bridge: prefer the auto-selection set from artifact expansion (multi); fall back to single-select. */}
          <GraphToolbar onAddObjects={() => setShowAddModal(true)} onRemove={() => selectedNodeId && removeNode(selectedNodeId)} hasSelection={!!selectedNodeId} selectedCount={expandSelectionIds?.size ?? (selectedNodeId ? 1 : 0)} onLayout={handleLayout} shifted={isAnyLineageActive} onAnnotate={ann.toggle} annotateActive={ann.pickerOpen || ann.active} onFlow={toggleFlow} flowActive={flowActive} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={() => setSidebarCollapsed(p => !p)} />
          {isLoadingLinks && (<div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 8, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 2px 8px var(--ws-shadow, rgba(0,0,0,0.06))', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}><div className={styles.spinner} /> Discovering links…</div>)}
          {loadingLineage && (<div style={{ position: 'absolute', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderRadius: 8, background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 2px 8px var(--ws-shadow, rgba(0,0,0,0.06))', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}><div className={styles.spinner} /> Loading data lineage…</div>)}
          {isEmpty && !pendingPlacement && !ann.active ? (<div className={styles.canvasEmpty}><div className={styles.canvasEmptyIcon}>{renderIconByName('data-lineage', 64, '#8b8b96')}</div><p className={styles.canvasEmptyPhrase}><button className={styles.canvasEmptyLink} onClick={() => setShowAddModal(true)}>Add objects</button> or <button className={styles.canvasEmptyLink} onClick={() => setLineageSidebarOpen(true)}>add artifacts</button> to get started.</p></div>) : (
            <svg ref={svgRef} width="100%" height="100%" style={{ position: 'absolute', top: 0, left: 0, cursor: (pendingPlacement || ann.active) ? (ann.canvasHandlers.cursor || 'crosshair') : isPanning ? 'grabbing' : 'grab', userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: (pendingPlacement || ann.active) ? 'none' : 'auto' }} onMouseDown={pendingPlacement ? undefined : handleCanvasPanStart} onClick={pendingPlacement ? undefined : () => { if (didPanRef.current) { didPanRef.current = false; return; } setSelectedNodeId(null); setSelectedLineageId(null); setExpandSelectionIds(null); setContextMenu(null); setArtifactContextMenu(null); setHighlightedGroupId(null); ann.deselect(); }}>
              <CamoPatternDefs />
              <g transform={`translate(${viewOffset.x}, ${viewOffset.y}) scale(${zoom})`} style={cameraAnimating ? { transition: 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)' } : undefined}>
                <g opacity={(selectedLineageId || expandSelectionIds || highlightedGroupId) ? 0.15 : 1}>
                {linksVisible && realEdges.map(e => { const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId); if (!src || !tgt) return null; return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />; })}
                {linksVisible && pendingEdges.map(e => { const src = nodeMap.get(e.sourceNodeId), tgt = nodeMap.get(e.targetNodeId); if (!src || !tgt) return null; return <EdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} />; })}
                </g>
                {/* Lineage artifacts */}
                {lineageNodes.length > 0 && (() => {
                  const lineageNodeMap = new Map(lineageNodes.map(n => [n.id, n]));
                  const anchorGraphNode = lineageForNodeId ? nodeMap.get(lineageForNodeId) : null;

                  // ── Selection highlight: selected node(s) at full opacity + purple edges ──
                  let selHighlight: Set<string> | null = null;
                  let selEdgeIds: Set<string> | null = null;
                  const activeSelection = expandSelectionIds || (selectedLineageId ? new Set([selectedLineageId]) : null);
                  if (activeSelection && activeSelection.size > 0) {
                    selHighlight = new Set<string>(activeSelection);
                    selEdgeIds = new Set<string>();
                    for (const e of lineageEdges) {
                      if (activeSelection.has(e.sourceId) || activeSelection.has(e.targetId)) {
                        selEdgeIds.add(e.id);
                      }
                    }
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
                        const edgeHighlighted = selEdgeIds ? selEdgeIds.has(e.id) : false;
                        const edgeDimmedBySel = selHighlight ? !edgeHighlighted : false;
                        const edgeDimmedByGroup = highlightedNodeIds ? !(highlightedNodeIds.has(`lineage-${e.sourceId}`) || highlightedNodeIds.has(`lineage-${e.targetId}`) || e.sourceId === lineageForNodeId || e.targetId === lineageForNodeId) : false;
                        return <LineageEdgeElement key={e.id} edge={e} sourceNode={src} targetNode={tgt} isGraphNode={isGraphNode} dimmed={edgeDimmedBySel || edgeDimmedByGroup} highlighted={edgeHighlighted} />;
                      })}
                      {/* Flow visualization overlay — sits above edges, below nodes. */}
                      <FlowParticleLayer enabled={flowActive} edges={flowEdges} />
                      {dedupedNodes.map(n => {
                        const isSidebarArtifact = n.id.startsWith('la-');
                        const artState = artifactExpanded.get(n.id);
                        const artLeftLoading = artifactLoading.has(`${n.id}-left`);
                        const artRightLoading = artifactLoading.has(`${n.id}-right`);

                        const nSrcId = n.metadata?._sourceItemId || n.id.replace('la-', '');
                        const chevrons = isSidebarArtifact
                          ? resolveChevrons(nSrcId, relationCacheRef.current?.graph || null, lineageEdges, n.id, n.metadata)
                          : { left: n.depth > 0 && (lineageCache?.nodes.some(ln => ln.depth > n.depth) || false),
                              right: n.depth > 1 && (lineageCache?.nodes.some(ln => ln.depth === n.depth - 1) || false) };
                        const hasLeftData = chevrons.left;
                        const hasRightData = chevrons.right;
                        const artExp = artifactExpanded.get(n.id);
                        const isArtHidden = cameraAnimating && n.id === (selectedLineageId) && !revealNodeId;
                        return (
                          <g key={n.id} opacity={isArtHidden ? 0 : undefined}>
                          <LineageArtifactElement node={n}
                            isSelected={selectedLineageId === n.id || (expandSelectionIds?.has(n.id) || false)}
                            onSelect={id => {
                              if (activeColorGroupId) { handlePaintLineageNode(id); return; }
                              setSelectedLineageId(id);
                              setExpandSelectionIds(null);
                            }}
                            onContextMenu={handleArtifactContextMenu}
                            onDragStart={handleLineageDragStart}
                            colorOverride={getLineageColorOverride(n.id)}
                            isPaintMode={!!activeColorGroupId}
                            hasLeft={hasLeftData}
                            hasRight={hasRightData}
                            leftExpanded={artExp?.left || false}
                            rightExpanded={artExp?.right || false}
                            onExpandLeft={hasLeftData ? () => (isSidebarArtifact ? expandArtifact(n.id, 'left') : handleArtifactExpandLeft(n.id)) : undefined}
                            onExpandRight={hasRightData ? () => (isSidebarArtifact ? expandArtifact(n.id, 'right') : handleArtifactExpandRight(n.id)) : undefined}
                            dimmed={(selHighlight ? !selHighlight.has(n.id) : false) || isArtifactDimmedByGroup(n.id)}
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
                  const nodeDimmedBySelection = !!(selectedLineageId || expandSelectionIds);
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
                {/* ── Annotations (rendered before nodes so they don't block lineage/node events) ── */}
                <AnnotationSVGLayer {...ann.svgProps} />
                {ghostNodes.map(n => (<g key={n.id} opacity={(isNodeDimmedByGroup(n.id) || !!selectedLineageId || !!expandSelectionIds) ? 0.3 : 1}><NodeElement node={n} isSelected={selectedNodeId === n.id} onSelect={id => { if (activeColorGroupId) { handlePaintNode(id); return; } setSelectedNodeId(id); }} onContextMenu={handleContextMenu} onDragStart={handleNodeDragStart} colorOverride={getColorOverride(n.id)} isPaintMode={!!activeColorGroupId} /></g>))}
              </g>
            </svg>
          )}
          {/* Annotation overlay (tool picker, cursor, banner) */}
          <AnnotationOverlay {...ann.overlayProps} />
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
          {/* Legend — calqued from the Pipeline canvas: always-visible top-right
              pill/panel (PipelineLegend) sharing the same ColorGroup model. */}
          <div className={styles.legendCluster}>
            {scheduleConfiguring ? (
              <PipelineLegend
                groups={scheduleLegendGroups}
                onChange={() => {}}
                activeGroupId={null}
                onActivatePaint={() => {}}
                readOnly
              />
            ) : (
              <PipelineLegend
                groups={colorGroups}
                onChange={setColorGroups}
                activeGroupId={activeColorGroupId}
                onActivatePaint={setActiveColorGroupId}
              />
            )}
          </div>

          {/* Schedule role popover — floats under the selected buildable node(s) */}
          {scheduleConfiguring && (() => {
            const selIds = new Set<string>(expandSelectionIds || []);
            if (selectedLineageId) selIds.add(selectedLineageId);
            const selected = lineageNodes.filter(n => selIds.has(n.id) && schedulableIdSet.has(n.id));
            if (selected.length === 0) return null;
            const anchor = selected.find(n => n.id === selectedLineageId) || selected[0];
            const sx = (anchor.x || 0) * zoom + viewOffset.x;
            const sy = (anchor.y || 0) * zoom + viewOffset.y + 22 * zoom + 12; // below the card (half-height ~22)
            const resources: ScheduleResource[] = selected.map(n => ({ id: n.id, name: n.name, type: n.type, metadata: n.metadata }));
            // Offer a role only when EVERY selected node supports it (a mixed
            // selection of a target-only + a trigger-only node offers neither).
            const allCanTarget = selected.every(n => canBeTarget({ type: n.type, metadata: n.metadata }));
            const allCanTrigger = selected.every(n => canBeTrigger({ type: n.type, metadata: n.metadata }));
            // Input shares the target's nature (canBeInput === canBeTarget); only
            // offered in a connecting build.
            return (
              <ScheduleRolePopover
                x={sx} y={sy} count={selected.length}
                currentRole={scheduleAssignments.get(anchor.id)?.role || null}
                canTarget={allCanTarget} canTrigger={allCanTrigger}
                canInput={allCanTarget && scheduleBuildType === 'connecting'}
                canExclude={allCanTarget && scheduleExcludeSome}
                onAssign={role => assignScheduleRole(resources, role)}
                onClear={() => clearScheduleRole(resources.map(r => r.id))}
              />
            );
          })()}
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
          <div className={styles.zoomControls}>
            <button className={`${styles.zoomBtn} ${lineageSidebarOpen ? styles.zoomBtnActive : ''}`} title="Data Lineage" onClick={() => setLineageSidebarOpen(p => { const next = !p; if (next) setSchedulesSidebarOpen(false); return next; })}>
              {renderIconByName('data-lineage', 15, lineageSidebarOpen ? '#2d72d2' : 'currentColor')}
            </button>
            <button className={`${styles.zoomBtn} ${schedulesSidebarOpen ? styles.zoomBtnActive : ''}`} title="Schedules" onClick={() => setSchedulesSidebarOpen(p => { const next = !p; if (next) setLineageSidebarOpen(false); return next; })}>
              {renderIconByName('timeline-events', 15, schedulesSidebarOpen ? '#2d72d2' : 'currentColor')}
            </button>
            <div className={styles.zoomDivider} />
            <button className={styles.zoomBtn} title="Fit" onClick={handleFitView}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 6V3a1 1 0 011-1h3M10 2h3a1 1 0 011 1v3M14 10v3a1 1 0 01-1 1h-3M6 14H3a1 1 0 01-1-1v-3" /></svg></button>
            <button className={styles.zoomBtn} title="Zoom in" disabled={zoom >= 3} onClick={() => { const canvas = canvasRef.current; if (!canvas) return; const rect = canvas.getBoundingClientRect(); const sW = sidebarCollapsed ? 20 : 360; const cx = sW + (rect.width - sW) / 2; const cy = rect.height / 2; const z = zoomRef.current; if (z >= 3) return; const vo = viewOffsetRef.current; const worldX = (cx - vo.x) / z; const worldY = (cy - vo.y) / z; const nz = Math.min(3, z * 1.25); setZoom(nz); setViewOffset({ x: cx - worldX * nz, y: cy - worldY * nz }); }}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M7 5v4M5 7h4" /></svg></button>
            <button className={styles.zoomBtn} title="Zoom out" disabled={zoom <= 0.2} onClick={() => { const canvas = canvasRef.current; if (!canvas) return; const rect = canvas.getBoundingClientRect(); const sW = sidebarCollapsed ? 20 : 360; const cx = sW + (rect.width - sW) / 2; const cy = rect.height / 2; const z = zoomRef.current; if (z <= 0.2) return; const vo = viewOffsetRef.current; const worldX = (cx - vo.x) / z; const worldY = (cy - vo.y) / z; const nz = Math.max(0.2, z * 0.8); setZoom(nz); setViewOffset({ x: cx - worldX * nz, y: cy - worldY * nz }); }}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3M5 7h4" /></svg></button>
          </div>
        </div>

        <LineageSidebar open={lineageSidebarOpen} onClose={() => setLineageSidebarOpen(false)} userId={userId} onSelectItem={handleLineageSelect} />

        <SchedulesSidebar
          open={schedulesSidebarOpen}
          onClose={() => setSchedulesSidebarOpen(false)}
          userId={userId}
          selectedNode={(() => {
            const la = lineageNodes.find(n => n.id === selectedLineageId);
            if (la) return { id: la.id, name: la.name, type: la.type, metadata: la.metadata };
            const gn = nodes.find(n => n.id === selectedNodeId);
            return gn ? { id: gn.id, name: gn.label, type: 'node', metadata: gn.properties } : null;
          })()}
          targetResources={scheduleTargets}
          triggerResources={scheduleTriggers}
          excludedResources={scheduleExcluded}
          inputResources={scheduleInputs}
          willBuildResources={scheduleWillBuildResources}
          onAddRole={(role, resource) => assignScheduleRole([resource], role)}
          onRemoveRole={(id) => clearScheduleRole([id])}
          onConfiguringChange={handleConfiguringChange}
          buildType={scheduleBuildType}
          onBuildTypeChange={handleBuildTypeChange}
          excludeSome={scheduleExcludeSome}
          onExcludeSomeChange={handleExcludeSomeChange}
          onLoadRoles={loadScheduleRoles}
          graphFileId={localFileId}
          offGraphResources={scheduleOffGraphResources}
          onAddMissingToGraph={handleAddMissingToGraph}
          autoStartNew={!!scheduleSeed?.artifactId && !scheduleSeed?.listOnly}
          autoOpenScheduleId={openScheduleId}
        />
      </div>

      {showAddModal && <AddObjectsModal userId={userId} onClose={() => setShowAddModal(false)} onAdd={handleAddObjects} />}

      {sharing && localFileId && (
        <ShareResourceModal fileId={localFileId} name={graphName} fileType="lineage" onClose={() => setSharing(false)} />
      )}

      {/* Save-new: adopt the ephemeral scratch into a real `lineage` artifact in
          place — set the live id/fileId/name and flip off ephemeral, all without
          remounting, so the canvas on screen never changes. Autosave takes over. */}
      {showSaveModal && (
        <SaveToProjectModal
          userId={userId}
          defaultName={graphName}
          graphData={buildGraphData()}
          initialProjectId={createSeed?.projectId ?? null}
          initialFolderId={createSeed?.folderId ?? null}
          initialFolderName={createSeed?.folderName ?? null}
          onSaved={(result) => {
            autoSaveGraphId.current = result.graphId;
            setLocalFileId(result.fileId);
            setGraphName(result.name);
            setIsEphemeral(false);
            setShowSaveModal(false);
            onSavedAsArtifact?.(result);
          }}
          onClose={() => setShowSaveModal(false)}
        />
      )}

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
