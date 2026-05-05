// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphCanvas.tsx
// ═══════════════════════════════════════════════════════════════════
// NVL (Neo4j Visualization Library) + graphology canvas.
//
// Three structural features wired in here:
//   1. Onion decomposition (Hébert-Dufresne 2016) — colour gradient
//      outer→core + a layer-floor slider that hides shells.
//   2. Click-to-add to create nodes connecting to their two closest
//      neighbours.
//   3. Expand / collapse groups by node `type`. Double-click on a
//      regular node collapses its group into a virtual super-node;
//      double-click on that super-node expands it again. The graphology
//      `dataGraph` is the source of truth; NVL renders derived
//      NvlNode[] / NvlRelationship[] arrays rebuilt from it whenever
//      topology or collapse state changes.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useUser } from '@clerk/nextjs';
import Graph from 'graphology';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type {
  Node as NvlNode,
  Relationship as NvlRelationship,
  HitTargets,
} from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import styles from './graphCanvas.module.css';
import GraphSidebar from './GraphSidebar';
import GraphCanvasToolbar from './GraphCanvasToolbar';
import GraphCanvasRightRail from './GraphCanvasRightRail';
import GraphBuildSidebar, {
  type NodeProperty,
  type NodeConstraint,
  type NodeIndex,
} from './GraphBuildSidebar';
import GraphDataSourceSidebar from './GraphDataSourceSidebar';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  loadGraph,
  patchGraph,
  isAbortError,
  loadCatalog,
  type GraphState,
  type CatalogStatus,
  type Diagnostic,
} from '@/lib/graphs/persistence';
import {
  onionDecomposition,
  type OnionResult,
} from './onionDecomposition';

// ─── Palette ─────────────────────────────────────────────────────
// Brand-coded constants stay shared (vivid blue/teal read clean on
// both surfaces). Surface-coupled colours (label, dimmed neighbour,
// edge-inactive, onion gradient endpoints) are resolved per-theme
// inside the effect via `resolveTheme(darkMode)` so the canvas tracks
// the global DarkModeContext without leaking CSS into the WebGL layer.
const BASE_COLOR = '#4999F7';
const GROUP_COLOR = '#525FE1';
const SELECTION_COLOR = '#04DDCB';

interface ThemeColors {
  label: string;
  grey: string;
  inactive: string;
  edgeInactive: string;
  onionOuter: string;
  onionCore: string;
}

function resolveTheme(darkMode: boolean): ThemeColors {
  return darkMode
    ? {
        label: '#f5f5f7',
        grey: '#8a8a8d',
        // Dimmed-neighbour colour: a desaturated steel that disappears
        // into the dark canvas without losing the node silhouette.
        inactive: '#3a3f4a',
        edgeInactive: '#3a3a3c',
        // Invert the onion gradient: in dark mode the OUTER shells fade
        // toward a deep blue, the CORE glows in bright sky-blue so the
        // visual weight still tracks "core = important".
        onionOuter: '#1f3a5e',
        onionCore: '#7BB6FF',
      }
    : {
        label: '#3A3535',
        grey: '#808080',
        inactive: '#CEE5FF',
        edgeInactive: '#E6E6E6',
        onionOuter: '#CEE5FF',
        onionCore: '#044B87',
      };
}

// Type palette for grouping demo (8 buckets).
const TYPES = [
  'part',
  'manufacturer',
  'warehouse',
  'customer',
  'supplier',
  'region',
  'category',
  'tag',
] as const;
type NodeKind = (typeof TYPES)[number];

const TYPE_COLOR: Record<NodeKind, string> = {
  part: '#4999F7',
  manufacturer: '#525FE1',
  warehouse: '#04DDCB',
  customer: '#F58F29',
  supplier: '#E14B6A',
  region: '#044B87',
  category: '#7C5CFF',
  tag: '#3A3535',
};

// ── Local diagnostic re-check ──────────────────────────────────
// Pure functions that inspect the *current* graph attributes to
// decide whether a previously-reported error still holds.
// Only codes that can be verified client-side are checked;
// server-only codes (DATASET_NOT_FOUND, COLUMN_NOT_FOUND, etc.)
// are conservatively kept as unresolved.
const LOCAL_NODE_CHECKS: Record<string, (attrs: Record<string, unknown>) => boolean> = {
  LABEL_EMPTY:     (a) => !((a.label as string) || '').trim(),
  NO_DATASET:      (a) => !a.datasetId,
  NO_PROPERTIES:   (a) => !Array.isArray(a.properties) || a.properties.length === 0,
  NO_ID_PROPERTY:  (a) => {
    const props = a.properties as Array<{ isId?: boolean }> | undefined;
    return !props || !props.some((p) => p.isId);
  },
};

const LOCAL_EDGE_CHECKS: Record<string, (attrs: Record<string, unknown>) => boolean> = {
  EDGE_LABEL_EMPTY:      (a) => !((a.label as string) || '').trim(),
  EDGE_NO_DATASET:       (a) => !a.datasetId,
  EDGE_MISSING_MAPPING:  (a) => {
    const m = a.nodeMapping as { fromColumn: string | null; toColumn: string | null } | undefined;
    return !m || !m.fromColumn || !m.toColumn;
  },
};

/** Universal gate: at least one property must be marked as part of
 *  the ID. Applies to nodes AND edges — no green check without it. */
function hasIdProperty(attrs: Record<string, unknown>): boolean {
  const props = attrs.properties as Array<{ isId?: boolean }> | undefined;
  return Array.isArray(props) && props.some((p) => p.isId === true);
}

/** All client-side requirements a validated node must satisfy to
 *  keep a green tick. Any false → the tick must be revoked. */
function passesLocalNodeRequirements(attrs: Record<string, unknown>): boolean {
  if (LOCAL_NODE_CHECKS.LABEL_EMPTY(attrs)) return false;
  if (LOCAL_NODE_CHECKS.NO_DATASET(attrs)) return false;
  if (LOCAL_NODE_CHECKS.NO_PROPERTIES(attrs)) return false;
  if (!hasIdProperty(attrs)) return false;
  return true;
}

function passesLocalEdgeRequirements(attrs: Record<string, unknown>): boolean {
  if (LOCAL_EDGE_CHECKS.EDGE_LABEL_EMPTY(attrs)) return false;
  if (LOCAL_EDGE_CHECKS.EDGE_NO_DATASET(attrs)) return false;
  if (LOCAL_EDGE_CHECKS.EDGE_MISSING_MAPPING(attrs)) return false;
  // ID property is OPTIONAL for edges — a relationship doesn't need
  // its own identity to be valid; the source/target endpoints carry
  // that already via nodeMapping.
  return true;
}

/** Declarative classifier: given the current attrs and the original
 *  server diagnostics, should this validated node render as a green
 *  tick right now? Does NOT depend on whether the node is currently
 *  in error or valid set — callers decide the transition. */
function shouldBeValidNode(
  id: string,
  attrs: Record<string, unknown>,
  diags: Diagnostic[],
): boolean {
  // 1. All known local requirements must pass.
  if (!passesLocalNodeRequirements(attrs)) return false;
  // 2. Any original server-only error (a code we can't re-verify
  //    client-side — DATASET_NOT_FOUND, COLUMN_NOT_FOUND, …) is
  //    conservatively kept as unresolved until the next export.
  const hasUnresolvableServerError = diags.some((d) => {
    if (d.level !== 'error') return false;
    if (d.target.kind !== 'node' || d.target.id !== id) return false;
    return !(d.code in LOCAL_NODE_CHECKS);
  });
  return !hasUnresolvableServerError;
}

/** Transitive: an edge's endpoint must itself pass the node classifier
 *  for the edge to have any chance of being valid. */
function edgeEndpointIsValid(
  nodeId: string,
  dg: Graph,
  diags: Diagnostic[],
): boolean {
  if (!dg.hasNode(nodeId)) return false;
  const attrs = dg.getNodeAttributes(nodeId) as Record<string, unknown>;
  return shouldBeValidNode(nodeId, attrs, diags);
}

/** An edge is valid only when ALL of:
 *   • its own local requirements pass,
 *   • both endpoints would themselves be valid,
 *   • no original server-only error remains unresolvable.
 *  Endpoint-resolution diagnostics (EDGE_SOURCE_UNRESOLVABLE /
 *  EDGE_TARGET_UNRESOLVABLE) become resolvable client-side: once
 *  the endpoint node is valid, they're implicitly cleared. */
