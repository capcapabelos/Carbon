// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphCanvas.tsx
// ═══════════════════════════════════════════════════════════════════
// Sigma.js v3 + graphology canvas. Visual language adapted from the
// Ogma playground (light surface, IBM Plex Sans, base/group/selection
// palette, hover/selected/dimmed, edge widths by type, label LOD).
//
// Three structural features wired in here:
//   1. Onion decomposition (Hébert-Dufresne 2016) — colour gradient
//      outer→core + a layer-floor slider that hides shells.
//   2. Native drag & drop + click-stage to create nodes connecting to
//      their two closest neighbours.
//   3. Expand / collapse groups by node `type` (port of the Ogma
//      expand-colapse playground). Double-click on a regular node
//      collapses its group into a virtual super-node; double-click on
//      that super-node expands it again. Implemented with the classic
//      "data graph + view graph" split: Sigma renders a derived
//      `viewGraph` rebuilt from the source-of-truth `dataGraph`
//      whenever topology or collapse state changes.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useUser } from '@clerk/nextjs';
import Graph from 'graphology';
import Sigma from 'sigma';
import { EdgeArrowProgram } from 'sigma/rendering';
import ForceSupervisor from 'graphology-layout-force/worker';
import styles from './graphCanvas.module.css';
import GraphSidebar, { type ForceSettings } from './GraphSidebar';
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
  layerRatio,
  lerpHex,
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
const FONT = "'IBM Plex Sans', system-ui, sans-serif";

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

const EDGE_WIDTH_BY_TYPE: Record<string, number> = {
  has_part: 1.5,
  produced_in: 2,
  produced_by: 0.5,
};

// ── Camera ratio — shared with module-level renderers ───────────
// Updated by the Sigma camera listener so drawEdgeLabelWithBadge
// can scale the font inversely to zoom. Bigger ratio = zoomed out.
let _cameraRatio = 1;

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

// ── Error badge: solid red circle with "!" ──────────────────────
// Fixed 7px radius so every badge looks the same regardless of
// node size. Fully opaque fill + subtle dark stroke for contrast
// against both light and dark backgrounds.
const ERROR_BADGE_R = 7;

function drawErrorBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  nodeSize: number,
): void {
  // Position at bottom-right edge of the node
  const bx = x + nodeSize * 0.7;
  const by = y + nodeSize * 0.55;

  _paintBadge(ctx, bx, by);
}