function shouldBeValidEdge(
  id: string,
  dg: Graph,
  diags: Diagnostic[],
): boolean {
  if (!dg.hasEdge(id)) return false;
  const attrs = dg.getEdgeAttributes(id) as Record<string, unknown>;

  if (!passesLocalEdgeRequirements(attrs)) return false;

  const [src, tgt] = dg.extremities(id);
  if (!edgeEndpointIsValid(src, dg, diags)) return false;
  if (!edgeEndpointIsValid(tgt, dg, diags)) return false;

  const hasUnresolvableServerError = diags.some((d) => {
    if (d.level !== 'error') return false;
    if (d.target.kind !== 'edge' || d.target.id !== id) return false;
    if (d.code in LOCAL_EDGE_CHECKS) return false;
    // Endpoint-resolution errors are transitively handled above.
    if (d.code === 'EDGE_SOURCE_UNRESOLVABLE') return false;
    if (d.code === 'EDGE_TARGET_UNRESOLVABLE') return false;
    return true;
  });
  return !hasUnresolvableServerError;
}

// ── Validation badge SVG overlays for NVL nodes ───────────────
// Rendered via the `html` property on NvlNode. NVL injects the
// SVG as an HTML overlay on top of the node circle. The badge
// sits at the bottom-right edge of the node.
const BADGE_SIZE = 16;

const ERROR_BADGE_SVG = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_SIZE}" height="${BADGE_SIZE}" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}">` +
    `<circle cx="8" cy="8" r="7.5" fill="#e53935" stroke="rgba(0,0,0,0.4)" stroke-width="1"/>` +
    `<text x="8" y="9" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="11" font-weight="700" font-family="sans-serif">!</text>` +
  `</svg>`,
)}`;