/** Shared badge painter used by both node and edge renderers. */
function _paintBadge(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
): void {
  const r = ERROR_BADGE_R;

  // Dark ring (sits behind the red fill to give depth)
  ctx.beginPath();
  ctx.arc(bx, by, r + 1, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fill();

  // Solid red fill
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#e53935';
  ctx.fill();

  // White "!" glyph
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${r * 1.3}px ${FONT}`;
  ctx.fillText('!', bx, by + 0.5);
}

// ── Valid badge: emerald circle with a crisp checkmark ─────────
// Same radius as the error badge so both sit at the same anchor
// point and feel like siblings of the same design language.
const VALID_BADGE_R = ERROR_BADGE_R;

function drawValidBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  nodeSize: number,
): void {
  const bx = x + nodeSize * 0.7;
  const by = y + nodeSize * 0.55;
  _paintValidBadge(ctx, bx, by);
}

/** Green check badge — mirror of _paintBadge. */
function _paintValidBadge(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
): void {
  const r = VALID_BADGE_R;

  // Dark ring for depth (matches the error badge)
  ctx.beginPath();
  ctx.arc(bx, by, r + 1, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill();

  // Emerald fill
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#43a047';
  ctx.fill();

  // White checkmark — hand-drawn path for pixel-crisp results
  const s = r * 0.45;             // half-size of the check
  ctx.beginPath();
  ctx.moveTo(bx - s, by);        // left arm start
  ctx.lineTo(bx - s * 0.2, by + s * 0.7);  // bottom vertex
  ctx.lineTo(bx + s, by - s * 0.6);        // right arm tip
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

// ── Custom label renderer: draw label centred inside the node ────
// Sigma's default paints text beside the node. This version measures
// the label, shrinks the font until it fits inside the circle, then
// draws it dead-centre so nodes read like labelled chips.
function drawLabelInside(
  ctx: CanvasRenderingContext2D,
  data: { x: number; y: number; size: number; label: string | null; color: string; hasError?: boolean },
  settings: { labelFont: string; labelWeight: string },
): void {
  const { label, size, x, y } = data;

  // ── Label ──
  if (label) {
    const maxWidth = size * 2 * 0.7;
    let fontSize = size * 0.52;
    const minFontSize = 5;
    ctx.font = `400 ${fontSize}px ${settings.labelFont}`;
    let measured = ctx.measureText(label).width;
    while (measured > maxWidth && fontSize > minFontSize) {
      fontSize -= 0.5;
      ctx.font = `400 ${fontSize}px ${settings.labelFont}`;
      measured = ctx.measureText(label).width;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y);
  }

}

// Hover overlay: slight halo + centred label (same as normal).
function drawHoverInside(
  ctx: CanvasRenderingContext2D,
  data: { x: number; y: number; size: number; label: string | null; color: string; hasError?: boolean },
  settings: { labelFont: string; labelWeight: string },
): void {
  // Halo ring
  ctx.beginPath();
  ctx.arc(data.x, data.y, data.size + 3, 0, Math.PI * 2);
  ctx.closePath();
  ctx.strokeStyle = data.color;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.35;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Label + error badge (reuse the same renderer)
  drawLabelInside(ctx, data, settings);
}

// ── Custom edge label renderer with error badge ─────────────────
// Draws the edge label at the midpoint, plus an error badge if
// the edgeReducer stamped hasError = true.
function drawEdgeLabelWithBadge(
  ctx: CanvasRenderingContext2D,
  edgeData: { label: string | null; color: string; size: number; hasError?: boolean },
  sourceData: { x: number; y: number; size: number },
  targetData: { x: number; y: number; size: number },
  settings: { edgeLabelFont: string; edgeLabelSize: number; edgeLabelWeight: string; edgeLabelColor: { color: string } },
): void {
  const mx = (sourceData.x + targetData.x) / 2;
  const my = (sourceData.y + targetData.y) / 2;

  // Edge angle — flip when the label would render upside-down so
  // text always reads left-to-right.
  let angle = Math.atan2(
    targetData.y - sourceData.y,
    targetData.x - sourceData.x,
  );
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle < -Math.PI / 2) angle += Math.PI;

  // Fixed font size — completely immune to zoom. The label canvas
  // is already in screen pixels so a constant value here means
  // constant pixels on screen no matter the camera ratio.
  const fontSize = settings.edgeLabelSize; // 11
  const lift = 6;

  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(angle);

  // Label sits directly above the edge line, rotated to follow it.
  if (edgeData.label) {
    ctx.font = `${settings.edgeLabelWeight} ${fontSize}px ${settings.edgeLabelFont}`;
    ctx.fillStyle = settings.edgeLabelColor.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(edgeData.label, 0, -lift);
  }


  ctx.restore();
}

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
  const containerRef = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<Sigma | null>(null);

  // Error nodes/edges — Sets built from diagnostics prop so the
  // renderers (closures inside the Sigma init effect) can read them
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

  // Source-of-truth graph (real topology). Sigma never reads this.
  const dataGraphRef = useRef<Graph | null>(null);
  // Derived graph that Sigma actually renders.
  const viewGraphRef = useRef<Graph | null>(null);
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
  // Bridge to the in-effect floor-change animator so component-level
  // handlers (slider) can trigger it without recreating Sigma.
  const animateFloorRef = useRef<((oldMin: number, newMin: number) => void) | null>(null);
  // Bridge to the in-effect supervisor restart so component-level
  // handlers (slider, randomize, run) can kick the layout from outside
  // the effect closure.
  const restartSupervisorRef = useRef<(() => void) | null>(null);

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
    sigmaRef.current?.refresh();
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
  // Sigma fires clickEdge with the *view-graph* edge key, which is
  // distinct from the data-graph key (vg is rebuilt from dg, each
  // rebuild auto-generates fresh keys). Storing endpoints lets the
  // reducer keep matching after rebuilds (same endpoints → same
  // selection), while the cached dgKey gives the cold paths a free
  // O(1) lookup into the source-of-truth graph.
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
  // spawn a node connected to its two closest neighbours. Held in a
  // ref so the Sigma click handler reads the live value through
  // closure without forcing a re-init of the whole effect.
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
  // The source id lives in a ref so the Sigma click handlers can
  // mutate it without re-binding the whole effect; reactive state
  // mirrors the on/off flag for the toolbar's active style.
  const [linkingMode, setLinkingMode] = useState(false);
  const linkingModeRef = useRef(linkingMode);
  useEffect(() => {
    linkingModeRef.current = linkingMode;
  }, [linkingMode]);
  // Source node currently picked in linking mode. Tracked both as a
  // ref (read by the Sigma reducer on every refresh — repaints the
  // halo) AND as React state (gates the JSX of the ghost-edge SVG
  // overlay). The two are kept in lockstep by every write site.
  const linkingSourceRef = useRef<string | null>(null);
  const [linkingSourceState, setLinkingSourceState] = useState<string | null>(
    null,
  );
  // Live cursor position in viewport pixels, used to draw the ghost
  // edge from the source to wherever the user is hovering. Stored in
  // a ref so the redraw stays imperative — React would re-render the
  // whole component on every mousemove otherwise.
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
  // The SVG <line> element of the ghost overlay. Updated directly via
  // setAttribute to keep the hot path React-free.
  const ghostLineRef = useRef<SVGLineElement | null>(null);

  // Redraw the ghost edge from the source node to the live cursor.
  // No-ops when any of the inputs are missing — the effect that wires
  // the listeners only fires when linkingMode + a source are both
  // active, so the regular case has all the pieces in place.
  const redrawGhostLine = useCallback(() => {
    const sigma = sigmaRef.current;
    const line = ghostLineRef.current;
    const sourceId = linkingSourceRef.current;
    const cursor = lastCursorRef.current;
    if (!sigma || !line || !sourceId || !cursor) return;
    const vg = viewGraphRef.current;
    if (!vg || !vg.hasNode(sourceId)) return;
    const sx = vg.getNodeAttribute(sourceId, 'x') as number;
    const sy = vg.getNodeAttribute(sourceId, 'y') as number;
    const srcVp = sigma.graphToViewport({ x: sx, y: sy });
    line.setAttribute('x1', String(srcVp.x));
    line.setAttribute('y1', String(srcVp.y));
    line.setAttribute('x2', String(cursor.x));
    line.setAttribute('y2', String(cursor.y));
  }, []);

  // Force layout settings — defaults calcado from a/force playground.
  const [forceSettings, setForceSettings] = useState<ForceSettings>({
    charge: 5,
    elasticity: 0.9,
    gravity: 0.01,
  });
  const [forceLastRunMs, setForceLastRunMs] = useState<number | null>(null);
  const forceSettingsRef = useRef(forceSettings);
  useEffect(() => {
    forceSettingsRef.current = forceSettings;
  }, [forceSettings]);
  const forceTimerRef = useRef<number | null>(null);

  // ── Live theme + onion refs ───────────────────────────────────
  // The init useEffect builds the Sigma instance + reducers once per
  // graphId. To keep theme/onion changes from forcing a full Sigma
  // teardown (which would wipe dg, the camera, the selection, and
  // every panel that mirrors them), the reducers and event handlers
  // read these two values through refs instead of closure-capturing
  // them. The watcher effects below update the refs, push the new
  // theme into Sigma's live settings, and refresh — no rebuild.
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

  // Stable handle to the latest persistState so the init effect (which
  // owns the supervisor and the drag handlers) can fire it without
  // taking persistState as a dep — that would force Sigma + supervisor
  // recreation every time userId/graphId changes.
  const persistStateRef = useRef(persistState);
  useEffect(() => {
    persistStateRef.current = persistState;
  }, [persistState]);

  // ── Build the view graph from the data graph + collapse state ──
  // Pure rebuild every time. graphology is fast enough for the sizes
  // we deal with here, and this keeps the logic dead simple.
  const rebuildView = useCallback(() => {
    const dg = dataGraphRef.current;
    const vg = viewGraphRef.current;
    if (!dg || !vg) return;

    vg.clear();
    const collapsed = collapsedRef.current;

    // Aggregate per group when collapsed.
    const groupAgg: Record<
      string,
      { count: number; sx: number; sy: number; type: string }
    > = {};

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
        vg.addNode(id, { ...a });
      }
    });

    // Pass 2 — materialise virtual group nodes.
    for (const type of Object.keys(groupAgg)) {
      const g = groupAgg[type];
      const anchor = anchorOverrideRef.current.get(type);
      vg.addNode(`__group:${type}`, {
        x: anchor ? anchor.x : g.sx / g.count,
        y: anchor ? anchor.y : g.sy / g.count,
        size: 14 + Math.sqrt(g.count) * 4,
        label: `${type} (${g.count})`,
        color: TYPE_COLOR[type as NodeKind] || GROUP_COLOR,
        isGroup: true,
        groupKey: type,
        groupCount: g.count,
      });
    }

    // Helper: which view-node a real id maps to.
    const remap = (id: string): string => {
      const t = dg.getNodeAttribute(id, 'nodeType') as string | undefined;
      if (t && collapsed.has(t)) return `__group:${t}`;
      return id;
    };

    // Pass 3 — edges, with self-loop & dedup guard.
    dg.forEachEdge((edgeKey, attrs, source, target) => {
      const s = remap(source);
      const t = remap(target);
      // Self-loops on group super-nodes are noise — skip those, but
      // allow real self-loops (same concrete node) through.
      if (s === t && s.startsWith('__group:')) return;
      vg.addEdgeWithKey(edgeKey, s, t, { ...attrs });
    });

    sigmaRef.current?.refresh();
  }, []);

  // Recompute onion on the *data* graph (real topology, not the
  // collapsed view) and refresh.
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
    sigmaRef.current?.refresh();
  }, []);

  // ── Init ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current) return;

    // Theme + onion-enabled used to live as closure-captured locals
    // here, which forced this effect's deps to include darkMode and
    // onionEnabled — so any toggle wiped dg/sigma. They now live in
    // refs that the reducers + event handlers read live; this effect
    // only seeds the refs from the latest values for the very first
    // render of this Sigma instance.
    themeRef.current = resolveTheme(darkMode);
    onionEnabledRef.current = onionEnabled;

    // ── Source-of-truth seed ──────────────────────────────────────
    // "Start from scratch" lands the user on a pristine canvas with a
    // single seed node — the first stone. Everything else (more nodes,
    // edges, groups, onion shells) grows organically from this anchor
    // through user interaction (clickStage to create, drag to arrange).
    const dg = new Graph({ multi: true, type: 'directed' });
    dg.addNode('seed', {
      x: 0,
      y: 0,
      size: 18,
      label: '',
      color: BASE_COLOR,
      nodeType: 'part' as NodeKind,
    });

    dataGraphRef.current = dg;

    // The view starts as a 1:1 copy of the data graph.
    const vg = new Graph({ multi: true, type: 'directed' });
    viewGraphRef.current = vg;

    const sigma = new Sigma(vg, containerRef.current, {
      // Tab content can mount before its flex parent has reported a
      // measured height (CSS settles one frame later). Sigma will
      // recover on the next resize/refresh, so we just opt out of the
      // hard zero-dimensions assertion instead of fighting layout.
      allowInvalidContainer: true,
      // Edge events are off by default in Sigma 3 (cheaper hit-test).
      // Turn them on so the canvas can dispatch clickEdge → the build
      // sidebar uses that to switch into edge-config mode.
      enableEdgeEvents: true,
      renderLabels: true,
      renderEdgeLabels: true,
      labelColor: { color: themeRef.current.label },
      edgeLabelColor: { color: themeRef.current.label },
      edgeLabelFont: FONT,
      edgeLabelSize: 11,
      edgeLabelWeight: '500',
      labelFont: FONT,
      labelSize: 12,
      labelWeight: '500',
      labelRenderedSizeThreshold: 12, // dense seed → labels off by default
      // Draw node labels centred inside the circle instead of beside it.
      defaultDrawNodeLabel: drawLabelInside as any,
      defaultDrawNodeHover: drawHoverInside as any,
      defaultDrawEdgeLabel: drawEdgeLabelWithBadge as any,
      defaultNodeColor: BASE_COLOR,
      defaultEdgeColor: themeRef.current.grey,
      // Edges render as directed arrows by default. The arrow program
      // ships with sigma/rendering and is the canonical "directed
      // graph" affordance — every edge points from source → target so
      // the user reads relationship direction at a glance instead of
      // having to infer it from the connected nodes.
      defaultEdgeType: 'arrow',
      edgeProgramClasses: {
        arrow: EdgeArrowProgram,
      },
      minCameraRatio: 0.1,
      maxCameraRatio: 10,

      nodeReducer: (node, data) => {
        const res = { ...data };
        // The `highlighted` attribute is overloaded: handleAddNode sets
        // it on freshly-spawned nodes so the force supervisor's
        // isNodeFixed predicate keeps them static, but we don't want
        // that pin to leak into the renderer as a visible halo. The
        // supervisor reads directly from vg attributes (not from this
        // reducer's output), so suppressing it here only affects how
        // the node is drawn — it stays pinned. The hover / selection
        // branches below explicitly re-set res.highlighted = true so
        // those affordances are preserved. The drag handler is also
        // preserved: while a node is being dragged, draggedNode === node
        // and the ring stays as live-interaction feedback.
        res.highlighted = draggedNode === node;
        const isGroup = !!data.isGroup;
        const onion = onionRef.current;

        // Virtual group nodes — simple type colour, no onion, no filter.
        if (isGroup) {
          res.color = data.color as string;
          res.label = data.label as string;
          if (hoveredRef.current === node) {
            res.size = (data.size ?? 14) * 1.05;
            res.highlighted = true;
          }
          // Selection: colour-only affordance. We deliberately do NOT
          // set res.highlighted here — Sigma's defaultDrawNodeHover
          // always renders a small label-box rectangle attached to the
          // node when label is a string (even ''), which leaves a
          // "notch" sticking out of the selected node. The colour swap
          // to SELECTION_COLOR is enough to read as "picked".
          if (selectedRef.current.has(node)) {
            res.color = SELECTION_COLOR;
          }
          return res;
        }

        const nodeLayer = onion.layers[node] ?? 0;
        const onionOn = onionEnabledRef.current;
        const themeNow = themeRef.current;

        const fadeAlpha = (data.fadeAlpha as number | undefined) ?? 1;
        if (
          onionOn &&
          nodeLayer < minLayerRef.current &&
          fadeAlpha <= 0.02
        ) {
          res.hidden = true;
          return res;
        }

        if (onionOn && onion.maxLayer > 1) {
          const t = layerRatio(nodeLayer, onion.maxLayer);
          res.color = lerpHex(themeNow.onionOuter, themeNow.onionCore, t);
          res.size = (8 + 8 * t) * fadeAlpha;
        } else if (onionOn) {
          res.size = (res.size ?? 10) * fadeAlpha;
        }

        const dg = dataGraphRef.current;
        // Dim-others only fires for a single focal node — either the
        // hovered one, or (if no hover) a single selection. With
        // multi-selection active we leave neighbours alone so the
        // user can see all picks at once.
        const sel = selectedRef.current;
        const singleSel = sel.size === 1 ? sel.values().next().value : null;
        const focus = hoveredRef.current || singleSel;
        if (focus && dg && focus !== node && dg.hasNode(focus) && dg.hasNode(node)) {
          if (!dg.areNeighbors(focus, node)) {
            res.color = themeNow.inactive;
            res.label = '';
          }
        }
        if (hoveredRef.current === node) {
          res.size = (res.size ?? 10) * 1.05;
          res.highlighted = true;
        }
        // Selection: colour-only affordance — see the matching note in
        // the isGroup branch above for why res.highlighted stays false.
        if (sel.has(node)) {
          res.color = SELECTION_COLOR;
        }
        // Linking source pick: same colour treatment as a selection
        // so the user immediately sees which node will be the source
        // when they click the second one.
        if (linkingSourceRef.current === node) {
          res.color = SELECTION_COLOR;
        }

        return res;
      },

      edgeReducer: (edge, data) => {
        const res = { ...data };
        const themeNow = themeRef.current;
        const type = data.edgeType as string | undefined;
        res.size = EDGE_WIDTH_BY_TYPE[type ?? ''] ?? 0.5;
        res.color = themeNow.grey;

        const vg = viewGraphRef.current;
        if (!vg) return res;

        // Onion shell filtering — only on real-real edges.
        if (onionEnabledRef.current) {
          const [s, t] = vg.extremities(edge);
          const sIsG = vg.getNodeAttribute(s, 'isGroup');
          const tIsG = vg.getNodeAttribute(t, 'isGroup');
          if (!sIsG && !tIsG) {
            const sl = onionRef.current.layers[s] ?? 0;
            const tl = onionRef.current.layers[t] ?? 0;
            if (sl < minLayerRef.current || tl < minLayerRef.current) {
              res.hidden = true;
              return res;
            }
          }
        }

        // Highlight any edge incident to a hovered node OR any node in
        // the selection set; everything else fades out.
        const sel = selectedRef.current;
        const hov = hoveredRef.current;
        if (hov || sel.size > 0) {
          const [s, t] = vg.extremities(edge);
          const incident =
            s === hov || t === hov || sel.has(s) || sel.has(t);
          if (incident) {
            res.color = themeNow.label;
            res.size = (res.size ?? 0.5) * 1.05;
          } else {
            res.color = themeNow.edgeInactive;
          }
        }

        // Edge selection: paint the picked edge with the same cyan
        // affordance as nodes, plus a small thickness bump so it
        // jumps out even with the dimming above. Wins over the
        // incident-fade rule when both apply.
        //
        // Match by edge key. rebuildView now preserves dg keys in vg
        // via addEdgeWithKey, so the vg key IS the dgKey — stable
        // across rebuilds and unique per parallel edge.
        const selEdge = selectedEdgeRef.current;
        if (selEdge && edge === selEdge.dgKey) {
          res.color = SELECTION_COLOR;
          res.size = (res.size ?? 0.5) * 1.2;
        }

        return res;
      },
    });

    // ── Hover / select ────────────────────────────────────────────
    sigma.on('enterNode', ({ node }) => {
      hoveredRef.current = node;
      sigma.refresh();
    });
    sigma.on('leaveNode', () => {
      hoveredRef.current = null;
      sigma.refresh();
    });
    sigma.on('clickNode', ({ node, event }) => {
      // ── Linking mode short-circuits selection ───────────────
      // First click captures the source node, second click on a
      // different node creates the directed edge and exits the mode.
      // Clicking the same node twice cancels the partial pick (so
      // the user can change their mind without leaving the mode).
      if (linkingModeRef.current) {
        const dg = dataGraphRef.current;
        if (!dg) return;
        const sourceId = linkingSourceRef.current;
        if (sourceId === null) {
          // No source yet — capture this one and let the reducer
          // paint it with the selection halo as feedback. Seed the
          // cursor ref at the source's viewport position so the
          // ghost line starts as a 0-length stub anchored to the
          // node, before the first mousemove fires.
          linkingSourceRef.current = node;
          setLinkingSourceState(node);
          if (vg.hasNode(node)) {
            const sx = vg.getNodeAttribute(node, 'x') as number;
            const sy = vg.getNodeAttribute(node, 'y') as number;
            const vp = sigma.graphToViewport({ x: sx, y: sy });
            lastCursorRef.current = { x: vp.x, y: vp.y };
          }
          sigma.refresh();
          return;
        }
        // Source + target — create the edge. Self-loops (sourceId ===
        // node) and parallel edges are both allowed so the user can
        // model reflexive and multi-relationships.
        {
          // ── Snapshot live positions back to dg ─────────────
          // Same protection as handleAddNode: the supervisor only
          // syncs vg → dg on convergence, so without this snapshot
          // any rebuild path would yank everything to its last-
          // converged spot. Pre-empt that by mirroring positions
          // first; the rebuild fallback below stays harmless.
          vg.forEachNode((id, a) => {
            if (a.isGroup) return;
            if (dg.hasNode(id)) {
              dg.setNodeAttribute(id, 'x', a.x);
              dg.setNodeAttribute(id, 'y', a.y);
            }
          });

          const edgeAttrs = { edgeType: 'has_part' };
          const newEdgeKey = dg.addEdge(sourceId, node, edgeAttrs);

          // ── Surgical view-graph update ─────────────────────
          // Mirror the new edge into vg with the same key so
          // click-edge resolution stays consistent.
          const collapsed = collapsedRef.current;
          const dgSrcType = dg.getNodeAttribute(sourceId, 'nodeType') as
            | string
            | undefined;
          const dgTgtType = dg.getNodeAttribute(node, 'nodeType') as
            | string
            | undefined;
          const sourceCollapsed = !!dgSrcType && collapsed.has(dgSrcType);
          const targetCollapsed = !!dgTgtType && collapsed.has(dgTgtType);
          if (sourceCollapsed || targetCollapsed) {
            rebuildView();
          } else if (vg.hasNode(sourceId) && vg.hasNode(node)) {
            vg.addEdgeWithKey(newEdgeKey, sourceId, node, { ...edgeAttrs });
          }

          recomputeOnion();
          persistStateRef.current?.();
        }
        linkingSourceRef.current = null;
        setLinkingSourceState(null);
        lastCursorRef.current = null;
        setLinkingMode(false);
        sigma.refresh();
        return;
      }

      // Modifier-aware multi-select. Plain click → exclusive (replace).
      // Ctrl/Cmd/Shift+click → toggle this node in the existing set.
      const orig = (event as { original?: MouseEvent }).original;
      const additive = !!(orig && (orig.ctrlKey || orig.metaKey || orig.shiftKey));
      const sel = selectedRef.current;
      if (additive) {
        if (sel.has(node)) sel.delete(node);
        else sel.add(node);
      } else {
        sel.clear();
        sel.add(node);
      }
      // syncSelected handles the mutual exclusion with edge selection.
      syncSelected();
      sigma.refresh();
    });

    // ── Click edge to select an edge ──────────────────────────────
    // Edge selection is mutually exclusive with node selection: a
    // single click on an edge clears any node picks and projects the
    // edge into the build sidebar via syncSelectedEdge. Ignored in
    // linking mode so the rubber-band gesture isn't disrupted.
    //
    // IMPORTANT: Sigma fires `clickEdge` with the *view-graph* edge
    // key. The view graph is rebuilt from the data graph on every
    // expand/collapse / onion toggle, so its keys are auto-generated
    // and therefore unstable across rebuilds. We translate the click
    // into the data-graph identity right here so the rest of the
    // pipeline (sidebar projection, reducer highlight, delete/update)
    // operates on stable keys:
    //   • source/target endpoints — survive every vg rebuild and let
    //     the reducer match the picked edge after each refresh
    //   • dgKey — the matching edge key in the data graph; gives the
    //     cold paths an O(1) lookup into the source of truth.
    sigma.on('clickEdge', ({ edge }) => {
      if (linkingModeRef.current) return;
      const vg = viewGraphRef.current;
      const dg = dataGraphRef.current;
      if (!vg || !dg || !vg.hasEdge(edge)) return;

      const sel = selectedRef.current;
      if (sel.size > 0) {
        sel.clear();
        // Mirror the count + clear node info before reading the edge.
        setSelectedCount(0);
        setSelectedNodeInfo(null);
      }

      const [src, tgt] = vg.extremities(edge);
      // The vg and dg share the same edge keys (rebuildView and the
      // linking handler both use addEdgeWithKey), so the clicked vg
      // key IS the dg key — no endpoint-based guesswork needed.
      const dgKey = dg.hasEdge(edge) ? edge : dg.edges(src, tgt)[0];
      if (!dgKey) return;

      selectedEdgeRef.current = { source: src, target: tgt, dgKey };
      syncSelectedEdge();
      sigma.refresh();
    });

    // ── Drag & drop ───────────────────────────────────────────────
    let draggedNode: string | null = null;
    let isDragging = false;

    sigma.on('downNode', (e) => {
      isDragging = true;
      draggedNode = e.node;
      vg.setNodeAttribute(draggedNode, 'highlighted', true);
      if (!sigma.getCustomBBox()) sigma.setCustomBBox(sigma.getBBox());
    });

    sigma.on('moveBody', ({ event }) => {
      if (!isDragging || !draggedNode) return;
      const pos = sigma.viewportToGraph(event);
      const prevX = vg.getNodeAttribute(draggedNode, 'x') as number;
      const prevY = vg.getNodeAttribute(draggedNode, 'y') as number;
      const dx = pos.x - prevX;
      const dy = pos.y - prevY;

      vg.setNodeAttribute(draggedNode, 'x', pos.x);
      vg.setNodeAttribute(draggedNode, 'y', pos.y);

      // Sync back to dataGraph so expand/collapse keeps positions.
      const dg = dataGraphRef.current;
      if (dg) {
        if (vg.getNodeAttribute(draggedNode, 'isGroup')) {
          // Move the whole member set by the same delta.
          const gk = vg.getNodeAttribute(draggedNode, 'groupKey') as string;
          dg.forEachNode((n, a) => {
            if (a.nodeType === gk) {
              dg.setNodeAttribute(n, 'x', a.x + dx);
              dg.setNodeAttribute(n, 'y', a.y + dy);
            }
          });
          // Keep the anchor in sync so future rebuilds keep this spot.
          anchorOverrideRef.current.set(gk, { x: pos.x, y: pos.y });
        } else if (dg.hasNode(draggedNode)) {
          dg.setNodeAttribute(draggedNode, 'x', pos.x);
          dg.setNodeAttribute(draggedNode, 'y', pos.y);
        }
      }

      event.preventSigmaDefault();
      event.original.preventDefault();
      event.original.stopPropagation();
    });

    const handleUp = () => {
      const wasDragging = !!draggedNode;
      if (draggedNode && vg.hasNode(draggedNode)) {
        vg.removeNodeAttribute(draggedNode, 'highlighted');
      }
      isDragging = false;
      draggedNode = null;
      // Position changed → autosave (debounced). Guard against false
      // positives from a downNode/upNode pair with no movement: even
      // a no-op drag still goes through here, but persistState is
      // debounced so the cost of an extra coalesced save is nil.
      if (wasDragging) persistStateRef.current?.();
    };
    sigma.on('upNode', handleUp);
    sigma.on('upStage', handleUp);

    // ── Click stage to create a node ──────────────────────────────
    // Behaviour:
    //   • gated by the "click to add" sidebar toggle
    //   • position = exact click coord (no auto-layout, layout stays
    //     static — the supervisor is NOT kicked here)
    //   • parents = currently-selected nodes; falls back to the single
    //     nearest existing node when nothing is selected
    //   • the freshly-created node replaces the selection so repeated
    //     clicks naturally extend a chain
    sigma.on('clickStage', ({ event }) => {
      // ── Linking mode: empty-stage click = cancel the in-flight
      // pick AND exit the mode entirely. Same gesture the user uses
      // to dismiss the build sidebar deselect, applied here as a
      // single "abandon linking" affordance.
      if (linkingModeRef.current) {
        linkingSourceRef.current = null;
        setLinkingSourceState(null);
        lastCursorRef.current = null;
        setLinkingMode(false);
        sigma.refresh();
        return;
      }
      // When click-to-add mode is OFF (the default), an empty-canvas
      // click is a deselect-all gesture: drop every selected node OR
      // edge and refresh so the colour-only selection affordance
      // disappears. We bail before touching click-to-add so the
      // existing creation path keeps owning the selection semantics
      // for that mode.
      if (!clickToAddRef.current) {
        const sel = selectedRef.current;
        const hadEdge = selectedEdgeRef.current !== null;
        if (sel.size > 0 || hadEdge) {
          sel.clear();
          selectedEdgeRef.current = null;
          setSelectedEdgeInfo(null);
          syncSelected();
          sigma.refresh();
        }
        return;
      }
      const dg = dataGraphRef.current;
      if (!dg) return;
      const coord = sigma.viewportToGraph({ x: event.x, y: event.y });
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `n${dg.order + 1}-${Date.now()}`;

      dg.addNode(id, {
        x: coord.x,
        y: coord.y,
        size: 18,
        label: '',
        color: BASE_COLOR,
        nodeType: 'part' as NodeKind,
      });

      // Decide which existing nodes the new one connects to.
      const sel = selectedRef.current;
      const validSelected = [...sel].filter(
        (nid) => nid !== id && dg.hasNode(nid)
      );

      let parents: string[] = [];
      if (validSelected.length > 0) {
        parents = validSelected;
      } else if (dg.order > 1) {
        // Nearest single neighbour fallback.
        let bestId: string | null = null;
        let bestD = Infinity;
        dg.forEachNode((nid, a) => {
          if (nid === id) return;
          const dx = coord.x - (a.x as number);
          const dy = coord.y - (a.y as number);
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

      // Auto-select the new node (exclusive) so the next click extends
      // the chain off of it.
      sel.clear();
      sel.add(id);
      syncSelected();

      setNodeCount(dg.order);
      rebuildView();
      recomputeOnion();
    });

    // ── Tween helper ──────────────────────────────────────────────
    // requestAnimationFrame-driven position interpolation. Used by
    // collapse (members fly into the anchor) and expand (members fan
    // out from the anchor to their dataGraph positions). quadInOut
    // matches the Ogma playground's setAnimation easing.
    let tweenRaf = 0;
    const easeQuadInOut = (t: number) =>
      t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    type TweenStep = {
      nodeId: string;
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
    };
    const runTween = (steps: TweenStep[], duration: number, onDone?: () => void) => {
      if (steps.length === 0) {
        onDone?.();
        return;
      }
      if (tweenRaf) cancelAnimationFrame(tweenRaf);
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const k = easeQuadInOut(t);
        for (const s of steps) {
          if (!vg.hasNode(s.nodeId)) continue;
          vg.setNodeAttribute(s.nodeId, 'x', s.fromX + (s.toX - s.fromX) * k);
          vg.setNodeAttribute(s.nodeId, 'y', s.fromY + (s.toY - s.fromY) * k);
        }
        sigma.refresh();
        if (t < 1) {
          tweenRaf = requestAnimationFrame(tick);
        } else {
          tweenRaf = 0;
          onDone?.();
        }
      };
      tweenRaf = requestAnimationFrame(tick);
    };

    // ── Expand / collapse on double click (animated) ──────────────
    sigma.on('doubleClickNode', ({ node, event }) => {
      // Stop Sigma's default zoom-on-doubleclick.
      event.preventSigmaDefault();
      event.original?.preventDefault?.();

      const dg = dataGraphRef.current;
      if (!dg) return;
      const isGroup = vg.getNodeAttribute(node, 'isGroup');

      if (isGroup) {
        // ── EXPAND ──
        // The virtual node's current position becomes the launch
        // point. Remove the collapse, rebuild, override the freshly
        // re-emitted member positions to start at the anchor, then
        // tween them to their dataGraph homes.
        const gk = vg.getNodeAttribute(node, 'groupKey') as string;
        const vx = vg.getNodeAttribute(node, 'x') as number;
        const vy = vg.getNodeAttribute(node, 'y') as number;

        collapsedRef.current.delete(gk);
        anchorOverrideRef.current.delete(gk);
        rebuildView();

        const steps: TweenStep[] = [];
        dg.forEachNode((id, a) => {
          if (a.nodeType === gk && vg.hasNode(id)) {
            vg.setNodeAttribute(id, 'x', vx);
            vg.setNodeAttribute(id, 'y', vy);
            steps.push({
              nodeId: id,
              fromX: vx,
              fromY: vy,
              toX: a.x as number,
              toY: a.y as number,
            });
          }
        });
        // Pause supervisor during the fan-out tween, then hand control
        // back to the live simulation so the freshly expanded members
        // can settle naturally.
        if (supervisor) supervisor.stop();
        runTween(steps, 450, () => {
          restartSupervisor();
        });
      } else {
        // ── COLLAPSE ──
        // Anchor the future virtual at the clicked node's position so
        // the user's mental model is preserved (no jump to centroid),
        // tween every sibling toward that anchor, *then* rebuild.
        const t = dg.getNodeAttribute(node, 'nodeType') as string | undefined;
        if (!t) return;
        const ax = vg.getNodeAttribute(node, 'x') as number;
        const ay = vg.getNodeAttribute(node, 'y') as number;

        const steps: TweenStep[] = [];
        dg.forEachNode((id, a) => {
          if (a.nodeType === t && vg.hasNode(id)) {
            steps.push({
              nodeId: id,
              fromX: vg.getNodeAttribute(id, 'x') as number,
              fromY: vg.getNodeAttribute(id, 'y') as number,
              toX: ax,
              toY: ay,
            });
          }
        });

        // Pause the live simulation while the collapse tween plays so
        // the supervisor doesn't fight the manual interpolation.
        if (supervisor) supervisor.stop();
        runTween(steps, 450, () => {
          collapsedRef.current.add(t);
          anchorOverrideRef.current.set(t, { x: ax, y: ay });
          rebuildView();
          restartSupervisor();
        });
      }
    });

    // ── Continuous force-layout supervisor ────────────────────────
    // graphology-layout-force/worker keeps internal state (velocity,
    // alpha decay) across ticks and steps the simulation in a real
    // worker. This is the canonical Sigma pattern for live, jitter-
    // free physics — the same one the playground drag-and-drop
    // example uses, and the closest analogue to Ogma's
    // `layouts.force({duration})` which also runs the simulation
    // continuously and animates as it goes.
    let supervisor: ForceSupervisor | null = null;
    let supervisorStart = 0;

    const buildSettings = () => {
      const s = forceSettingsRef.current;
      return {
        repulsion: s.charge * 0.02,
        inertia: Math.max(0.05, Math.min(0.95, 1 - s.elasticity)),
        gravity: s.gravity * 0.05,
        maxMove: 200,
      };
    };

    const createSupervisor = () => {
      supervisorStart = Date.now();
      return new ForceSupervisor(vg, {
        // Highlighted = currently being dragged → fix in place. Same
        // pattern as the official Sigma drag-and-drop recipe.
        isNodeFixed: (_id, attr) => !!attr.highlighted,
        settings: buildSettings(),
        onConverged: () => {
          if (supervisor) supervisor.stop();
          // Sync settled positions back to the data graph so future
          // expand/collapse/rebuild lands on the equilibrium.
          const dg = dataGraphRef.current;
          if (dg) {
            vg.forEachNode((id, a) => {
              if (a.isGroup) return;
              if (dg.hasNode(id)) {
                dg.setNodeAttribute(id, 'x', a.x);
                dg.setNodeAttribute(id, 'y', a.y);
              }
            });
          }
          setForceLastRunMs(Date.now() - supervisorStart);
          // Persist the settled equilibrium so a refresh restores
          // the layout the user actually sees, not the pre-bloom one.
          persistStateRef.current?.();
        },
      });
    };

    const restartSupervisor = () => {
      if (supervisor) {
        supervisor.stop();
        supervisor.kill();
      }
      supervisor = createSupervisor();
      supervisor.start();
    };
    restartSupervisorRef.current = restartSupervisor;

    // ── Floor-change fade animation ───────────────────────────────
    // When the layer floor moves (slider or wheel), nodes that cross
    // the boundary fade in/out instead of popping. Echoes the
    // setAnimation({duration, easing:'quadraticInOut'}) behaviour from
    // the a/onion playground.
    let alphaRaf = 0;
    const animateFloorChange = (oldMin: number, newMin: number) => {
      if (oldMin === newMin) return;
      const onion = onionRef.current;
      const affected: { id: string; from: number; to: number }[] = [];

      if (newMin > oldMin) {
        // Disappearing: nodes whose layer is in [oldMin, newMin).
        vg.forEachNode((id, a) => {
          if (a.isGroup) return;
          const layer = onion.layers[id] ?? 0;
          if (layer >= oldMin && layer < newMin) {
            const cur = (a.fadeAlpha as number | undefined) ?? 1;
            affected.push({ id, from: cur, to: 0 });
          }
        });
      } else {
        // Appearing: nodes whose layer is in [newMin, oldMin).
        vg.forEachNode((id, a) => {
          if (a.isGroup) return;
          const layer = onion.layers[id] ?? 0;
          if (layer >= newMin && layer < oldMin) {
            const cur = (a.fadeAlpha as number | undefined) ?? 0;
            vg.setNodeAttribute(id, 'fadeAlpha', cur);
            affected.push({ id, from: cur, to: 1 });
          }
        });
      }

      if (affected.length === 0) return;
      if (alphaRaf) cancelAnimationFrame(alphaRaf);
      const start = performance.now();
      const dur = 320;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / dur);
        const k = easeQuadInOut(t);
        for (const a of affected) {
          if (!vg.hasNode(a.id)) continue;
          vg.setNodeAttribute(a.id, 'fadeAlpha', a.from + (a.to - a.from) * k);
        }
        sigma.refresh();
        if (t < 1) {
          alphaRaf = requestAnimationFrame(tick);
        } else {
          alphaRaf = 0;
        }
      };
      alphaRaf = requestAnimationFrame(tick);
    };
    animateFloorRef.current = animateFloorChange;

    // ── Zoom-driven onion floor ───────────────────────────────────
    // Mirrors the a/onion playground's `getMinLayer = round(2/zoom)`
    // recipe. Sigma's camera exposes `ratio` which behaves inversely
    // to Ogma's zoom (bigger ratio → zoomed out), so the formula
    // becomes `round(ratio * k)`. Throttled to ~60 ms to avoid
    // refreshing the reducer on every wheel tick.
    const camera = sigma.getCamera();
    const ZOOM_K = 1.2; // how aggressively zoom peels shells
    let zoomTimeout: number | null = null;
    let lastDerived = Math.round(camera.ratio * ZOOM_K);

    const computeDesired = () => {
      const max = onionRef.current.maxLayer;
      if (max <= 1) return 0;
      return Math.max(
        0,
        Math.min(max - 1, Math.round(camera.ratio * ZOOM_K))
      );
    };

    const onCameraUpdated = () => {
      _cameraRatio = camera.ratio;
      if (!onionEnabledRef.current) return;
      const derived = computeDesired();
      // Only react when the *zoom-derived* layer actually moves. This
      // makes panning (ratio unchanged) a no-op AND keeps a manual
      // slider value untouched until the wheel actually crosses into
      // a different layer bucket.
      if (derived === lastDerived) return;
      lastDerived = derived;
      if (zoomTimeout != null) return;
      zoomTimeout = window.setTimeout(() => {
        zoomTimeout = null;
        if (derived === minLayerRef.current) return;
        const old = minLayerRef.current;
        minLayerRef.current = derived;
        setMinLayer(derived);
        animateFloorChange(old, derived);
      }, 60);
    };
    camera.on('updated', onCameraUpdated);

    sigmaRef.current = sigma;
    setNodeCount(dg.order);
    rebuildView();
    const initial = onionDecomposition(dg);
    onionRef.current = initial;
    setMaxLayer(initial.maxLayer);

    // Pin a custom bbox so a single-node graph has a real coordinate
    // frame; without this Sigma's auto-fit on a degenerate bbox lands
    // the camera in an awkward zoom and the node looks tiny/offset.
    // Heavy initial zoom (ratio 0.35) so the seed node feels like a
    // hero anchor rather than a speck. Pre-select it so it adopts the
    // selection halo and reads as "your starting piece".
    sigma.setCustomBBox({ x: [-100, 100], y: [-100, 100] });
    sigma.getCamera().setState({ x: 0.5, y: 0.5, ratio: 0.35, angle: 0 });
    _cameraRatio = 0.35;
    selectedRef.current = new Set(['seed']);
    syncSelected();
    sigma.refresh();

    // ── Validation badges — drawn every frame on top of everything ──
    // Completely decoupled from labels / thresholds / forceLabel.
    // Reads error/valid refs directly on each frame.
    const onAfterRender = () => {
      const labelCanvas = (sigma as any).elements?.labels as HTMLCanvasElement | undefined;
      if (!labelCanvas) return;
      const ctx = labelCanvas.getContext('2d');
      if (!ctx) return;

      const errNodes = errorNodesRef.current;
      const errEdges = errorEdgesRef.current;
      const okNodes  = validNodesRef.current;
      const okEdges  = validEdgesRef.current;

      const hasAny =
        errNodes.size + errEdges.size + okNodes.size + okEdges.size > 0;
      if (!hasAny) return;

      // ── Node badges ──
      errNodes.forEach((nodeId) => {
        const dd = sigma.getNodeDisplayData(nodeId);
        if (!dd || dd.hidden) return;
        const vp = sigma.framedGraphToViewport(dd);
        const size = sigma.scaleSize(dd.size);
        drawErrorBadge(ctx, vp.x, vp.y, size);
      });

      okNodes.forEach((nodeId) => {
        const dd = sigma.getNodeDisplayData(nodeId);
        if (!dd || dd.hidden) return;
        const vp = sigma.framedGraphToViewport(dd);
        const size = sigma.scaleSize(dd.size);
        drawValidBadge(ctx, vp.x, vp.y, size);
      });

      // ── Edge badges ──
      const currentVg = viewGraphRef.current;
      if (currentVg) {
        const edgeMid = (edgeId: string) => {
          if (!currentVg.hasEdge(edgeId)) return null;
          const [src, tgt] = currentVg.extremities(edgeId);
          const sd = sigma.getNodeDisplayData(src);
          const td = sigma.getNodeDisplayData(tgt);
          if (!sd || !td || sd.hidden || td.hidden) return null;
          const svp = sigma.framedGraphToViewport(sd);
          const tvp = sigma.framedGraphToViewport(td);
          return { x: (svp.x + tvp.x) / 2, y: (svp.y + tvp.y) / 2 };
        };

        // Badges sit slightly below and to the right of the edge
        // midpoint so they don't collide with the label sigma draws
        // right on top of the edge line.
        const EDGE_BADGE_DX = 10;
        const EDGE_BADGE_DY = 14;
        errEdges.forEach((edgeId) => {
          const m = edgeMid(edgeId);
          if (m) _paintBadge(ctx, m.x + EDGE_BADGE_DX, m.y + EDGE_BADGE_DY);
        });

        okEdges.forEach((edgeId) => {
          const m = edgeMid(edgeId);
          if (m) _paintValidBadge(ctx, m.x + EDGE_BADGE_DX, m.y + EDGE_BADGE_DY);
        });
      }
    };
    sigma.on('afterRender', onAfterRender);

    // Auto-bloom on first mount so the user lands on a graph already
    // unfurling instead of a tight clump.
    restartSupervisor();

    return () => {
      sigma.removeListener('afterRender', onAfterRender);
      camera.removeListener('updated', onCameraUpdated);
      if (zoomTimeout != null) clearTimeout(zoomTimeout);
      if (tweenRaf) cancelAnimationFrame(tweenRaf);
      if (alphaRaf) cancelAnimationFrame(alphaRaf);
      if (supervisor) supervisor.kill();
      animateFloorRef.current = null;
      restartSupervisorRef.current = null;
      sigma.kill();
      vg.clear();
      dg.clear();
      sigmaRef.current = null;
      viewGraphRef.current = null;
      dataGraphRef.current = null;
      hoveredRef.current = null;
      selectedRef.current = new Set();
      collapsedRef.current = new Set();
    };
    // Theme and onion are now read live via themeRef / onionEnabledRef,
    // so this effect only needs to re-run on graphId change. Toggling
    // dark mode or the onion shell no longer wipes dg / sigma / the
    // selection / the camera — see the watcher effects below.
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
  // When dark mode flips, push the new theme into the refs (so the
  // next reducer tick sees it) AND into Sigma's live settings (the
  // ones that are construction-time only and need an explicit
  // setSetting call to refresh). A single sigma.refresh() at the end
  // repaints the canvas without rebuilding any of it.
  useEffect(() => {
    themeRef.current = resolveTheme(darkMode);
    const sigma = sigmaRef.current;
    if (!sigma) return;
    sigma.setSetting('labelColor', { color: themeRef.current.label });
    sigma.setSetting('defaultEdgeColor', themeRef.current.grey);
    sigma.refresh();
  }, [darkMode]);

  // Same idea for the onion toggle: the reducers consult the ref on
  // every render, so we just bump the ref and force a refresh. The
  // node/edge layer recomputation (recomputeOnion) is owned by the
  // sidebar's onToggleOnion handler, not here, so this stays minimal.
  useEffect(() => {
    onionEnabledRef.current = onionEnabled;
    sigmaRef.current?.refresh();
  }, [onionEnabled]);

  // ── Ghost-edge live tracking ──────────────────────────────────
  // Active only while linking mode has a source picked. Two listeners
  // feed redrawGhostLine in lockstep:
  //   • mousemove on the canvas surface → cursor end of the line
  //   • camera 'updated' → source end of the line (the source node
  //     stays put in graph units, but its viewport position moves
  //     when the user pans / zooms during linking)
  // Both update the SVG <line> element imperatively via its ref so
  // React stays out of the hot path.
  useEffect(() => {
    if (!linkingMode || !linkingSourceState) return;
    const container = containerRef.current;
    const sigma = sigmaRef.current;
    if (!container || !sigma) return;

    const handleMove = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      lastCursorRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      redrawGhostLine();
    };
    const camera = sigma.getCamera();
    const handleCamera = () => redrawGhostLine();

    container.addEventListener('mousemove', handleMove);
    camera.on('updated', handleCamera);

    // Initial draw — lastCursorRef is seeded by the click handler at
    // the source's screen position, so the first frame shows a 0-length
    // line attached to the source until the user moves the cursor.
    redrawGhostLine();

    return () => {
      container.removeEventListener('mousemove', handleMove);
      camera.removeListener('updated', handleCamera);
    };
  }, [linkingMode, linkingSourceState, redrawGhostLine]);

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
        const sigma = sigmaRef.current;
        if (!dg || !sigma) return;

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
            size: 18,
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

        // Fit the camera to the hydrated extent so the user actually
        // sees their saved nodes — without this we'd still be staring
        // at the seed-era hero shot of the origin.
        if (dg.order > 0) {
          const bbox = sigma.getBBox();
          const padding = 80;
          sigma.setCustomBBox({
            x: [bbox.x[0] - padding, bbox.x[1] + padding],
            y: [bbox.y[0] - padding, bbox.y[1] + padding],
          });
          sigma
            .getCamera()
            .setState({ x: 0.5, y: 0.5, ratio: 1.0, angle: 0 });
          sigma.refresh();
        }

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

          sigmaRef.current?.refresh();
        }
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // Non-critical — catalog may not exist yet.
      });
    return () => ctrl.abort();
  }, [userId, graphId]);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = parseInt(e.target.value, 10);
      minLayerRef.current = v;
      setMinLayer(v);
      sigmaRef.current?.refresh();
    },
    []
  );

  // ── Force layout: run / schedule / randomize ─────────────────────
  // We map three knobs to graphology-layout-force's settings:
  //   charge        → repulsion         (× 0.02)
  //   elasticity    → 1 - inertia       (clamped to [0.05, 0.95])
  //   gravity       → gravity           (× 0.05)
  // Synchronous one-shot pass (maxIterations = 100) on the viewGraph
  // so virtual super-nodes participate naturally; positions are then
  // synced back to the data graph for non-virtual nodes so subsequent
  // expand/collapse operations land where the layout left them.
  const runForce = useCallback(() => {
    restartSupervisorRef.current?.();
  }, []);

  const scheduleForceRun = useCallback(() => {
    if (forceTimerRef.current != null) {
      clearTimeout(forceTimerRef.current);
    }
    // 180 ms gives the slider time to settle before another tween
    // kicks in — feels more "respired" than the 100 ms of the original.
    forceTimerRef.current = window.setTimeout(() => {
      forceTimerRef.current = null;
      runForce();
    }, 180);
  }, [runForce]);

  const handleForceChange = useCallback(
    (next: ForceSettings) => {
      setForceSettings(next);
      scheduleForceRun();
    },
    [scheduleForceRun]
  );

  const handleForceRandomize = useCallback(() => {
    const dg = dataGraphRef.current;
    if (!dg) return;
    dg.forEachNode((id) => {
      dg.setNodeAttribute(id, 'x', (Math.random() - 0.5) * 150);
      dg.setNodeAttribute(id, 'y', (Math.random() - 0.5) * 150);
    });
    rebuildView();
    // Supervisor picks up the new positions on its next tick and
    // physically blooms them apart — exactly the Ogma video flow.
    restartSupervisorRef.current?.();
  }, [rebuildView]);

  useEffect(() => {
    return () => {
      if (forceTimerRef.current != null) {
        clearTimeout(forceTimerRef.current);
      }
    };
  }, []);

  const handleExpandAll = useCallback(() => {
    collapsedRef.current = new Set();
    anchorOverrideRef.current = new Map();
    rebuildView();
    restartSupervisorRef.current?.();
  }, [rebuildView]);

  // ── Toolbar handlers ─────────────────────────────────────────────
  // Spawn an isolated node at the centre of the current viewport. No
  // edges, no auto-connect — purely an "atomic seed" the user can wire
  // up later via click-to-add or by dragging.
  const handleAddNode = useCallback(() => {
    const sigma = sigmaRef.current;
    const dg = dataGraphRef.current;
    const vg = viewGraphRef.current;
    if (!sigma || !dg || !vg) return;

    // ── Step 1: snapshot live view positions back to the data graph ──
    // The continuous force supervisor only writes back to dg on
    // convergence. Without this snapshot, any path that goes through
    // rebuildView() would reset every existing node to its last-
    // converged position and the user would see the layout snap back
    // just because they spawned one node. Mirrors the supervisor's
    // own onConverged sync.
    vg.forEachNode((id, a) => {
      if (a.isGroup) return;
      if (dg.hasNode(id)) {
        dg.setNodeAttribute(id, 'x', a.x);
        dg.setNodeAttribute(id, 'y', a.y);
      }
    });

    // ── Step 2: collision-aware spawn placement ───────────────────
    // Lloyd-style relaxation from the viewport centre. Each iteration
    // finds the single worst overlap against an existing node and
    // pushes the candidate outward along that vector by exactly the
    // overlap amount. The loop is bounded so it always returns —
    // worst case it bails after a fixed budget and we accept the best
    // effort. The result: a spawn position that lands as close to the
    // viewport centre as possible while staying tangent (not overlap)
    // to the nearest neighbour, which reads as "harmonious" to the
    // user without any layout-aware bookkeeping.
    const NEW_SIZE = 18;
    const GAP = 6; // breathing room beyond strict tangency
    const rect = sigma.getContainer().getBoundingClientRect();
    const start = sigma.viewportToGraph({
      x: rect.width / 2,
      y: rect.height / 2,
    });
    let px = start.x;
    let py = start.y;
    for (let iter = 0; iter < 16; iter++) {
      let worstMag = 0;
      let worstX = 0;
      let worstY = 0;
      vg.forEachNode((_id, a) => {
        const ax = a.x as number;
        const ay = a.y as number;
        const dx = px - ax;
        const dy = py - ay;
        const d = Math.hypot(dx, dy);
        const min = ((a.size as number) ?? NEW_SIZE) + NEW_SIZE + GAP;
        if (d >= min) return;
        const overlap = min - d;
        if (overlap > worstMag) {
          worstMag = overlap;
          if (d > 1e-3) {
            worstX = (dx / d) * overlap;
            worstY = (dy / d) * overlap;
          } else {
            // Exactly coincident — fan out by golden angle so repeated
            // spawns at the same point still find distinct slots.
            const angle = iter * 2.39996;
            worstX = Math.cos(angle) * overlap;
            worstY = Math.sin(angle) * overlap;
          }
        }
      });
      if (worstMag === 0) break;
      px += worstX;
      py += worstY;
    }
    const center = { x: px, y: py };

    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `n${dg.order + 1}-${Date.now()}`;

    // ── Step 3: add the node, pinned + visually highlighted ────────
    // `highlighted: true` is the codebase convention for "this node
    // is fixed against the force layout" — see the supervisor's
    // isNodeFixed predicate. It also makes Sigma render a highlight
    // ring around the node, which is exactly what we want as a
    // "fresh spawn" affordance: the node lands at its spiral slot,
    // stays still, and is unmistakably visible. The drag handler
    // will lift the highlight on mouseup once the user explicitly
    // grabs it, releasing it back into the simulation.
    const nodeAttrs = {
      x: center.x,
      y: center.y,
      size: 18,
      label: '',
      color: BASE_COLOR,
      nodeType: 'part' as NodeKind,
      highlighted: true,
    };
    dg.addNode(id, nodeAttrs);

    // ── Step 4: surgical view-graph update ─────────────────────────
    // When the spawn type isn't currently collapsed (the common case),
    // we add the node directly to the view graph and skip the full
    // rebuildView clear+refill cycle. That cycle has a transient
    // empty state which (a) momentarily de-syncs the worker-based
    // force supervisor and (b) sometimes leaves a freshly-spawned
    // node in a half-rendered state until the *next* spawn forces
    // another rebuild — exactly the "second node only appears when I
    // pop the third" symptom. Adding straight to vg avoids both.
    //
    // If the type IS collapsed, the node has to aggregate into its
    // group's virtual super-node, which only rebuildView knows how to
    // do correctly — so we fall back to the full rebuild path.
    const collapsed = collapsedRef.current;
    if (collapsed.has(nodeAttrs.nodeType)) {
      rebuildView();
    } else {
      vg.addNode(id, { ...nodeAttrs });
      sigma.refresh();
    }

    // ── Step 5: auto fit-view if the spawn fell off-screen ─────────
    // The relaxation can push the spawn well outside the visible area
    // when the canvas is dense, leaving the user staring at "nothing
    // happened". When the new node falls outside the viewport, do a
    // proper fit-all: expand the customBBox to cover every existing
    // node + the spawn (with breathing margin) and animate the camera
    // to a fit state so nothing stays cropped.
    //
    // The customBBox change can't be applied naively — it would
    // re-interpret the current camera state numbers under the new
    // normalisation and snap-jump on the first frame. To avoid that
    // we (a) snapshot the current view's graph-coord centre + visible
    // extent under the OLD bbox, (b) swap the bbox, (c) compute the
    // equivalent camera state in the NEW framedGraph that lands on
    // the same visual, snap into it without animating, then (d)
    // animate from that equivalent state to the fit target. The user
    // sees only the smooth ease, never a jump.
    const newNodeVp = sigma.graphToViewport({ x: px, y: py });
    const fitMargin = NEW_SIZE * 3; // ~3 node-radii of breathing room
    const offScreen =
      newNodeVp.x < fitMargin ||
      newNodeVp.x > rect.width - fitMargin ||
      newNodeVp.y < fitMargin ||
      newNodeVp.y > rect.height - fitMargin;
    if (offScreen) {
      const cam = sigma.getCamera();
      // (a) snapshot current view in graph units, using sigma's own
      //     normalisation parameters (mirrored from
      //     createNormalizationFunction in sigma's source).
      const oldBBox = sigma.getCustomBBox() ?? sigma.getBBox();
      const oldR = Math.max(
        oldBBox.x[1] - oldBBox.x[0],
        oldBBox.y[1] - oldBBox.y[0],
      ) || 1;
      const oldDX = (oldBBox.x[0] + oldBBox.x[1]) / 2;
      const oldDY = (oldBBox.y[0] + oldBBox.y[1]) / 2;
      const oldState = cam.getState();
      const centerGraphX = oldDX + oldR * (oldState.x - 0.5);
      const centerGraphY = oldDY + oldR * (oldState.y - 0.5);

      // (b) compute the new bbox = vg extent + padding so every node
      //     stays comfortably inside the frame, including the spawn.
      const fullBBox = sigma.getBBox();
      const fitPadding = NEW_SIZE * 4;
      const newMinX = Math.min(fullBBox.x[0], px) - fitPadding;
      const newMaxX = Math.max(fullBBox.x[1], px) + fitPadding;
      const newMinY = Math.min(fullBBox.y[0], py) - fitPadding;
      const newMaxY = Math.max(fullBBox.y[1], py) + fitPadding;
      const newR = Math.max(newMaxX - newMinX, newMaxY - newMinY) || 1;
      const newDX = (newMinX + newMaxX) / 2;
      const newDY = (newMinY + newMaxY) / 2;

      // (c) swap bbox and snap the camera into the equivalent state
      //     under the new normalisation (no visible change).
      sigma.setCustomBBox({
        x: [newMinX, newMaxX],
        y: [newMinY, newMaxY],
      });
      const equivX = 0.5 + (centerGraphX - newDX) / newR;
      const equivY = 0.5 + (centerGraphY - newDY) / newR;
      const equivRatio = (oldState.ratio * oldR) / newR;
      cam.setState({
        x: equivX,
        y: equivY,
        ratio: equivRatio,
        angle: oldState.angle,
      });

      // (d) ease into the fit-all target. Ratio 1.0 makes the new
      //     customBBox span the smaller viewport dimension exactly,
      //     and because the bbox already includes a generous padding
      //     no node ends up touching an edge.
      cam.animate(
        { x: 0.5, y: 0.5, ratio: 1.0, angle: 0 },
        { duration: 320 },
      );
    }

    // Replace selection with the new node so further click-to-add
    // chains hang off of it.
    const sel = selectedRef.current;
    sel.clear();
    sel.add(id);
    syncSelected();

    setNodeCount(dg.order);
    recomputeOnion();
    persistState();
  }, [rebuildView, recomputeOnion, syncSelected, persistState]);

  const handleClearSelection = useCallback(() => {
    selectedRef.current.clear();
    selectedEdgeRef.current = null;
    setSelectedEdgeInfo(null);
    syncSelected();
    sigmaRef.current?.refresh();
  }, [syncSelected]);

  // Drop every selected node from the data graph. graphology removes
  // their incident edges automatically. Order is then refreshed and
  // onion recomputed because the topology actually changed.
  // When the active selection is a SINGLE EDGE instead of nodes, we
  // drop just that edge — same delete affordance, no extra button.
  const handleDeleteSelected = useCallback(() => {
    const dg = dataGraphRef.current;
    const sigma = sigmaRef.current;
    if (!dg || !sigma) return;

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
      sigma.refresh();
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

  // Reset camera to the canonical entry view. Animated so the user
  // sees the transition rather than a teleport.
  const handleZoomToFit = useCallback(() => {
    const sigma = sigmaRef.current;
    if (!sigma) return;
    sigma.getCamera().animate(
      { x: 0.5, y: 0.5, ratio: 0.35, angle: 0 },
      { duration: 320 }
    );
  }, []);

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
        lastCursorRef.current = null;
        sigmaRef.current?.refresh();
      }
      return next;
    });
  }, []);

  // Patch attributes on the currently selected node from the build
  // sidebar. Surgical on purpose: it would be tempting to call
  // rebuildView() and let the existing pipeline handle propagation,
  // but that triggers the vg.clear() + refill cycle which (a) yanks
  // the supervisor through a transient empty state and (b) snap-backs
  // every node to its last-converged dg position — so a label tweak
  // visibly re-lays-out the entire canvas. Instead we mutate dg
  // (always — it's the source of truth for autosave) and only mirror
  // to vg + refresh sigma when the field is something the renderer
  // actually reads.
  const handleUpdateSelectedNode = useCallback(
    (patch: {
      label?: string;
      datasetId?: string | null;
      properties?: NodeProperty[];
      constraints?: NodeConstraint[];
      indexes?: NodeIndex[];
    }) => {
      const dg = dataGraphRef.current;
      const vg = viewGraphRef.current;
      const sigma = sigmaRef.current;
      if (!dg || !vg || !sigma) return;
      const sel = selectedRef.current;
      if (sel.size !== 1) return;
      const id = sel.values().next().value as string;
      if (!dg.hasNode(id)) return;

      let needsRefresh = false;

      if (patch.label !== undefined) {
        dg.setNodeAttribute(id, 'label', patch.label);
        // Mirror to vg only when the node is rendered standalone
        // (i.e. not collapsed into a group super-node). Sigma reads
        // labels from vg, so this is the surgical surface that makes
        // the new label visible without disturbing positions.
        if (vg.hasNode(id)) {
          vg.setNodeAttribute(id, 'label', patch.label);
          needsRefresh = true;
        }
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
        const attrs = dg.getNodeAttributes(id) as Record<string, unknown>;
        const shouldValid = shouldBeValidNode(id, attrs, catalogDiagnosticsRef.current);
        const inError = errorNodesRef.current.has(id);
        const inValid = validNodesRef.current.has(id);

        if (shouldValid && !inValid) {
          validNodesRef.current = new Set([...validNodesRef.current, id]);
          needsRefresh = true;
        }
        if (shouldValid && inError) {
          errorNodesRef.current = new Set([...errorNodesRef.current].filter((n) => n !== id));
          needsRefresh = true;
        }
        if (!shouldValid && !inError) {
          errorNodesRef.current = new Set([...errorNodesRef.current, id]);
          needsRefresh = true;
        }
        if (!shouldValid && inValid) {
          validNodesRef.current = new Set([...validNodesRef.current].filter((n) => n !== id));
          needsRefresh = true;
        }

        // Cascade: every validated edge incident to this node depends
        // transitively on the node's validity, so re-classify them now
        // with the exact same declarative logic. Applies symmetrically
        // (error → valid when the node heals, valid → error when it
        // breaks), so touching node fields never leaves stale edge
        // badges behind.
        const diags = catalogDiagnosticsRef.current;
        dg.forEachEdge(id, (edgeId) => {
          if (!validatedEdgesRef.current.has(edgeId)) return;
          const eShould = shouldBeValidEdge(edgeId, dg, diags);
          const eInError = errorEdgesRef.current.has(edgeId);
          const eInValid = validEdgesRef.current.has(edgeId);

          if (eShould && !eInValid) {
            validEdgesRef.current = new Set([...validEdgesRef.current, edgeId]);
            needsRefresh = true;
          }
          if (eShould && eInError) {
            errorEdgesRef.current = new Set([...errorEdgesRef.current].filter((e) => e !== edgeId));
            needsRefresh = true;
          }
          if (!eShould && !eInError) {
            errorEdgesRef.current = new Set([...errorEdgesRef.current, edgeId]);
            needsRefresh = true;
          }
          if (!eShould && eInValid) {
            validEdgesRef.current = new Set([...validEdgesRef.current].filter((e) => e !== edgeId));
            needsRefresh = true;
          }
        });
      }
      if (needsRefresh) sigma.refresh();
      syncSelected();
      persistState();
      // Schema-affecting edits invalidate the compiled catalog.
      if (catalogStatus !== 'draft') setCatalogStatus('stale');
    },
    [syncSelected, persistState, catalogStatus],
  );

  // Mirror of handleUpdateSelectedNode for the currently selected
  // edge. Same surgical pattern: every field is schema metadata that
  // lives on dg only and never touches the renderer or the supervisor.
  // The label IS persisted as `label` (just like nodes) — the sidebar
  // labels it differently in the UI ("Relationship type") but the
  // canonical attr name stays consistent for serialisation.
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
      const vg = viewGraphRef.current;
      const sigma = sigmaRef.current;
      if (!dg) return;
      const selEdge = selectedEdgeRef.current;
      if (selEdge === null || !dg.hasEdge(selEdge.dgKey)) return;
      const dgKey = selEdge.dgKey;

      let needsRefresh = false;

      if (patch.label !== undefined) {
        dg.setEdgeAttribute(dgKey, 'label', patch.label);
        // Mirror to vg so Sigma renders the updated edge label.
        // vg keys === dg keys (addEdgeWithKey in rebuildView).
        if (vg && vg.hasEdge(dgKey)) {
          vg.setEdgeAttribute(dgKey, 'label', patch.label);
          needsRefresh = true;
        }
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
          needsRefresh = true;
        }
        if (shouldValid && inError) {
          errorEdgesRef.current = new Set([...errorEdgesRef.current].filter((e) => e !== dgKey));
          needsRefresh = true;
        }
        if (!shouldValid && !inError) {
          errorEdgesRef.current = new Set([...errorEdgesRef.current, dgKey]);
          needsRefresh = true;
        }
        if (!shouldValid && inValid) {
          validEdgesRef.current = new Set([...validEdgesRef.current].filter((e) => e !== dgKey));
          needsRefresh = true;
        }
      }
      if (needsRefresh && sigma) sigma.refresh();
      syncSelectedEdge();
      persistState();
      if (catalogStatus !== 'draft') setCatalogStatus('stale');
    },
    [syncSelectedEdge, persistState, catalogStatus],
  );

  return (
    <div className={styles.root}>
      {/* WebGL surface */}
      <div
        ref={containerRef}
        className={`${styles.surface} ${
          linkingMode ? styles.surfaceLinking : ''
        }`}
      />

      {/* ── Ghost edge (rubber-band while picking target) ──────
          Absolutely positioned SVG layer on top of the WebGL
          surface but below the floating UI. Pointer events are
          disabled so it never intercepts the click that completes
          the linking gesture. The line + marker are rendered with
          empty coordinates and updated imperatively via ref by
          redrawGhostLine — React stays out of the hot path. */}
      {linkingMode && linkingSourceState && (
        <svg className={styles.ghostOverlay} aria-hidden>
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
        clickToAdd={clickToAdd}
        onToggleClickToAdd={() => setClickToAdd((v) => !v)}
        onionEnabled={onionEnabled}
        onToggleOnion={() => setOnionEnabled((v) => !v)}
        minLayer={minLayer}
        maxLayer={maxLayer}
        onMinLayerChange={(v) => {
          const old = minLayerRef.current;
          minLayerRef.current = v;
          setMinLayer(v);
          animateFloorRef.current?.(old, v);
        }}
        onExpandAll={handleExpandAll}
        force={forceSettings}
        onForceChange={handleForceChange}
        onForceRandomize={handleForceRandomize}
        onForceRun={runForce}
        forceLastRunMs={forceLastRunMs}
        nodeCount={nodeCount}
      />
    </div>
  );
}