const VALID_BADGE_SVG = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_SIZE}" height="${BADGE_SIZE}" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}">` +
    `<circle cx="8" cy="8" r="7.5" fill="#43a047" stroke="rgba(0,0,0,0.3)" stroke-width="1"/>` +
    `<path d="M5 8 L7.2 10.5 L11.5 5.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
  `</svg>`,
)}`;

interface GraphCanvasProps {
  /** project_files row id this canvas belongs to (for future persistence). */
  graphId?: string;
  /** Validation diagnostics from the Export button. Used by renderers
   *  to paint error badges on nodes/edges with schema issues. */
  diagnostics?: import('@/lib/graphs/catalog-types').Diagnostic[];
  /** IDs of nodes the validator actually processed in the last export.
   *  Valid ticks ONLY appear for nodes in this list (minus error set). */
  validatedNodes?: string[];
  /** Same idea for edges — see validatedNodes. */
  validatedEdges?: string[];
}

export default function GraphCanvas({
  graphId,
  diagnostics = [],
  validatedNodes = [],
  validatedEdges = [],
}: GraphCanvasProps) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const userId = user?.id;
  const nvlRef = useRef<NVLClass>(null);
  const [nvlNodes, setNvlNodes] = useState<NvlNode[]>([]);
  const [nvlRels, setNvlRels] = useState<NvlRelationship[]>([]);
  const [dataVersion, setDataVersion] = useState(0);

  // Error nodes/edges — Sets built from diagnostics prop so the
  // renderers (closures inside the init effect) can read them
  // in O(1) without depending on the prop directly.
  const errorNodesRef = useRef<Set<string>>(new Set());
  const errorEdgesRef = useRef<Set<string>>(new Set());
  // IDs the validator actually processed in the last export. This is
  // the scope of "things that have been judged". Anything NOT in this
  // set is virgin territory — no badge at all, red or green. Valid
  // ticks = validated − error.
  const validatedNodesRef = useRef<Set<string>>(new Set());
  const validatedEdgesRef = useRef<Set<string>>(new Set());
  // Valid (pass) nodes/edges — computed as validated − error.
  const validNodesRef = useRef<Set<string>>(new Set());
  const validEdgesRef = useRef<Set<string>>(new Set());

  // ── Persistence plumbing ──────────────────────────────────────
  // saveTimerRef coalesces rapid changes (drag, autoload settle, …)
  // into a single PATCH after a quiet window. saveAbortRef preempts
  // any in-flight save when a newer one supersedes it (latest-wins,
  // mirrors the GraphDataSourceSidebar pattern). hydratedRef gates
  // the load effect so theme/onion re-runs of the init effect don't
  // refetch the canvas from the server every time.
  const saveTimerRef = useRef<number | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<string | null>(null);

  // Source-of-truth graph (real topology).
  const dataGraphRef = useRef<Graph | null>(null);
  // Group keys (node `type`) currently collapsed into a virtual node.
  const collapsedRef = useRef<Set<string>>(new Set());
  // Pinned position for each collapsed group's virtual node. Lets the
  // virtual stay where the user double-clicked instead of snapping to
  // the centroid, and survives subsequent rebuilds (onion toggle, etc).
  const anchorOverrideRef = useRef<Map<string, { x: number; y: number }>>(
    new Map()
  );

  const hoveredRef = useRef<string | null>(null);
  // Multi-selection set. Plain click replaces, Ctrl/Cmd/Shift+click
  // toggles membership. The clickStage handler reads this to decide
  // which nodes a freshly-created node should connect to.
  const selectedRef = useRef<Set<string>>(new Set());

  const onionRef = useRef<OnionResult>({
    layers: {},
    coreness: {},
    component: {},
    parent: {},
    maxLayer: 1,
  });
  const minLayerRef = useRef<number>(0);
  const [nodeCount, setNodeCount] = useState(0);
  const [maxLayer, setMaxLayer] = useState(1);
  const [minLayer, setMinLayer] = useState(0);
  const [onionEnabled, setOnionEnabled] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  // Build drawer (right edge). Hosted alongside the configuration
  // and data-source drawers — all three are mutually exclusive on
  // the right side so the rail's shift offset stays uniform.
  const [buildSidebarOpen, setBuildSidebarOpen] = useState(false);
  // Data sources drawer (right edge). Toggled by the data-cloud
  // button on the right rail.
  const [dataSourceSidebarOpen, setDataSourceSidebarOpen] = useState(false);
  // ── Catalog state ──────────────────────────────────────────────
  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus>('draft');
  const [catalogDiagnostics, setCatalogDiagnostics] = useState<Diagnostic[]>([]);
  // Mirror of catalogDiagnostics readable from stable callbacks.
  const catalogDiagnosticsRef = useRef<Diagnostic[]>([]);

  // Sync diagnostics prop → ref sets so renderers can read them.
  // Only act when the prop carries real content (i.e. after Export).
  // On mount diagnostics is [] — skipping prevents wiping the refs
  // that loadCatalog restores from the persisted catalog.
  useEffect(() => {
    if (diagnostics.length === 0 && validatedNodes.length === 0 && validatedEdges.length === 0) {
      return;
    }
    const errNodes = new Set<string>();
    const errEdges = new Set<string>();
    for (const d of diagnostics) {
      if (d.level !== 'error') continue;
      if (d.target.kind === 'node') errNodes.add(d.target.id);
      else errEdges.add(d.target.id);
    }
    errorNodesRef.current = errNodes;
    errorEdgesRef.current = errEdges;

    // Validated set comes from the export — NOT from the current
    // graph. That's the whole point: nodes added after export are
    // not in this set, so they stay badge-free.
    validatedNodesRef.current = new Set(validatedNodes);
    validatedEdgesRef.current = new Set(validatedEdges);

    // Classify every validated node/edge: error or valid, no in-between.
    // Anything that fails local requirements gets demoted to error set
    // even if the server didn't report it.
    const dg = dataGraphRef.current;
    const vn = new Set<string>();
    validatedNodesRef.current.forEach((id) => {
      if (!dg || !dg.hasNode(id)) return;
      const attrs = dg.getNodeAttributes(id) as Record<string, unknown>;
      if (shouldBeValidNode(id, attrs, diagnostics)) {
        vn.add(id);
      } else {
        errNodes.add(id);
      }
    });
    validNodesRef.current = vn;
    errorNodesRef.current = errNodes;

    const ve = new Set<string>();
    validatedEdgesRef.current.forEach((id) => {
      if (!dg || !dg.hasEdge(id)) return;
      if (shouldBeValidEdge(id, dg, diagnostics)) {
        ve.add(id);
      } else {
        errEdges.add(id);
      }
    });
    validEdgesRef.current = ve;
    errorEdgesRef.current = errEdges;

    catalogDiagnosticsRef.current = diagnostics;
    setCatalogDiagnostics(diagnostics);
    const hasErrors = diagnostics.some((d) => d.level === 'error');
    setCatalogStatus(hasErrors ? 'invalid' : 'valid');
  }, [diagnostics, validatedNodes, validatedEdges]);

  // Resolved source bound to this graph (mirrored from the sidebar
  // via onSourceChange). Drives the corner button morphing into the
  // selected source's logo. Null = no source bound → data-cloud icon.
  const [selectedSource, setSelectedSource] = useState<{
    logo: string;
    label: string;
    credentialId: string;
  } | null>(null);
  // Resolved credential_id for this graph. Initialised from hydrate
  // (loadGraph) and kept in sync by the DataSource sidebar's
  // onSourceChange callback. The Build sidebar reads this as a prop
  // so it never has to fetch the credential on its own.
  const [graphCredentialId, setGraphCredentialId] = useState<string | null>(
    null,
  );
  // Stable identity so the sidebar's onSourceChange dep is constant
  // and doesn't refire its emit-effect every parent render.
  const handleSidebarSourceChange = useCallback(
    (source: { logo: string; label: string; credentialId: string } | null) => {
      setSelectedSource(source);
      setGraphCredentialId(source?.credentialId || null);
    },
    [],
  );
  // Mirrors selectedRef.size as a reactive value so the toolbar can
  // disable/enable buttons in response to selection changes. Always
  // bump it through `syncSelected()` after mutating selectedRef.
  const [selectedCount, setSelectedCount] = useState(0);
  // Single-selection projection for the build sidebar. Null when 0 or
  // 2+ nodes are selected (the build sidebar only edits one node at a
  // time). Holds the schema-relevant attributes the sidebar reads
  // back, so it can re-render without us handing it a graphology
  // reference.
  const [selectedNodeInfo, setSelectedNodeInfo] = useState<{
    id: string;
    label: string;
    datasetId: string | null;
    properties: NodeProperty[];
    constraints: NodeConstraint[];
    indexes: NodeIndex[];
  } | null>(null);
  // Edge selection — mutually exclusive with the node selection above.
  // Stored as a separate slot rather than a discriminated union so the
  // existing node-related code keeps reading selectedNodeInfo without
  // any churn. The build sidebar receives whichever is non-null.
  // Identity = (source, target) endpoints + the cached dg edge key.
  const selectedEdgeRef = useRef<{
    source: string;
    target: string;
    dgKey: string;
  } | null>(null);
  const [selectedEdgeInfo, setSelectedEdgeInfo] = useState<{
    id: string;
    label: string;
    sourceNodeLabel: string | null;
    targetNodeLabel: string | null;
    sourceNodeIdProps: string[];
    targetNodeIdProps: string[];
    datasetId: string | null;
    properties: NodeProperty[];
    constraints: NodeConstraint[];
    indexes: NodeIndex[];
    nodeMapping: { fromColumn: string | null; toColumn: string | null };
    cardinality: '1:1' | '1:N' | 'N:1' | 'N:M';
  } | null>(null);
  const syncSelected = useCallback(() => {
    const sel = selectedRef.current;
    setSelectedCount(sel.size);

    const dg = dataGraphRef.current;
    if (!dg || sel.size !== 1) {
      setSelectedNodeInfo(null);
      return;
    }
    // Node selection wins over edge selection — when a node enters the
    // single-selection state we drop any edge that might still be
    // selected, mirroring the mutual exclusion the user expects.
    selectedEdgeRef.current = null;
    setSelectedEdgeInfo(null);

    const id = sel.values().next().value as string;
    if (!dg.hasNode(id)) {
      setSelectedNodeInfo(null);
      return;
    }
    const attrs = dg.getNodeAttributes(id);
    setSelectedNodeInfo({
      id,
      label: (attrs.label as string) || '',
      datasetId: (attrs.datasetId as string | null) || null,
      properties: Array.isArray(attrs.properties)
        ? (attrs.properties as NodeProperty[])
        : [],
      constraints: Array.isArray(attrs.constraints)
        ? (attrs.constraints as NodeConstraint[])
        : [],
      indexes: Array.isArray(attrs.indexes)
        ? (attrs.indexes as NodeIndex[])
        : [],
    });
  }, []);

  // Project the currently-selected edge into the build sidebar's read
  // shape. Reads attrs from dg + endpoint labels for the source/target
  // node display in the sidebar header. Mirrors syncSelected for nodes;
  // call after every clickEdge / edge mutation that should refresh the
  // sidebar's view of the edge.
  const syncSelectedEdge = useCallback(() => {
    const dg = dataGraphRef.current;
    const sel = selectedEdgeRef.current;
    // sel is { source, target, dgKey } | null. The dgKey is the
    // stable lookup into the data graph; the (source, target) pair
    // survives view-graph rebuilds and lets the reducer match the
    // currently-picked edge after each refresh.
    if (!dg || sel === null || !dg.hasEdge(sel.dgKey)) {
      setSelectedEdgeInfo(null);
      return;
    }
    const dgKey = sel.dgKey;
    const attrs = dg.getEdgeAttributes(dgKey);
    const [src, tgt] = dg.extremities(dgKey);
    const srcLabel = dg.hasNode(src)
      ? (dg.getNodeAttribute(src, 'label') as string) || src
      : null;
    const tgtLabel = dg.hasNode(tgt)
      ? (dg.getNodeAttribute(tgt, 'label') as string) || tgt
      : null;
    // Extract ID property names from each endpoint node so the
    // sidebar can display them in the node-mapping section.
    const srcProps = dg.hasNode(src)
      ? (dg.getNodeAttribute(src, 'properties') as NodeProperty[] | undefined) ?? []
      : [];
    const tgtProps = dg.hasNode(tgt)
      ? (dg.getNodeAttribute(tgt, 'properties') as NodeProperty[] | undefined) ?? []
      : [];
    const srcIdProps = srcProps.filter((p) => p.isId).map((p) => p.name);
    const tgtIdProps = tgtProps.filter((p) => p.isId).map((p) => p.name);
    const mapping = (attrs.nodeMapping as
      | { fromColumn: string | null; toColumn: string | null }
      | undefined) ?? { fromColumn: null, toColumn: null };
    setSelectedEdgeInfo({
      id: dgKey,
      label: (attrs.label as string) || '',
      sourceNodeLabel: srcLabel,
      targetNodeLabel: tgtLabel,
      sourceNodeIdProps: srcIdProps,
      targetNodeIdProps: tgtIdProps,
      datasetId: (attrs.datasetId as string | null) || null,
      properties: Array.isArray(attrs.properties)
        ? (attrs.properties as NodeProperty[])
        : [],
      constraints: Array.isArray(attrs.constraints)
        ? (attrs.constraints as NodeConstraint[])
        : [],
      indexes: Array.isArray(attrs.indexes)
        ? (attrs.indexes as NodeIndex[])
        : [],
      nodeMapping: mapping,
      cardinality:
        (attrs.cardinality as '1:1' | '1:N' | 'N:1' | 'N:M' | undefined) ??
        'N:M',
    });
  }, []);
  // "Click to add" mode — when off, clicking the empty canvas does
  // nothing (the safe default for a curated graph). When on, clicks
  // spawn a node connected to its two closest neighbours.
  const [clickToAdd, setClickToAdd] = useState(false);
  const clickToAddRef = useRef(clickToAdd);
  useEffect(() => {
    clickToAddRef.current = clickToAdd;
  }, [clickToAdd]);

  // ── Interactive linking mode ──────────────────────────────────
  // Toggled by the "link" button in the canvas toolbar. When active,
  // a single click picks the source node, the next click on a
  // different node creates a directed edge source → target and exits
  // the mode. Click on stage or the same source node cancels.
  const [linkingMode, setLinkingMode] = useState(false);
  const linkingModeRef = useRef(linkingMode);
  useEffect(() => {
    linkingModeRef.current = linkingMode;
  }, [linkingMode]);
  // Source node currently picked in linking mode.
  const linkingSourceRef = useRef<string | null>(null);
  const [linkingSourceState, setLinkingSourceState] = useState<string | null>(
    null,
  );
  // Cursor ref — kept for linkage with legacy cancel handlers.
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
  // Ghost line ref for linking animation.
  const ghostLineRef = useRef<SVGLineElement>(null);
  // Screen-space anchor of the source node (set on click).
  const linkingAnchorRef = useRef<{ x: number; y: number } | null>(null);

  // ── Live theme + onion refs ───────────────────────────────────
  const themeRef = useRef<ThemeColors>(resolveTheme(darkMode));
  const onionEnabledRef = useRef<boolean>(onionEnabled);

  // ── Debounced canvas autosave ─────────────────────────────────
  // Serialises the data graph (nodes + edges) and PATCHes /api/graphs.
  // Coalesces bursts of mutations (rapid spawns, drag deltas, force-
  // converged sync) into one network call ~600 ms after the last
  // change. Latest-wins via AbortController. Best-effort: failures
  // log to console but never block the UI.
  const persistState = useCallback(() => {
    if (!userId || !graphId) return;
    if (saveTimerRef.current != null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const dg = dataGraphRef.current;
      if (!dg) return;

      const nodes: NonNullable<GraphState['nodes']> = [];
      dg.forEachNode((id, a) => {
        // attrs is the open-shape pocket on GraphState['nodes'] for
        // schema metadata that doesn't fit the core columns. Today
        // it carries datasetId + properties + constraints + indexes.
        const attrs: Record<string, unknown> = {};
        if (a.datasetId != null) attrs.datasetId = a.datasetId;
        if (Array.isArray(a.properties) && a.properties.length > 0) {
          attrs.properties = a.properties;
        }
        if (Array.isArray(a.constraints) && a.constraints.length > 0) {
          attrs.constraints = a.constraints;
        }
        if (Array.isArray(a.indexes) && a.indexes.length > 0) {
          attrs.indexes = a.indexes;
        }
        nodes.push({
          id,
          x: a.x as number,
          y: a.y as number,
          type: (a.nodeType as string) || 'part',
          label: (a.label as string) || '',
          ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
        });
      });
      const edges: NonNullable<GraphState['edges']> = [];
      dg.forEachEdge((id, attrs, source, target) => {
        // Same `attrs` open-shape pocket as nodes — schema metadata
        // (label, datasetId, properties, constraints, indexes,
        // nodeMapping) lives here so the row keeps its narrow column
        // contract.
        const edgeAttrs: Record<string, unknown> = {};
        if (attrs.label) edgeAttrs.label = attrs.label;
        if (attrs.datasetId != null) edgeAttrs.datasetId = attrs.datasetId;
        if (Array.isArray(attrs.properties) && attrs.properties.length > 0) {
          edgeAttrs.properties = attrs.properties;
        }
        if (Array.isArray(attrs.constraints) && attrs.constraints.length > 0) {
          edgeAttrs.constraints = attrs.constraints;
        }
        if (Array.isArray(attrs.indexes) && attrs.indexes.length > 0) {
          edgeAttrs.indexes = attrs.indexes;
        }
        if (attrs.nodeMapping) edgeAttrs.nodeMapping = attrs.nodeMapping;
        edges.push({
          id,
          source,
          target,
          type: (attrs.edgeType as string) || 'has_part',
          ...(Object.keys(edgeAttrs).length > 0 ? { attrs: edgeAttrs } : {}),
        });
      });

      saveAbortRef.current?.abort();
      const ctrl = new AbortController();
      saveAbortRef.current = ctrl;

      patchGraph(
        { userId, fileId: graphId, state: { nodes, edges } },
        { signal: ctrl.signal },
      ).catch((err) => {
        if (isAbortError(err)) return;
        console.warn('[GraphCanvas] persist failed', err);
      });
    }, 600);
  }, [userId, graphId]);

  // Cancel any pending save + abort in-flight on unmount so a stale
  // PATCH can't land after the component is gone.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current != null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      saveAbortRef.current?.abort();
    };
  }, []);

  // Stable handle to the latest persistState so callbacks can fire it
  // without taking persistState as a dep.
  const persistStateRef = useRef(persistState);
  useEffect(() => {
    persistStateRef.current = persistState;
  }, [persistState]);

  // ── Build NVL arrays from the data graph + collapse state ──
  // Pure rebuild every time. graphology is fast enough for the sizes
  // we deal with here, and this keeps the logic dead simple.
  // Produces NvlNode[] and NvlRelationship[] arrays and sets them
  // into state so the <InteractiveNvlWrapper> re-renders reactively.
  const rebuildView = useCallback(() => {
    const dg = dataGraphRef.current;
    if (!dg) return;

    const collapsed = collapsedRef.current;
    const sel = selectedRef.current;

    // Aggregate per group when collapsed.
    const groupAgg: Record<
      string,
      { count: number; sx: number; sy: number; type: string }
    > = {};

    const nodes: NvlNode[] = [];
    const rels: NvlRelationship[] = [];

    // Pass 1 — emit either the real node or accumulate into its group.
    dg.forEachNode((id, a) => {
      const type = (a.nodeType as string) || 'part';
      if (collapsed.has(type)) {
        const g = (groupAgg[type] ||= {
          count: 0,
          sx: 0,
          sy: 0,
          type,
        });
        g.count++;
        g.sx += a.x;
        g.sy += a.y;
      } else {
        const isSelected = sel.has(id);
        const isLinkingSource = linkingSourceRef.current === id;
        const isError = errorNodesRef.current.has(id);
        const isValid = validNodesRef.current.has(id);
        const badgeUrl = isError
          ? ERROR_BADGE_SVG
          : isValid
          ? VALID_BADGE_SVG
          : undefined;
        nodes.push({
          id,
          caption: (a.label as string) || '',
          color: isSelected || isLinkingSource ? SELECTION_COLOR : BASE_COLOR,
          size: 30,
          pinned: false,
          ...(badgeUrl
            ? { overlayIcon: { url: badgeUrl, position: [0.7, 0.7] as [number, number], size: 0.45 } }
            : {}),
        } as NvlNode);
      }
    });

    // Pass 2 — materialise virtual group nodes.
    for (const type of Object.keys(groupAgg)) {
      const g = groupAgg[type];
      nodes.push({
        id: `__group:${type}`,
        caption: `${type} (${g.count})`,
        color: TYPE_COLOR[type as NodeKind] || GROUP_COLOR,
        size: 30 + Math.sqrt(g.count) * 6,
        pinned: false,
      });
    }

    // Helper: which view-node a real id maps to.
    const remap = (id: string): string => {
      const t = dg.getNodeAttribute(id, 'nodeType') as string | undefined;
      if (t && collapsed.has(t)) return `__group:${t}`;
      return id;
    };

    // Pass 3 — edges, with self-loop & dedup guard.
    const seenEdges = new Set<string>();
    dg.forEachEdge((edgeKey, attrs, source, target) => {
      const s = remap(source);
      const t = remap(target);
      // Self-loops on group super-nodes are noise — skip those, but
      // allow real self-loops (same concrete node) through.
      if (s === t && s.startsWith('__group:')) return;
      // Dedup collapsed edges.
      const dedupKey = `${s}::${t}`;
      if (s.startsWith('__group:') || t.startsWith('__group:')) {
        if (seenEdges.has(dedupKey)) return;
        seenEdges.add(dedupKey);
      }
      const eIsError = errorEdgesRef.current.has(edgeKey);
      const eIsValid = validEdgesRef.current.has(edgeKey);
      const isSelected = selectedEdgeRef.current?.dgKey === edgeKey;
      const rawLabel = (attrs.label as string) || '';
      const edgeCaption = eIsError
        ? `✗ ${rawLabel}`
        : eIsValid
        ? `✓ ${rawLabel}`
        : rawLabel || undefined;
      rels.push({
        id: edgeKey,
        from: s,
        to: t,
        caption: edgeCaption,
        color: isSelected ? SELECTION_COLOR : eIsError ? '#e53935' : eIsValid ? '#43a047' : '#808080',
        width: isSelected ? 4 : 2,
      });
    });

    setNvlNodes(nodes);
    setNvlRels(rels);
  }, []);

  // Recompute onion on the *data* graph (real topology, not the
  // collapsed view).
  const recomputeOnion = useCallback(() => {
    const dg = dataGraphRef.current;
    if (!dg) return;
    const result = onionDecomposition(dg);
    onionRef.current = result;
    setMaxLayer(result.maxLayer);
    if (minLayerRef.current >= result.maxLayer) {
      minLayerRef.current = Math.max(0, result.maxLayer - 1);
      setMinLayer(minLayerRef.current);
    }
  }, []);

  // ── Rebuild NVL when validation state changes ─────────────────
  // catalogStatus is set by the diagnostics effect (declared before
  // rebuildView) and by loadCatalog / export. This effect bridges
  // the gap so NVL re-renders node/edge colors.
  useEffect(() => {
    rebuildView();
  }, [catalogStatus, catalogDiagnostics, rebuildView]);

  // ── Init ─────────────────────────────────────────────────────────
  // Creates the graphology data graph with a seed node and calls
  // rebuildView to produce the initial NVL arrays. NVL handles its
  // own container, layout, and rendering — no manual setup needed.
  useEffect(() => {
    themeRef.current = resolveTheme(darkMode);
    onionEnabledRef.current = onionEnabled;

    // ── Source-of-truth seed ──────────────────────────────────────
    const dg = new Graph({ multi: true, type: 'directed' });
    dg.addNode('seed', {
      x: 0,
      y: 0,
      size: 10,
      label: '',
      color: BASE_COLOR,
      nodeType: 'part' as NodeKind,
    });

    dataGraphRef.current = dg;

    // Pre-select the seed so it adopts the selection halo.
    selectedRef.current = new Set(['seed']);
    syncSelected();

    setNodeCount(dg.order);
    rebuildView();

    const initial = onionDecomposition(dg);
    onionRef.current = initial;
    setMaxLayer(initial.maxLayer);

    return () => {
      dg.clear();
      dataGraphRef.current = null;
      hoveredRef.current = null;
      selectedRef.current = new Set();
      collapsedRef.current = new Set();
    };
  }, [graphId, rebuildView, recomputeOnion, syncSelected]);

  // ── Auto-open the build sidebar on selection ─────────────────
  // Whenever a node or edge becomes the single selection, pop the
  // build sidebar so the user can immediately edit its schema. The
  // mutual-exclusion logic in the rail's onToggleConfig /
  // onToggleDataSource will close the other right-edge drawers as
  // a side effect of opening this one.
  useEffect(() => {
    if (selectedNodeInfo || selectedEdgeInfo) {
      setBuildSidebarOpen(true);
      setSidebarOpen(false);
      setDataSourceSidebarOpen(false);
    }
  }, [selectedNodeInfo, selectedEdgeInfo]);

  // ── Live theme / onion watchers ───────────────────────────────
  // When dark mode flips, update the ref. NVL re-renders reactively
  // from node/rel state so no manual refresh is needed.
  useEffect(() => {
    themeRef.current = resolveTheme(darkMode);
    // Rebuild NVL arrays so color changes take effect.
    rebuildView();
  }, [darkMode, rebuildView]);

  // Same idea for the onion toggle.
  useEffect(() => {
    onionEnabledRef.current = onionEnabled;
  }, [onionEnabled]);

  // ── Hydrate the data graph from /api/graphs ───────────────────
  // Runs once per (userId, graphId) pair. Has its own effect (rather
  // than living inside the init effect) so theme/onion-driven re-runs
  // don't refetch from the server. Falls through silently when there
  // is no persisted state — the seed node from the init effect stays.
  // When persisted nodes ARE found, dg is replaced wholesale, the
  // view graph is rebuilt, and the camera is fit to the loaded extent
  // so the user lands on their saved canvas instead of the origin.
  useEffect(() => {
    if (!userId || !graphId) return;
    const key = `${userId}::${graphId}`;
    if (hydratedRef.current === key) return;

    const ctrl = new AbortController();
    loadGraph(userId, graphId, { signal: ctrl.signal })
      .then((row) => {
        if (ctrl.signal.aborted) return;
        const dg = dataGraphRef.current;
        if (!dg) return;

        // Seed the graph-level credential so the Build sidebar can
        // load datasets right away, without its own fetch.
        if (row?.credential_id) {
          setGraphCredentialId(row.credential_id);
        }

        // Restore persisted catalog error state from config.
        const cfg = (row?.config ?? {}) as Record<string, unknown>;
        if (cfg.catalogStatus && cfg.catalogStatus !== 'draft') {
          setCatalogStatus(cfg.catalogStatus as CatalogStatus);
          const diags = Array.isArray(cfg.catalogDiagnostics)
            ? (cfg.catalogDiagnostics as Diagnostic[])
            : [];
          catalogDiagnosticsRef.current = diags;
          setCatalogDiagnostics(diags);
          const nodes = new Set<string>();
          const edges = new Set<string>();
          for (const d of diags) {
            if (d.level !== 'error') continue;
            if (d.target.kind === 'node') nodes.add(d.target.id);
            else edges.add(d.target.id);
          }
          errorNodesRef.current = nodes;
          errorEdgesRef.current = edges;
          // Valid sets are derived after graph hydration (see below).
        }

        const persistedNodes = row?.state?.nodes;
        if (persistedNodes === undefined) {
          // No state persisted yet — keep the default seed.
          hydratedRef.current = key;
          return;
        }

        // Replace dg with the persisted snapshot. The default seed
        // gets dropped here in favour of the user's saved canvas.
        dg.clear();
        for (const n of persistedNodes) {
          const persistedAttrs = (n.attrs ?? {}) as Record<string, unknown>;
          dg.addNode(n.id, {
            x: n.x,
            y: n.y,
            size: 10,
            label: n.label ?? '',
            color: BASE_COLOR,
            nodeType: ((n.type as NodeKind) || 'part') as NodeKind,
            // Schema metadata round-trip: forward whatever was in
            // `attrs` so a refresh restores the user's bound dataset,
            // mapped properties, constraints and indexes.
            ...(persistedAttrs.datasetId != null
              ? { datasetId: persistedAttrs.datasetId }
              : {}),
            ...(Array.isArray(persistedAttrs.properties)
              ? { properties: persistedAttrs.properties }
              : {}),
            ...(Array.isArray(persistedAttrs.constraints)
              ? { constraints: persistedAttrs.constraints }
              : {}),
            ...(Array.isArray(persistedAttrs.indexes)
              ? { indexes: persistedAttrs.indexes }
              : {}),
          });
        }
        for (const e of row?.state?.edges ?? []) {
          if (!dg.hasNode(e.source) || !dg.hasNode(e.target)) continue;
          // Skip if this exact edge key already exists (dedup on reload).
          if (dg.hasEdge(e.id)) continue;
          // Forward edge schema metadata from attrs back into the
          // edge so the build sidebar can round-trip it after refresh.
          const edgeAttrs = (e.attrs ?? {}) as Record<string, unknown>;
          dg.addEdgeWithKey(e.id, e.source, e.target, {
            edgeType: (e.type as string) || 'has_part',
            ...(edgeAttrs.label != null ? { label: edgeAttrs.label } : {}),
            ...(edgeAttrs.datasetId != null
              ? { datasetId: edgeAttrs.datasetId }
              : {}),
            ...(Array.isArray(edgeAttrs.properties)
              ? { properties: edgeAttrs.properties }
              : {}),
            ...(Array.isArray(edgeAttrs.constraints)
              ? { constraints: edgeAttrs.constraints }
              : {}),
            ...(Array.isArray(edgeAttrs.indexes)
              ? { indexes: edgeAttrs.indexes }
              : {}),
            ...(edgeAttrs.nodeMapping
              ? { nodeMapping: edgeAttrs.nodeMapping }
              : {}),
          });
        }

        // Drop any seed-era selection so the freshly hydrated nodes
        // start clean.
        selectedRef.current = new Set();
        syncSelected();
        setNodeCount(dg.order);
        rebuildView();
        recomputeOnion();

        // NVL handles its own camera/viewport fitting from the
        // node arrays — no manual camera manipulation needed.

        // Restore the "validated" set from persisted config — this
        // is the authoritative list of nodes/edges the validator
        // looked at during the last export. We DO NOT re-derive from
        // dg.forEachNode because that would incorrectly include any
        // nodes added after the last export.
        if (cfg.catalogStatus && cfg.catalogStatus !== 'draft') {
          const vNodesList = Array.isArray(cfg.catalogValidatedNodes)
            ? (cfg.catalogValidatedNodes as string[])
            : [];
          const vEdgesList = Array.isArray(cfg.catalogValidatedEdges)
            ? (cfg.catalogValidatedEdges as string[])
            : [];
          validatedNodesRef.current = new Set(vNodesList);
          validatedEdgesRef.current = new Set(vEdgesList);

          // Classify every validated node/edge against the freshly
          // hydrated dg attrs. A locally-demoted node (e.g. ID removed
          // after the last export) will correctly land in the error
          // set here, so the red badge reappears on refresh.
          const diags = catalogDiagnosticsRef.current;
          const errN = new Set(errorNodesRef.current);
          const errE = new Set(errorEdgesRef.current);
          const vn = new Set<string>();
          validatedNodesRef.current.forEach((id) => {
            if (!dg.hasNode(id)) return;
            const attrs = dg.getNodeAttributes(id) as Record<string, unknown>;
            if (shouldBeValidNode(id, attrs, diags)) {
              vn.add(id);
              errN.delete(id);
            } else {
              errN.add(id);
            }
          });
          validNodesRef.current = vn;
          errorNodesRef.current = errN;

          const ve = new Set<string>();
          validatedEdgesRef.current.forEach((id) => {
            if (!dg.hasEdge(id)) return;
            if (shouldBeValidEdge(id, dg, diags)) {
              ve.add(id);
              errE.delete(id);
            } else {
              errE.add(id);
            }
          });
          validEdgesRef.current = ve;
          errorEdgesRef.current = errE;
        }

        hydratedRef.current = key;
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.warn('[GraphCanvas] hydrate failed', err);
      });

    return () => ctrl.abort();
  }, [userId, graphId, rebuildView, recomputeOnion, syncSelected]);

  // Reset the hydration gate whenever the active graph changes so a
  // new (userId, graphId) gets a fresh load instead of being skipped.
  useEffect(() => {
    return () => {
      hydratedRef.current = null;
    };
  }, [graphId, userId]);

  // ── Load catalog status on mount ──────────────────────────────
  useEffect(() => {
    if (!userId || !graphId) return;
    const ctrl = new AbortController();
    loadCatalog(graphId, userId, { signal: ctrl.signal })
      .then((catalog) => {
        if (ctrl.signal.aborted) return;
        if (catalog) {
          setCatalogStatus(catalog.status);
          catalogDiagnosticsRef.current = catalog.diagnostics;
          setCatalogDiagnostics(catalog.diagnostics);
          // Restore canvas validation badges from persisted diagnostics.
          const errN = new Set<string>();
          const errE = new Set<string>();
          for (const d of catalog.diagnostics) {
            if (d.level !== 'error') continue;
            if (d.target.kind === 'node') errN.add(d.target.id);
            else errE.add(d.target.id);
          }
          errorNodesRef.current = errN;
          errorEdgesRef.current = errE;

          // Validated = nodes/edges the validator actually processed.
          // Union of compiled labels + everything reported as an error.
          const valN = new Set<string>();
          catalog.nodeLabels.forEach((nl) => valN.add(nl.canvasNodeId));
          errN.forEach((id) => valN.add(id));
          const valE = new Set<string>();
          catalog.edgeLabels.forEach((el) => valE.add(el.canvasEdgeId));
          errE.forEach((id) => valE.add(id));
          validatedNodesRef.current = valN;
          validatedEdgesRef.current = valE;

          // Classify every validated item against the current dg —
          // locally-demoted items go to error even if the server
          // catalog no longer reports an error for them.
          const dg = dataGraphRef.current;
          const vn = new Set<string>();
          valN.forEach((id) => {
            if (!dg || !dg.hasNode(id)) return;
            const attrs = dg.getNodeAttributes(id) as Record<string, unknown>;
            if (shouldBeValidNode(id, attrs, catalog.diagnostics)) {
              vn.add(id);
              errN.delete(id);
            } else {
              errN.add(id);
            }
          });
          validNodesRef.current = vn;
          errorNodesRef.current = errN;

          const ve = new Set<string>();
          valE.forEach((id) => {
            if (!dg || !dg.hasEdge(id)) return;
            if (shouldBeValidEdge(id, dg, catalog.diagnostics)) {
              ve.add(id);
              errE.delete(id);
            } else {
              errE.add(id);
            }
          });
          validEdgesRef.current = ve;
          errorEdgesRef.current = errE;

          rebuildView();
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Non-critical — catalog may not exist yet.
      });
    return () => ctrl.abort();
  }, [userId, graphId]);

  const handleExpandAll = useCallback(() => {
    collapsedRef.current = new Set();
    anchorOverrideRef.current = new Map();
    rebuildView();
  }, [rebuildView]);

  // ── Toolbar handlers ─────────────────────────────────────────────
  // Spawn an isolated node. NVL's force layout positions it
  // automatically — no collision-aware placement needed.
  const handleAddNode = useCallback(() => {
    const dg = dataGraphRef.current;
    if (!dg) return;

    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `n${dg.order + 1}-${Date.now()}`;

    dg.addNode(id, {
      x: 0,
      y: 0,
      size: 10,
      label: '',
      color: BASE_COLOR,
      nodeType: 'part' as NodeKind,
    });

    // Replace selection with the new node so further click-to-add
    // chains hang off of it.
    const sel = selectedRef.current;
    sel.clear();
    sel.add(id);
    syncSelected();

    setNodeCount(dg.order);
    rebuildView();
    recomputeOnion();
    persistState();
  }, [rebuildView, recomputeOnion, syncSelected, persistState]);

  const handleClearSelection = useCallback(() => {
    selectedRef.current.clear();
    selectedEdgeRef.current = null;
    setSelectedEdgeInfo(null);
    syncSelected();
    rebuildView();
  }, [syncSelected, rebuildView]);

  // Drop every selected node from the data graph. graphology removes
  // their incident edges automatically. Order is then refreshed and
  // onion recomputed because the topology actually changed.
  // When the active selection is a SINGLE EDGE instead of nodes, we
  // drop just that edge — same delete affordance, no extra button.
  const handleDeleteSelected = useCallback(() => {
    const dg = dataGraphRef.current;
    if (!dg) return;

    const sel = selectedRef.current;
    const selEdge = selectedEdgeRef.current;

    // Edge-only path: nothing in the node selection set, but we have
    // an edge picked. Drop the edge, clear the projection, persist.
    if (sel.size === 0 && selEdge !== null) {
      if (dg.hasEdge(selEdge.dgKey)) dg.dropEdge(selEdge.dgKey);
      selectedEdgeRef.current = null;
      setSelectedEdgeInfo(null);
      rebuildView();
      recomputeOnion();
      persistState();
      return;
    }

    if (sel.size === 0) return;

    sel.forEach((id) => {
      if (dg.hasNode(id)) dg.dropNode(id);
    });
    sel.clear();
    syncSelected();

    setNodeCount(dg.order);
    rebuildView();
    recomputeOnion();
    persistState();
  }, [rebuildView, recomputeOnion, syncSelected, persistState]);

  // Reset view — NVL handles fit-to-view via its own API.
  // Bump dataVersion to force a remount which re-runs the layout.
  const handleZoomToFit = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // ── Ghost line animation for linking mode ─────────────────────
  // Tracks mouse movement and updates the SVG line from the source
  // node's screen position to the cursor.
  useEffect(() => {
    if (!linkingMode || !linkingSourceState) return;
    const line = ghostLineRef.current;
    if (!line) return;

    const anchor = linkingAnchorRef.current;
    if (!anchor) return;

    const onMove = (e: MouseEvent) => {
      const container = line.closest(`.${styles.root}`);
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const dx = mx - anchor.x;
      const dy = my - anchor.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const nodeR = 18;
      if (dist < nodeR) return;
      line.setAttribute('x1', String(anchor.x + (dx / dist) * nodeR));
      line.setAttribute('y1', String(anchor.y + (dy / dist) * nodeR));
      line.setAttribute('x2', String(mx));
      line.setAttribute('y2', String(my));
    };

    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [linkingMode, linkingSourceState]);

  // Toggle interactive linking mode. The toolbar's link button calls
  // this. Entering the mode does NOT immediately create an edge —
  // the user picks the source on the next clickNode and the target
  // on the click after that. Leaving the mode also clears any in-
  // flight source pick so re-entering is always a clean slate.
  const handleToggleLinking = useCallback(() => {
    setLinkingMode((v) => {
      const next = !v;
      if (!next) {
        // Closing — drop any partial pick.
        linkingSourceRef.current = null;
        setLinkingSourceState(null);
        linkingAnchorRef.current = null;
        lastCursorRef.current = null;
      }
      return next;
    });
  }, []);

  // Patch attributes on the currently selected node from the build
  // sidebar. Mutates dg (always — source of truth) and calls
  // rebuildView when the label changes so NVL reflects the update.
  const handleUpdateSelectedNode = useCallback(
    (patch: {
      label?: string;
      datasetId?: string | null;
      properties?: NodeProperty[];
      constraints?: NodeConstraint[];
      indexes?: NodeIndex[];
    }) => {
      const dg = dataGraphRef.current;
      if (!dg) return;
      const sel = selectedRef.current;
      if (sel.size !== 1) return;
      const id = sel.values().next().value as string;
      if (!dg.hasNode(id)) return;

      let needsRebuild = false;

      if (patch.label !== undefined) {
        dg.setNodeAttribute(id, 'label', patch.label);
        needsRebuild = true;
      }

      if (patch.datasetId !== undefined) {
        // Pure schema metadata — no reducer reads it, no node program
        // cares about it. Live on dg for serialisation and stop here.
        dg.setNodeAttribute(id, 'datasetId', patch.datasetId);
      }

      if (patch.properties !== undefined) {
        // Same story as datasetId — schema metadata, no renderer
        // cares. Stored on dg for serialisation + the sidebar's
        // round-trip via the syncSelected projection below.
        dg.setNodeAttribute(id, 'properties', patch.properties);
      }

      if (patch.constraints !== undefined) {
        // Same shape: schema-only metadata, no renderer involvement.
        dg.setNodeAttribute(id, 'constraints', patch.constraints);
      }

      if (patch.indexes !== undefined) {
        // Same again — pure schema metadata, lives on dg only.
        dg.setNodeAttribute(id, 'indexes', patch.indexes);
      }

      // Re-evaluate validation badge for validated nodes only. Single
      // declarative check — shouldBeValidNode decides independently
      // of which set the node is currently in, so error↔valid works
      // symmetrically including after a local demotion.
      if (validatedNodesRef.current.has(id)) {
        needsRebuild = true;
        const attrs = dg.getNodeAttributes(id) as Record<string, unknown>;
        const shouldValid = shouldBeValidNode(id, attrs, catalogDiagnosticsRef.current);
        const inError = errorNodesRef.current.has(id);
        const inValid = validNodesRef.current.has(id);

        if (shouldValid && !inValid) {
          validNodesRef.current = new Set([...validNodesRef.current, id]);
        }
        if (shouldValid && inError) {
          errorNodesRef.current = new Set([...errorNodesRef.current].filter((n) => n !== id));
        }
        if (!shouldValid && !inError) {
          errorNodesRef.current = new Set([...errorNodesRef.current, id]);
        }
        if (!shouldValid && inValid) {
          validNodesRef.current = new Set([...validNodesRef.current].filter((n) => n !== id));
        }

        // Cascade: every validated edge incident to this node depends
        // transitively on the node's validity, so re-classify them now
        // with the exact same declarative logic.
        const diags = catalogDiagnosticsRef.current;
        dg.forEachEdge(id, (edgeId) => {
          if (!validatedEdgesRef.current.has(edgeId)) return;
          const eShould = shouldBeValidEdge(edgeId, dg, diags);
          const eInError = errorEdgesRef.current.has(edgeId);
          const eInValid = validEdgesRef.current.has(edgeId);

          if (eShould && !eInValid) {
            validEdgesRef.current = new Set([...validEdgesRef.current, edgeId]);
          }
          if (eShould && eInError) {
            errorEdgesRef.current = new Set([...errorEdgesRef.current].filter((e) => e !== edgeId));
          }
          if (!eShould && !eInError) {
            errorEdgesRef.current = new Set([...errorEdgesRef.current, edgeId]);
          }
          if (!eShould && eInValid) {
            validEdgesRef.current = new Set([...validEdgesRef.current].filter((e) => e !== edgeId));
          }
        });
      }
      if (needsRebuild) rebuildView();
      syncSelected();
      persistState();
      // Schema-affecting edits invalidate the compiled catalog.
      if (catalogStatus !== 'draft') setCatalogStatus('stale');
    },
    [syncSelected, persistState, catalogStatus, rebuildView],
  );

  // Mirror of handleUpdateSelectedNode for the currently selected
  // edge. Same pattern: schema metadata lives on dg only; label
  // changes trigger a rebuildView so NVL picks up the new caption.
  const handleUpdateSelectedEdge = useCallback(
    (patch: {
      label?: string;
      datasetId?: string | null;
      properties?: NodeProperty[];
      constraints?: NodeConstraint[];
      indexes?: NodeIndex[];
      nodeMapping?: { fromColumn: string | null; toColumn: string | null };
      cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M';
    }) => {
      const dg = dataGraphRef.current;
      if (!dg) return;
      const selEdge = selectedEdgeRef.current;
      if (selEdge === null || !dg.hasEdge(selEdge.dgKey)) return;
      const dgKey = selEdge.dgKey;

      let needsRebuild = false;

      if (patch.label !== undefined) {
        dg.setEdgeAttribute(dgKey, 'label', patch.label);
        needsRebuild = true;
      }
      if (patch.datasetId !== undefined) {
        dg.setEdgeAttribute(dgKey, 'datasetId', patch.datasetId);
      }
      if (patch.properties !== undefined) {
        dg.setEdgeAttribute(dgKey, 'properties', patch.properties);
      }
      if (patch.constraints !== undefined) {
        dg.setEdgeAttribute(dgKey, 'constraints', patch.constraints);
      }
      if (patch.indexes !== undefined) {
        dg.setEdgeAttribute(dgKey, 'indexes', patch.indexes);
      }
      if (patch.nodeMapping !== undefined) {
        dg.setEdgeAttribute(dgKey, 'nodeMapping', patch.nodeMapping);
      }
      if (patch.cardinality !== undefined) {
        dg.setEdgeAttribute(dgKey, 'cardinality', patch.cardinality);
      }

      // Re-evaluate validation badge — symmetric error ↔ valid via
      // the shouldBeValidEdge declarative classifier.
      if (validatedEdgesRef.current.has(dgKey)) {
        const shouldValid = shouldBeValidEdge(dgKey, dg, catalogDiagnosticsRef.current);
        const inError = errorEdgesRef.current.has(dgKey);
        const inValid = validEdgesRef.current.has(dgKey);

        if (shouldValid && !inValid) {
          validEdgesRef.current = new Set([...validEdgesRef.current, dgKey]);
        }
        if (shouldValid && inError) {
          errorEdgesRef.current = new Set([...errorEdgesRef.current].filter((e) => e !== dgKey));
        }
        if (!shouldValid && !inError) {
          errorEdgesRef.current = new Set([...errorEdgesRef.current, dgKey]);
        }
        if (!shouldValid && inValid) {
          validEdgesRef.current = new Set([...validEdgesRef.current].filter((e) => e !== dgKey));
        }
      }
      if (needsRebuild) rebuildView();
      syncSelectedEdge();
      persistState();
      if (catalogStatus !== 'draft') setCatalogStatus('stale');
    },
    [syncSelectedEdge, persistState, catalogStatus, rebuildView],
  );

  // ── NVL mouse event callbacks ───────────────────────────────────
  // Wired into <InteractiveNvlWrapper mouseEventCallbacks={…}>.
  // Handles node click (selection + linking), edge click (selection),
  // and canvas click (deselect / click-to-add).
  const mouseCallbacks = useMemo<MouseEventCallbacks>(() => ({
    onNodeClick: (node: NvlNode, _hits: HitTargets, evt: MouseEvent) => {
      // ── Linking mode short-circuits selection ───────────────
      if (linkingModeRef.current) {
        const dg = dataGraphRef.current;
        if (!dg) return;
        const sourceId = linkingSourceRef.current;
        if (sourceId === null) {
          linkingSourceRef.current = node.id;
          setLinkingSourceState(node.id);
          // Capture screen position of the click as ghost-line anchor.
          const root = (evt.target as HTMLElement)?.closest(`.${styles.root}`);
          const rect = root?.getBoundingClientRect();
          linkingAnchorRef.current = rect
            ? { x: evt.clientX - rect.left, y: evt.clientY - rect.top }
            : { x: evt.clientX, y: evt.clientY };
          rebuildView();
          return;
        }
        // Source + target — create the edge.
        const edgeAttrs = { edgeType: 'has_part' };
        dg.addEdge(sourceId, node.id, edgeAttrs);
        recomputeOnion();
        persistStateRef.current?.();

        linkingSourceRef.current = null;
        setLinkingSourceState(null);
        linkingAnchorRef.current = null;
        lastCursorRef.current = null;
        setLinkingMode(false);
        rebuildView();
        rebuildView();
        return;
      }

      // Modifier-aware multi-select.
      const additive = !!(evt.ctrlKey || evt.metaKey || evt.shiftKey);
      const sel = selectedRef.current;
      if (additive) {
        if (sel.has(node.id)) sel.delete(node.id);
        else sel.add(node.id);
      } else {
        sel.clear();
        sel.add(node.id);
      }
      syncSelected();
      rebuildView();
    },

    onRelationshipClick: (rel: NvlRelationship, _hits: HitTargets, _evt: MouseEvent) => {
      if (linkingModeRef.current) return;
      const dg = dataGraphRef.current;
      if (!dg) return;

      const sel = selectedRef.current;
      if (sel.size > 0) {
        sel.clear();
        setSelectedCount(0);
        setSelectedNodeInfo(null);
      }

      const dgKey = dg.hasEdge(rel.id) ? rel.id : null;
      if (!dgKey) return;
      const [src, tgt] = dg.extremities(dgKey);

      selectedEdgeRef.current = { source: src, target: tgt, dgKey };
      syncSelectedEdge();
      rebuildView();
    },

    onCanvasClick: (_evt: MouseEvent) => {
      // Linking mode: empty-canvas click = cancel.
      if (linkingModeRef.current) {
        linkingSourceRef.current = null;
        setLinkingSourceState(null);
        linkingAnchorRef.current = null;
        lastCursorRef.current = null;
        setLinkingMode(false);
        rebuildView();
        return;
      }
      // Deselect all when click-to-add is OFF.
      if (!clickToAddRef.current) {
        const sel = selectedRef.current;
        const hadEdge = selectedEdgeRef.current !== null;
        if (sel.size > 0 || hadEdge) {
          sel.clear();
          selectedEdgeRef.current = null;
          setSelectedEdgeInfo(null);
          syncSelected();
          rebuildView();
        }
        return;
      }
      // Click-to-add mode: spawn a node connected to selected nodes.
      const dg = dataGraphRef.current;
      if (!dg) return;
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `n${dg.order + 1}-${Date.now()}`;

      dg.addNode(id, {
        x: 0,
        y: 0,
        size: 10,
        label: '',
        color: BASE_COLOR,
        nodeType: 'part' as NodeKind,
      });

      const sel = selectedRef.current;
      const validSelected = [...sel].filter(
        (nid) => nid !== id && dg.hasNode(nid),
      );
      let parents: string[] = [];
      if (validSelected.length > 0) {
        parents = validSelected;
      } else if (dg.order > 1) {
        let bestId: string | null = null;
        let bestD = Infinity;
        dg.forEachNode((nid, a) => {
          if (nid === id) return;
          const dx = 0 - (a.x as number);
          const dy = 0 - (a.y as number);
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            bestId = nid;
          }
        });
        if (bestId) parents = [bestId];
      }
      parents.forEach((p) => {
        if (!dg.hasEdge(id, p)) {
          dg.addEdge(id, p, { edgeType: 'has_part' });
        }
      });

      sel.clear();
      sel.add(id);
      syncSelected();
      setNodeCount(dg.order);
      rebuildView();
      recomputeOnion();
    },

    onNodeDoubleClick: (node: NvlNode, _hits: HitTargets, _evt: MouseEvent) => {
      const dg = dataGraphRef.current;
      if (!dg) return;
      const isGroup = node.id.startsWith('__group:');

      if (isGroup) {
        // EXPAND
        const gk = node.id.replace('__group:', '');
        collapsedRef.current.delete(gk);
        anchorOverrideRef.current.delete(gk);
        rebuildView();
      } else {
        // COLLAPSE
        const t = dg.getNodeAttribute(node.id, 'nodeType') as string | undefined;
        if (!t) return;
        collapsedRef.current.add(t);
        rebuildView();
      }
    },

    onPan: true,
    onZoom: true,
    onDrag: (nodes: NvlNode[]) => {
      // Pin dragged nodes so force layout doesn't reset them.
      const dg = dataGraphRef.current;
      if (dg) {
        for (const n of nodes) {
          if (dg.hasNode(n.id)) {
            dg.setNodeAttribute(n.id, 'x', n.x ?? 0);
            dg.setNodeAttribute(n.id, 'y', n.y ?? 0);
          }
        }
      }
    },
  }), [rebuildView, recomputeOnion, syncSelected, syncSelectedEdge]);

  return (
    <div className={styles.root}>
      {/* NVL canvas surface */}
      <div
        className={styles.surface}
        style={linkingMode ? { cursor: 'crosshair' } : undefined}
      >
        <InteractiveNvlWrapper
          key={dataVersion}
          ref={nvlRef}
          nodes={nvlNodes}
          rels={nvlRels}
          layout="forceDirected"
          nvlOptions={{
            initialZoom: 0.8,
            minZoom: 0.05,
            maxZoom: 4,
            renderer: nvlNodes.length > 300 ? 'webgl' : 'canvas',
            allowDynamicMinZoom: true,
          disableTelemetry: true,
        }}
        nvlCallbacks={{
          onLayoutDone: () => {},
          onError: (e: any) => console.error('[NVL]', e),
        }}
        mouseEventCallbacks={mouseCallbacks}
        />
      </div>

      {/* Ghost edge: rubber-band line while picking target in linking mode */}
      {linkingMode && linkingSourceState && (
        <svg
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        >
          <defs>
            <marker
              id="gc-ghost-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 Z" fill={SELECTION_COLOR} />
            </marker>
          </defs>
          <line
            ref={ghostLineRef}
            stroke={SELECTION_COLOR}
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray="6 4"
            markerEnd="url(#gc-ghost-arrow)"
            opacity={0.85}
          />
        </svg>
      )}

      {/* Right-edge data sources drawer.
          graphId is the project_files row id — handed down so the
          sidebar can persist the selected source against this graph
          instance via /api/graphs.
          onSourceChange feeds the right rail so its data-cloud
          button can morph into the bound source's logo. */}
      <GraphDataSourceSidebar
        open={dataSourceSidebarOpen}
        graphId={graphId}
        onSourceChange={handleSidebarSourceChange}
      />

      {/* Floating action toolbar (top-center) */}
      <GraphCanvasToolbar
        onAddNode={handleAddNode}
        onClearSelection={handleClearSelection}
        onDeleteSelected={handleDeleteSelected}
        onZoomToFit={handleZoomToFit}
        onToggleLinking={handleToggleLinking}
        linkingMode={linkingMode}
        selectedCount={selectedCount}
        hasEdgeSelection={!!selectedEdgeInfo}
      />

      {/* Vertical right rail (top-right). Hosts every right-edge
          drawer toggle: properties (configuration), build, and
          data-cloud (data sources). Slides left to clear whichever
          drawer is open so it stays flush against the outer edge.
          The chevron mirrors any-panel-open state and collapses
          whichever is currently visible. The three drawers are
          mutually exclusive on the right side: opening one closes
          the other two so they never overlap. */}
      <GraphCanvasRightRail
        configOpen={sidebarOpen}
        onToggleConfig={() => {
          setSidebarOpen((v) => {
            const next = !v;
            if (next) {
              setBuildSidebarOpen(false);
              setDataSourceSidebarOpen(false);
            }
            return next;
          });
        }}
        buildOpen={buildSidebarOpen}
        onToggleBuild={() => {
          setBuildSidebarOpen((v) => {
            const next = !v;
            if (next) {
              setSidebarOpen(false);
              setDataSourceSidebarOpen(false);
            }
            return next;
          });
        }}
        dataSourceOpen={dataSourceSidebarOpen}
        onToggleDataSource={() => {
          setDataSourceSidebarOpen((v) => {
            const next = !v;
            if (next) {
              setSidebarOpen(false);
              setBuildSidebarOpen(false);
            }
            return next;
          });
        }}
        dataSourceLogoSrc={selectedSource?.logo ?? null}
      />

      {/* Right-edge build drawer. Edits the schema (label, dataset
          binding, properties, …) of whichever single item is currently
          selected — either one node OR one edge. The selection prop is
          a discriminated union; node selection takes precedence over
          edge selection when both somehow ended up set, although the
          mutual-exclusion logic in syncSelected / clickEdge should
          guarantee that never happens. */}
      <GraphBuildSidebar
        open={buildSidebarOpen}
        onClose={() => setBuildSidebarOpen(false)}
        selection={
          selectedNodeInfo
            ? { kind: 'node', ...selectedNodeInfo }
            : selectedEdgeInfo
            ? { kind: 'edge', ...selectedEdgeInfo }
            : null
        }
        onUpdate={
          selectedNodeInfo ? handleUpdateSelectedNode : handleUpdateSelectedEdge
        }
        userId={userId}
        graphId={graphId}
        credentialId={graphCredentialId}
        catalogStatus={catalogStatus}
        catalogDiagnostics={
          selectedNodeInfo
            ? catalogDiagnostics.filter(
                (d) => d.target.kind === 'node' && d.target.id === selectedNodeInfo.id,
              )
            : selectedEdgeInfo
            ? catalogDiagnostics.filter(
                (d) => d.target.kind === 'edge' && d.target.id === selectedEdgeInfo.id,
              )
            : []
        }
        selectionValidated={
          selectedNodeInfo
            ? validatedNodesRef.current.has(selectedNodeInfo.id)
            : selectedEdgeInfo
            ? validatedEdgesRef.current.has(selectedEdgeInfo.id)
            : false
        }
        onCatalogUpdate={(status, diags) => {
          setCatalogStatus(status);
          catalogDiagnosticsRef.current = diags;
          setCatalogDiagnostics(diags);
        }}
      />

      {/* Right-edge configuration drawer */}
      <GraphSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        activeLayout={'forceDirected'}
        onLayoutChange={() => {}}
        frozenLayout={false}
        onToggleFrozen={() => {}}
        hierarchicalDir={'down'}
        onHierarchicalDirChange={() => {}}
        clickToAdd={clickToAdd}
        onToggleClickToAdd={() => setClickToAdd((v) => !v)}
        onionEnabled={onionEnabled}
        onToggleOnion={() => setOnionEnabled((v) => !v)}
        minLayer={minLayer}
        maxLayer={maxLayer}
        onMinLayerChange={(v) => {
          minLayerRef.current = v;
          setMinLayer(v);
        }}
        onExpandAll={handleExpandAll}
        nodeCount={nodeCount}
        edgeCount={0}
      />
    </div>
  );
}
