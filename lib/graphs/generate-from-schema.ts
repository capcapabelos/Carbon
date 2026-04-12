// lib/graphs/generate-from-schema.ts
// ════════════════════════════════════════════════════════════════════
// generate-from-schema — pure graph builder from synced datasets + FKs
// ────────────────────────────────────────────────────────────────────
// Single contract: take the user's synced datasets (with the new
// `foreign_keys` metadata populated by the polling worker) and emit
// the exact `{ nodes, edges }` shape the canvas hydrates from
// `state.nodes` / `state.edges`. The output is then persisted via
// `patchGraph({ state: { nodes, edges } })` and the canvas mounts as
// if the user had drawn the model by hand.
//
// Design goals (in priority order):
//
//   1. **Pure**. No I/O, no network, no DB. Mocks-free testing.
//   2. **Deterministic**. Same input → byte-identical output. The
//      node/edge IDs are derived from `dataset.id` + FK constraint
//      names so re-running the generator produces the same graph.
//      This unlocks future "regenerate" without losing manual edits
//      that the user layered on top.
//   3. **Zero canvas knowledge**. The generator only writes to the
//      `GraphState` shape exported by `lib/graphs/persistence.ts`.
//      The canvas hydration path (GraphCanvas.tsx ~line 2126) reads
//      `n.id, n.x, n.y, n.label, n.type, n.attrs.{datasetId, properties,
//      constraints, indexes}` and `e.id, e.source, e.target, e.type,
//      e.attrs.{label, datasetId, properties, constraints, indexes,
//      nodeMapping}`. We emit exactly that.
//   4. **Graceful on partial data**. Missing schema, undefined FKs,
//      FKs pointing to unsynced tables, datasets with zero columns —
//      all handled without throwing. The worst case is "fewer nodes
//      or edges than ideal", never "blank screen".
//
// Generation strategy:
//
//   • One node per dataset is the default rule.
//   • Pure join tables (exactly 2 FKs, every column is an FK column)
//     are collapsed into a direct edge between the two referenced
//     tables instead of a node. This produces dramatically cleaner
//     graphs for many-to-many schemas (post_tags, user_roles, etc.)
//     while leaving "rich" join tables (with extra metadata columns)
//     as nodes the user can still explore.
//   • Composite FKs (multi-column) are grouped by constraint name
//     and emit ONE edge per FK. The first column pair becomes the
//     `nodeMapping`; the rest live in the property metadata for
//     future inspection.
//   • Layout is a simple grid (4 columns, fixed spacing). The
//     canvas's force layout takes over on mount and reorganises into
//     something prettier — the grid is just a deterministic seed
//     that guarantees no overlap on the very first frame.
// ════════════════════════════════════════════════════════════════════

import Graph from 'graphology';
import noverlap from 'graphology-layout-noverlap';
import type { GraphState } from './persistence';

// ============================================================================
// Inputs — minimal lens over /api/datasets
// ============================================================================

/**
 * Foreign-key entry as it lives on `datasets.foreign_keys`. Mirrors
 * the `ForeignKey` interface in `lib/workers/polling/base-polling-worker.ts`
 * and the JSONB shape the postgres adapter writes. Re-declared locally
 * so the graph layer doesn't depend on the worker layer (those are
 * different sub-systems in this codebase and we don't want a cycle).
 */
export interface DatasetForeignKey {
  name: string;
  column: string;
  refSchema: string;
  refTable: string;
  refColumn: string;
}

/**
 * Column metadata as it lives on `datasets.schema`. Same shape the
 * worker layer writes via `ColumnSchema`. `isPrimaryKey` is optional
 * because the writer doesn't currently persist it (it lives only on
 * the adapter's intermediate `TableSchema`); we recover PK info from
 * the FK list itself when we need it (a column referenced by a FK on
 * another table is, by definition, a candidate for the local PK).
 */
export interface DatasetColumn {
  name: string;
  type?: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

/**
 * The minimal shape of a dataset row the generator needs. This is
 * deliberately a SUBSET of what `/api/datasets` returns — taking only
 * `id`, `name`, `display_name`, `schema`, `foreign_keys`. Anything
 * else (row_count, last_sync_at, credential_id, …) is ignored.
 *
 * Defining a tight input shape gives us:
 *   • Trivial unit-test fixtures (no need to fake the whole row).
 *   • Decoupling: if /api/datasets adds or renames a field, this
 *     generator keeps working.
 *   • A clear contract for what the caller MUST fetch.
 */
export interface DatasetForGenerator {
  id: string;
  name: string;
  display_name?: string | null;
  schema?: DatasetColumn[] | null;
  foreign_keys?: DatasetForeignKey[] | null;
}

export interface GenerateInput {
  datasets: DatasetForGenerator[];
}

// ============================================================================
// Outputs — exactly what GraphCanvas hydrates
// ============================================================================

/**
 * The generator's output is two arrays plus a small stats blob the
 * caller can surface in the UI ("Created 12 nodes, 27 edges, …"). The
 * arrays are typed against `GraphState` so a type error here means a
 * canvas-side contract change — exactly the early signal we want.
 */
export interface GenerateOutput {
  nodes: NonNullable<GraphState['nodes']>;
  edges: NonNullable<GraphState['edges']>;
  stats: GenerateStats;
}

export interface GenerateStats {
  /** Total datasets received in the input. */
  datasetsConsidered: number;
  /** Datasets that became canvas nodes (1 per dataset, minus join tables). */
  nodesCreated: number;
  /** Edges created from FKs on regular nodes. */
  edgesFromForeignKeys: number;
  /**
   * Edges inferred from naming conventions (Sprint 2 soft FK detection).
   * These are columns like `cliente_id` that look structurally like FKs
   * — name pattern matches, target table exists in the source, NOT NULL,
   * target has a resolvable PK — but have no formal FK constraint in
   * the database catalog. Counted separately so the empty-state summary
   * can surface them transparently and the user can judge whether the
   * heuristic caught real relationships.
   */
  edgesFromSoftFks: number;
  /** Datasets collapsed into edges by the join-table heuristic. */
  joinTablesDetected: number;
  /** FKs whose target table wasn't in the input — silently dropped. */
  danglingReferencesSkipped: number;
}

// ============================================================================
// Constants — match the canvas's hardcoded vocabulary
// ============================================================================

/**
 * The canonical 8 node types the canvas hardcodes in
 * GraphCanvas.tsx:103. Any other value falls through to 'part' on
 * hydration (the canvas's own default), but emitting a known value
 * avoids an unnecessary fallback and gets the right colour in the
 * TYPE_COLOR map (GraphCanvas.tsx:115).
 */
const CANVAS_NODE_TYPES = [
  'part',
  'manufacturer',
  'warehouse',
  'customer',
  'supplier',
  'region',
  'category',
  'tag',
] as const;

type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[number];

/**
 * Heuristic patterns mapping common table-name stems to one of the
 * 8 canvas types. Order matters — first match wins. Patterns use
 * word boundaries with optional plural `s` so "customers" matches
 * "customer", "warehouses" matches "warehouse", etc.
 *
 * Misclassifications are harmless: the user can change a node's type
 * post-generation through the build sidebar. The default fallback
 * 'part' is the canvas's "thing" type and works for any entity.
 */
const NODE_TYPE_HEURISTICS: Array<readonly [RegExp, CanvasNodeType]> = [
  [/\b(customer|client|user|account|person|contact|member)s?\b/i, 'customer'],
  [/\b(supplier|vendor|seller)s?\b/i, 'supplier'],
  [/\b(manufacturer|brand|maker|producer)s?\b/i, 'manufacturer'],
  [/\b(warehouse|inventory|stock|location|store|facility|depot)s?\b/i, 'warehouse'],
  [/\b(region|country|city|state|territory|zone|area|district)s?\b/i, 'region'],
  [/\b(category|categories|type|group|class|classification|kind)s?\b/i, 'category'],
  [/\b(tag|label|marker|flag)s?\b/i, 'tag'],
];

/**
 * Default canvas edge type. The canvas's hydration path (GraphCanvas.tsx
 * line 2160) defaults to 'has_part' anyway when an edge has no `type`,
 * so emitting it explicitly is just to be unambiguous about intent.
 */
const DEFAULT_EDGE_TYPE = 'has_part';

/**
 * Layout config — hybrid strategy (2026-04-12).
 *
 * The canvas no longer runs the force supervisor on mount for
 * schema-generated graphs (see the comment near `restartSupervisor`
 * in GraphCanvas.tsx). That means the positions produced here are
 * the FINAL layout the user sees on first load. We need to
 * produce a real graph drawing, not a symmetric circle.
 *
 * Strategy:
 *
 *   1. **Connected nodes** — nodes that participate in at least
 *      one edge — are positioned via a Fruchterman-Reingold
 *      force-directed layout computed inline in this module.
 *      Pure, deterministic, dependency-free. Produces the
 *      natural "hairball" shape with intersections, branches,
 *      and clustering that matches what users expect from a
 *      professional graph visualization.
 *
 *   2. **Orphan nodes** — nodes with zero edges — are placed on
 *      an outer ring around the connected cluster. The ring
 *      radius is derived from the cluster's bounding box so the
 *      orphans always sit with a consistent margin regardless of
 *      how dense the inner cluster turns out to be.
 *
 * The two layers together give the classic schema-explorer look:
 * a connected model in the center with unconnected satellites
 * floating around it.
 */

// D3-force inspired force-directed layout constants.
//
// These mirror the defaults of d3-force — the library that powers
// the canonical "Les Misérables" community-cluster visualization
// (and 90% of professional graph renderings on the web). The key
// difference vs Fruchterman-Reingold:
//
//   • forceManyBody uses `strength / d²` (inverse square), weak
//     at long range so distant clusters don't mutually repel.
//     This is what lets community structure emerge.
//   • forceLink uses a FIXED rest length (`LINK_DISTANCE`) and
//     strength inversely proportional to the connected nodes'
//     degree. Hubs with many edges aren't torn apart by their
//     accumulated attraction — each individual link gets weaker
//     the more links the node has.
//   • forceCenter is a post-tick translation (not a real force)
//     that re-centres the centroid at the origin every step.
//
// Parameters tuned for professional graph look:
//   • LINK_DISTANCE 80 (d3 default is 30) — edges visibly longer,
//     nodes have room to breathe between their neighbours.
//   • MANY_BODY_STRENGTH -400 (d3 default is -30) — much stronger
//     repulsion pushes non-connected nodes apart, increasing the
//     empty space INSIDE the auto-scaled bbox. Since bbox is
//     capped by LAYOUT_TARGET_HALF_EXTENT, the effect is that
//     local cluster spacing grows relative to the overall extent.
// The ratio |strength| / distance² ≈ 0.063 (vs d3 default 0.033)
// biases the equilibrium toward "spread" rather than "tight".
// After the force simulation, graphology-layout-noverlap removes
// any remaining overlaps — so these params control the overall
// shape while noverlap handles the spacing.
const D3_LINK_DISTANCE = 500;
const D3_MANY_BODY_STRENGTH = -400;
const D3_VELOCITY_RETENTION = 0.6; // velocity_decay in d3 = 0.4 → retains 60%
const D3_ALPHA_MIN = 0.001;
const D3_ITERATIONS = 300;
const D3_ALPHA_DECAY = 1 - Math.pow(D3_ALPHA_MIN, 1 / D3_ITERATIONS);
// Distance min/max for manyBody, matching d3-force defaults.
// Soft-min prevents the 1/d² singularity at d=0; no max distance
// means every pair interacts (no Barnes-Hut cutoff needed for our
// typical 10-50 node schemas).
const D3_MANY_BODY_DIST_MIN_SQ = 1;

// Target half-extent of the final layout bbox, in graph coordinate
// units. The simulation runs at its native scale and is post-scaled
// uniformly so the max |coord| hits this target. Sigma's camera
// auto-fits the bbox to the viewport. 1800 half-extent (3600 full
// width) gives a generous layout surface that keeps labels and
// edges visually distinct across schemas up to ~50 nodes.
const LAYOUT_TARGET_HALF_EXTENT = 1800;

// Orphan ring config. Floor radius keeps small graphs readable;
// the margin is added to the connected cluster's max-radius so the
// two layers never visually overlap. Bumped alongside the bbox
// target so orphans always sit comfortably outside the spread
// cluster rather than brushing against it.
const ORPHAN_RING_MARGIN = 700;
const ORPHAN_RING_MIN_RADIUS = 2200;

// ============================================================================
// Pure helpers
// ============================================================================

/**
 * Strip schema-qualified quoted names: `"public"."animals"` → `animals`.
 * Used both for label display and for matching FK targets against the
 * dataset list (where `dataset.name` is the bare table name).
 */
function stripQuotedName(name: string): string {
  const m = name.match(/"([^"]+)"\s*$/);
  if (m) return m[1];
  const single = name.match(/^"([^"]+)"$/);
  if (single) return single[1];
  return name;
}

/**
 * Map a table name to one of the 8 canvas node types. Strict word-
 * boundary matching to avoid silly matches like "type_codes" → category
 * (the heuristic still triggers there because "type" is a real word in
 * that name, but at least "categorisation" doesn't accidentally match
 * "cat"). Falls back to 'part'.
 */
function inferNodeType(tableName: string): CanvasNodeType {
  const clean = stripQuotedName(tableName);
  for (const [pattern, type] of NODE_TYPE_HEURISTICS) {
    if (pattern.test(clean)) return type;
  }
  return 'part';
}

/**
 * D3-force port — pure, deterministic, dependency-free.
 *
 * Faithful reimplementation of the force-directed algorithm from
 * `d3-force@3` (the library that powers the "Les Misérables" and
 * thousands of professional community-structure visualizations).
 * Produces organic graph layouts where nodes sharing many edges
 * cluster tightly and distant clusters drift apart without
 * over-repelling — exactly the "natural hairball with communities"
 * look the user wants.
 *
 * Three forces are applied on every tick, in order:
 *
 *   1. **Link force** — each edge acts as a spring with rest
 *      length `D3_LINK_DISTANCE`. Stiffness is inversely
 *      proportional to the lower-degree endpoint's degree, so
 *      highly-connected hubs aren't torn apart by the accumulated
 *      pull of their many edges. The force bias is proportional
 *      to the endpoint degrees, which keeps composite graphs
 *      stable.
 *
 *   2. **Many-body force (repulsion)** — every pair of nodes
 *      pushes apart with magnitude `strength × alpha / d²`, i.e.
 *      INVERSE SQUARE. This is the critical difference from
 *      Fruchterman-Reingold: weak at long range means distant
 *      clusters barely repel each other, so community structure
 *      (tight local groups with sparse inter-group edges) emerges
 *      naturally.
 *
 *   3. **Center force** — a post-tick translation that re-centers
 *      the centroid at the origin. Not a "real" force (doesn't
 *      modify velocities), just a stability anchor.
 *
 * Integration uses semi-implicit Euler with `D3_VELOCITY_RETENTION`
 * as the damping factor (0.6 = loses 40% per tick). Alpha decays
 * exponentially from 1 → 0.001 over `D3_ITERATIONS` ticks, making
 * the system behave like simulated annealing: big movements early,
 * fine adjustments late.
 *
 * Determinism: initial positions on a golden-angle spiral; jiggle
 * values derived from integer indices; zero RNG. Identical inputs
 * produce byte-identical outputs.
 *
 * Output is auto-scaled so the max |coordinate| equals
 * `LAYOUT_TARGET_HALF_EXTENT`, making the final bbox consistent
 * across small/medium/large schemas regardless of how many nodes
 * the simulation started with.
 */
function d3ForceDirectedLayout(
  nodeIds: string[],
  edges: Array<readonly [string, string]>,
): Map<string, { x: number; y: number }> {
  const N = nodeIds.length;
  if (N === 0) return new Map();
  if (N === 1) return new Map([[nodeIds[0], { x: 0, y: 0 }]]);

  // ── State ─────────────────────────────────────────────────────
  interface NodeState {
    x: number;
    y: number;
    vx: number;
    vy: number;
  }
  const nodes: NodeState[] = [];
  const ids: string[] = [];

  // Golden-angle spiral initial placement — matches d3-force's
  // default initial layout (which uses the same spiral) so the
  // simulation converges along the same trajectory d3 would.
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const initialRadius = 10; // d3's default
  for (let i = 0; i < N; i++) {
    const radius = initialRadius * Math.sqrt(0.5 + i);
    const angle = i * goldenAngle;
    nodes.push({
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      vx: 0,
      vy: 0,
    });
    ids.push(nodeIds[i]);
  }

  // ── Pre-compute edge bookkeeping ──────────────────────────────
  // Degree count per node, used by the link force to scale
  // stiffness inversely to the less-connected endpoint.
  const degree = new Array<number>(N).fill(0);
  const indexOf = new Map<string, number>();
  for (let i = 0; i < N; i++) indexOf.set(ids[i], i);

  // Resolve edge endpoints to indices once, filtering out edges
  // that reference absent nodes (shouldn't happen but defensive).
  const resolvedEdges: Array<{ si: number; ti: number }> = [];
  for (const [sourceId, targetId] of edges) {
    const si = indexOf.get(sourceId);
    const ti = indexOf.get(targetId);
    if (si === undefined || ti === undefined) continue;
    if (si === ti) continue; // skip self-loops
    resolvedEdges.push({ si, ti });
    degree[si]++;
    degree[ti]++;
  }

  // Per-edge stiffness and bias, pre-computed for speed.
  // Stiffness = 1 / min(deg[s], deg[t]) — d3's default linkStrength.
  // Bias     = deg[s] / (deg[s] + deg[t]) — how much force shifts
  //            onto the target vs the source when applied.
  const edgeStiffness = new Array<number>(resolvedEdges.length);
  const edgeBias = new Array<number>(resolvedEdges.length);
  for (let e = 0; e < resolvedEdges.length; e++) {
    const { si, ti } = resolvedEdges[e];
    const sDeg = Math.max(1, degree[si]);
    const tDeg = Math.max(1, degree[ti]);
    edgeStiffness[e] = 1 / Math.min(sDeg, tDeg);
    edgeBias[e] = sDeg / (sDeg + tDeg);
  }

  // Deterministic jiggle for degenerate cases (two nodes at the
  // exact same position). Uses the pair index as seed so the
  // output is reproducible.
  const jiggle = (seed: number): number => {
    // Simple deterministic "noise" — 1 unit wide, centred on 0.
    const s = (seed * 0.81349) % 1;
    return (s - 0.5) * 2;
  };

  // ── Simulation loop ───────────────────────────────────────────
  let alpha = 1;
  const kSq = D3_MANY_BODY_DIST_MIN_SQ;

  for (let iter = 0; iter < D3_ITERATIONS; iter++) {
    // Decay alpha FIRST (d3's order) — forces are applied with
    // the newly-decayed alpha, so the end state is quieter.
    alpha += (0 - alpha) * D3_ALPHA_DECAY;

    // ── Force 1: Link (Hookean spring, rest length D3_LINK_DISTANCE)
    for (let e = 0; e < resolvedEdges.length; e++) {
      const { si, ti } = resolvedEdges[e];
      const s = nodes[si];
      const t = nodes[ti];
      // d3 uses predictive positions `x + vx` here so the spring
      // adjustment accounts for the next tick's velocity. We
      // mirror that for fidelity.
      let dx = t.x + t.vx - s.x - s.vx;
      let dy = t.y + t.vy - s.y - s.vy;
      let d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-6) {
        dx = jiggle(e * 2);
        dy = jiggle(e * 2 + 1);
        d = Math.sqrt(dx * dx + dy * dy);
      }
      const factor = ((d - D3_LINK_DISTANCE) / d) * alpha * edgeStiffness[e];
      const fx = dx * factor;
      const fy = dy * factor;
      const bias = edgeBias[e];
      t.vx -= fx * bias;
      t.vy -= fy * bias;
      s.vx += fx * (1 - bias);
      s.vy += fy * (1 - bias);
    }

    // ── Force 2: Many-body (inverse-square repulsion)
    // Symmetric pair iteration (i < j), applying equal and
    // opposite force to both endpoints — exactly Newton's third
    // law. Handles perfect overlap via deterministic jiggle.
    for (let i = 0; i < N; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < N; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < kSq) {
          // Perfect overlap (or very close) — perturb and
          // recompute distance squared with a floor.
          dx = jiggle(i * 31 + j * 17);
          dy = jiggle(i * 17 + j * 31 + 1);
          distSq = Math.max(kSq, dx * dx + dy * dy);
        }
        const c = (D3_MANY_BODY_STRENGTH * alpha) / distSq;
        // c is negative (strength is negative), so dx*c pushes a
        // away from b and b away from a — repulsive.
        a.vx += dx * c;
        a.vy += dy * c;
        b.vx -= dx * c;
        b.vy -= dy * c;
      }
    }

    // ── Force 3: Center (post-tick translation to keep centroid
    //                     at origin — stability anchor, not a
    //                     velocity-based force).
    let cx = 0;
    let cy = 0;
    for (const n of nodes) {
      cx += n.x;
      cy += n.y;
    }
    cx /= N;
    cy /= N;
    for (const n of nodes) {
      n.x -= cx;
      n.y -= cy;
    }

    // ── Integrate velocities into positions, with damping.
    for (const n of nodes) {
      n.vx *= D3_VELOCITY_RETENTION;
      n.vy *= D3_VELOCITY_RETENTION;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  // ── Auto-scale output so the final bbox hits the target extent.
  // This preserves the simulation shape exactly while ensuring
  // consistent visual size across different graph sizes. Find the
  // max absolute coordinate and scale uniformly.
  let maxAbs = 0;
  for (const n of nodes) {
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    if (ax > maxAbs) maxAbs = ax;
    if (ay > maxAbs) maxAbs = ay;
  }
  const scale = maxAbs > 0 ? LAYOUT_TARGET_HALF_EXTENT / maxAbs : 1;

  // ── Scale positions into final graph coordinates ───────────────
  // ── Noverlap: remove node overlaps ──────────────────────────────
  // Build a temporary graphology graph with the scaled positions and
  // a uniform `size` matching the canvas node radius. noverlap reads
  // `x`, `y`, `size` from each node and pushes overlapping nodes
  // apart until no circles intersect (plus the `margin` gap).
  const tmpGraph = new Graph();
  for (let i = 0; i < N; i++) {
    tmpGraph.addNode(ids[i], {
      x: nodes[i].x * scale,
      y: nodes[i].y * scale,
      size: 10, // matches the canvas node size
    });
  }
  // Run noverlap. `margin` is extra breathing room between node
  // edges (in graph-coordinate units). With LAYOUT_TARGET_HALF_EXTENT
  // = 1800 and a typical 1200px viewport, 1 graph unit ≈ 0.33px.
  // margin=50 → ~17px visual gap on top of the node radii.
  const adjusted = noverlap(tmpGraph, {
    maxIterations: 200,
    settings: { margin: 10, ratio: 1.0, speed: 3 },
  });

  const result = new Map<string, { x: number; y: number }>();
  for (const [id, pos] of Object.entries(adjusted)) {
    result.set(id, {
      x: Math.round(pos.x),
      y: Math.round(pos.y),
    });
  }
  return result;
}

/**
 * Max euclidean distance from origin across a set of positions.
 * Used to size the orphan ring so it always sits outside the
 * connected cluster regardless of its density. Returns 0 for an
 * empty map.
 */
function maxRadiusFromOrigin(
  positions: Map<string, { x: number; y: number }>,
): number {
  let max = 0;
  for (const p of positions.values()) {
    const r = Math.sqrt(p.x * p.x + p.y * p.y);
    if (r > max) max = r;
  }
  return max;
}

/**
 * Orphan ring layout — deterministic placement of unconnected
 * nodes on a circle around the connected cluster.
 *
 * Inputs:
 *   • `orphanIds` — ordered list of node IDs (caller sorts for
 *     display stability).
 *   • `clusterMaxRadius` — farthest-from-origin distance in the
 *     connected cluster's layout. The ring sits outside this
 *     with a fixed margin, floored for small/absent clusters.
 */
function orphanRingLayout(
  orphanIds: string[],
  clusterMaxRadius: number,
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  const N = orphanIds.length;
  if (N === 0) return result;

  const radius = Math.max(
    clusterMaxRadius + ORPHAN_RING_MARGIN,
    ORPHAN_RING_MIN_RADIUS,
  );

  if (N === 1) {
    // Single orphan sits at "top" so the camera frames it next
    // to the connected cluster rather than overlapping.
    result.set(orphanIds[0], { x: 0, y: -Math.round(radius) });
    return result;
  }

  // Uniform angular distribution, starting at -π/2 (top of circle)
  // so the first orphan appears above the cluster.
  for (let i = 0; i < N; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / N;
    result.set(orphanIds[i], {
      x: Math.round(radius * Math.cos(angle)),
      y: Math.round(radius * Math.sin(angle)),
    });
  }
  return result;
}

/**
 * Group composite FKs by constraint name. Postgres reports a multi-
 * column FK as N rows sharing the same `name` (one row per column
 * pair, ordered by `ordinal_position`). The generator collapses each
 * group into a single FkGroup so it produces ONE edge per logical
 * relationship instead of N parallel edges between the same nodes.
 */
interface FkGroup {
  name: string;
  refSchema: string;
  refTable: string;
  pairs: Array<{ column: string; refColumn: string }>;
}

function groupForeignKeys(fks: DatasetForeignKey[]): FkGroup[] {
  const map = new Map<string, FkGroup>();
  for (const fk of fks) {
    const existing = map.get(fk.name);
    if (existing) {
      existing.pairs.push({ column: fk.column, refColumn: fk.refColumn });
    } else {
      map.set(fk.name, {
        name: fk.name,
        refSchema: fk.refSchema,
        refTable: fk.refTable,
        pairs: [{ column: fk.column, refColumn: fk.refColumn }],
      });
    }
  }
  // Stable iteration order — maps preserve insertion order in JS, and
  // the input is already ordered by (table, name, ordinal_position)
  // from the postgres adapter's introspection query, so no extra sort
  // is needed for determinism.
  return Array.from(map.values());
}

/**
 * Detect a junction table — one that models a binary relationship
 * between two other tables. Replaces the original strict "pure join
 * table" check with the Neo4j-style relaxed semantics: **metadata
 * columns are allowed and become edge properties**, as long as the
 * table's identity is structurally that of a relationship bridge.
 *
 * Criteria (ALL must hold):
 *
 *   1. **Exactly 2 FK groups.** This is still strict — ternary+ joins
 *      are rare in practice and much harder to model cleanly as
 *      edges (you'd need hyperedges which the canvas doesn't
 *      support). N-ary stays as a regular node.
 *
 *   2. **NOT referenced by FKs from other tables.** This is the
 *      critical safeguard added with the relaxed rules: if ANY other
 *      dataset has a FK pointing to this table, the table is a hub
 *      that other entities depend on, so we can't dissolve it into
 *      an edge without breaking those references. Strict join tables
 *      almost never fail this check; enriched ones (with surrogate
 *      PKs like `detalle_id`) sometimes do and correctly stay as
 *      nodes.
 *
 *   3. **Schema known and non-empty.**
 *
 * What we DROPPED from the original strict version:
 *   • No longer require every column to be an FK column. A junction
 *     table with extra metadata columns (`created_at`, `cantidad`,
 *     `precio`, …) is still recognised as a relationship; the
 *     metadata columns become edge properties via
 *     `extractJunctionMetadataProperties`.
 *
 * Why relaxed is the right default:
 *   Neo4j and every mature graph import tool collapses enriched
 *   junction tables by default because the resulting graphs are
 *   dramatically more traversable. "Give me all products in this
 *   order with their quantities" becomes 1 hop instead of 2. The
 *   user still sees every column — they just live on the edge
 *   instead of on a separate node.
 *
 * Safeguard semantics:
 *   The "not referenced by others" check is what keeps the
 *   representation lossless. A table that looks like a junction but
 *   is pointed at by other FKs MUST remain a node, otherwise those
 *   FKs become dangling references and the graph loses data.
 */
function isJunctionTable(
  dataset: DatasetForGenerator,
  referencedDatasetIds: ReadonlySet<string>,
): boolean {
  const fks = dataset.foreign_keys ?? [];
  if (fks.length === 0) return false;

  const groups = groupForeignKeys(fks);
  if (groups.length !== 2) return false;

  // Safeguard: if any other dataset has a FK whose target is this
  // dataset, this table is a first-class entity that other things
  // depend on — never collapse it.
  if (referencedDatasetIds.has(dataset.id)) return false;

  const cols = dataset.schema ?? [];
  if (cols.length === 0) return false;

  return true;
}

/**
 * Extract the "metadata" properties of a junction table that should
 * become edge properties after the table is collapsed. Rules:
 *
 *   • FK columns are EXCLUDED — they live in `nodeMapping`, not in
 *     `properties`, because their role is to identify endpoints.
 *   • Everything else (surrogate PKs like `detalle_id`, timestamps
 *     like `created_at`, payload columns like `cantidad` / `precio`)
 *     becomes a regular property on the edge.
 *   • The same isId cascade used for nodes runs on the metadata
 *     subset, so a surrogate PK — when present — is correctly
 *     flagged as the edge's own identifier. The canvas's build
 *     sidebar uses this to distinguish the edge's identity column
 *     from its payload columns.
 */
function extractJunctionMetadataProperties(
  dataset: DatasetForGenerator,
  referencedColumnsOnThisTable: ReadonlySet<string>,
): Array<{ name: string; column: string; type: string; isId?: boolean }> {
  const cols = dataset.schema ?? [];
  if (cols.length === 0) return [];

  const fkColumns = new Set(
    (dataset.foreign_keys ?? []).map((fk) => fk.column),
  );
  const metadataCols = cols.filter((c) => !fkColumns.has(c.name));
  if (metadataCols.length === 0) return [];

  // Run the isId cascade on the metadata subset. Rule 1 (persisted
  // isPrimaryKey) is the ONLY rule that reliably catches a surrogate
  // PK on a junction table, because rules 2-5 would otherwise pick
  // the first metadata column (often a timestamp or payload value)
  // and mark it as ID — which would be wrong. So the cascade still
  // runs, but in practice rule 1 is the one that matters here.
  const idNames = computeIdColumnNamesFromCols(
    metadataCols,
    dataset.foreign_keys ?? [],
    referencedColumnsOnThisTable,
  );

  return metadataCols.map((c) => {
    const prop: { name: string; column: string; type: string; isId?: boolean } = {
      name: c.name,
      column: c.name,
      type: c.type ?? 'text',
    };
    if (idNames.has(c.name)) prop.isId = true;
    return prop;
  });
}

/**
 * Stable, derivable node ID. Re-running the generator on the same
 * dataset list produces the same IDs, which means future "regenerate"
 * passes can patch the existing nodes in place (preserving any user
 * edits the canvas has applied on top).
 */
function makeNodeId(datasetId: string): string {
  return `gen-node-${datasetId}`;
}

/**
 * Stable edge ID derived from the OWNING dataset (where the FK lives)
 * and the constraint name. Two FKs with the same name on different
 * tables are scoped by the dataset id, so collisions are impossible.
 */
function makeEdgeId(ownerDatasetId: string, fkName: string): string {
  return `gen-edge-${ownerDatasetId}-${fkName}`;
}

/**
 * Stable edge ID for a join-table-derived edge. The owning entity
 * here is the join table itself, plus a stable suffix so the ID is
 * different from any "regular" FK edge that happens to share the
 * same dataset id.
 */
function makeJoinEdgeId(joinDatasetId: string): string {
  return `gen-join-${joinDatasetId}`;
}

/**
 * Compute the set of column names that identify a row in this dataset.
 *
 * The result is **guaranteed non-empty** when the dataset has at least
 * one column, because the cascade includes two defensive fallbacks.
 * This is critical: the catalog validator rejects any node that has
 * a dataset binding but no property flagged `isId`
 * ([schema-validator.ts NO_ID_PROPERTY](lib/graphs/schema-validator.ts)),
 * so a generator that can't produce an ID set would emit graphs that
 * fail validation on first click.
 *
 * Cascade of rules (evaluated in order; first one that yields ≥ 1
 * column wins — later rules are NOT tried as fallbacks when an earlier
 * rule succeeded):
 *
 *   1. **Persisted `isPrimaryKey` flag.** Added to ColumnSchema on
 *      2026-04-11. Captures composite primary keys natively — if the
 *      table has a (a, b) PK, both columns come back flagged. This is
 *      the correct, information-rich source of truth and matches
 *      exactly what the source database considers the PK.
 *
 *   2. **Literal name match 'id'.** The universal convention across
 *      most ORMs and schemas. Useful for datasets persisted BEFORE
 *      isPrimaryKey started flowing through the pipeline.
 *
 *   3. **Column is referenced as `refColumn` by FKs elsewhere.** If
 *      some OTHER table has a FK pointing to this column, it's
 *      provably a key (unique + not-null, otherwise the FK wouldn't
 *      be creatable). Catches PKs with non-standard names in legacy
 *      datasets.
 *
 *   4. **First non-FK column.** Defensive fallback for exotic tables
 *      where none of the above fire (no PK info, no 'id' column, not
 *      referenced by anyone). Picks the first column that is NOT
 *      itself an outbound FK — because an FK column is almost never
 *      the row's own identifier.
 *
 *   5. **First column.** Absolute last resort. Fires only if the
 *      table is entirely made of FK columns and has no obvious ID.
 *      The user can always correct the choice afterwards via the
 *      build sidebar.
 *
 * The fallbacks are defensive but not noisy: rules 4 and 5 will fire
 * on maybe 1% of real-world tables, and when they do the generated
 * graph still passes validation. A suboptimal ID is much better than
 * no ID at all.
 */
function computeIdColumnNames(
  dataset: DatasetForGenerator,
  referencedColumnsOnThisTable: ReadonlySet<string>,
): Set<string> {
  return computeIdColumnNamesFromCols(
    dataset.schema ?? [],
    dataset.foreign_keys ?? [],
    referencedColumnsOnThisTable,
  );
}

/**
 * Core cascade, operating on a raw column array. Extracted from
 * `computeIdColumnNames` so it can be reused by
 * `extractJunctionMetadataProperties` which only owns a SUBSET of a
 * dataset's columns (the non-FK metadata columns) and still needs the
 * same isId-detection logic to mark a surrogate PK when present.
 *
 * The 5 cascade rules documented on `computeIdColumnNames` apply
 * unchanged — this is purely a plumbing extraction, not a semantic
 * change.
 */
function computeIdColumnNamesFromCols(
  cols: DatasetColumn[],
  outboundFks: readonly DatasetForeignKey[],
  referencedColumnsOnThisTable: ReadonlySet<string>,
): Set<string> {
  if (cols.length === 0) return new Set();

  // Rule 1: persisted isPrimaryKey (native composite-PK support)
  const pkSet = new Set<string>();
  for (const c of cols) {
    if (c.isPrimaryKey === true) pkSet.add(c.name);
  }
  if (pkSet.size > 0) return pkSet;

  // Rule 2: literal 'id'
  const idCol = cols.find((c) => c.name.toLowerCase() === 'id');
  if (idCol) return new Set([idCol.name]);

  // Rule 3: referenced by FKs elsewhere
  const referenced = cols.filter((c) => referencedColumnsOnThisTable.has(c.name));
  if (referenced.length > 0) return new Set(referenced.map((c) => c.name));

  // Rule 4: first non-FK column
  const outboundFkColumns = new Set(outboundFks.map((fk) => fk.column));
  const nonFk = cols.find((c) => !outboundFkColumns.has(c.name));
  if (nonFk) return new Set([nonFk.name]);

  // Rule 5: desperation — first column, whatever it is
  return new Set([cols[0].name]);
}

/**
 * Single-column helper for the few places that need a specific PK
 * name (e.g. `nodeMapping.fromColumn` on FK-derived edges). Returns
 * the first name from `computeIdColumnNames` ordered by the original
 * schema column order. Never returns null for a non-empty schema.
 */
function resolvePrimaryKeyColumn(
  dataset: DatasetForGenerator,
  referencedColumnsOnThisTable: ReadonlySet<string>,
): string | null {
  const idSet = computeIdColumnNames(dataset, referencedColumnsOnThisTable);
  if (idSet.size === 0) return null;
  const cols = dataset.schema ?? [];
  // Preserve source-column order so composite PKs return the "first"
  // key column (by ordinal position) rather than whatever Set iteration
  // order happens to be — determinism matters for regenerate.
  for (const c of cols) {
    if (idSet.has(c.name)) return c.name;
  }
  // Unreachable in practice, but satisfy the type checker.
  return null;
}

/**
 * Build the property list for a node from its column schema. Every
 * column becomes a property; the subset returned by
 * `computeIdColumnNames` is flagged `isId: true` (potentially multiple
 * columns, for composite PKs).
 */
function buildNodeProperties(
  dataset: DatasetForGenerator,
  pkColumnsByTable: ReadonlyMap<string, ReadonlySet<string>>,
): Array<{ name: string; column: string; type: string; isId?: boolean }> {
  const cols = dataset.schema ?? [];
  if (cols.length === 0) return [];

  const referencedHere =
    pkColumnsByTable.get(stripQuotedName(dataset.name).toLowerCase()) ??
    (new Set<string>() as ReadonlySet<string>);
  const idNames = computeIdColumnNames(dataset, referencedHere);

  return cols.map((c) => {
    const prop: { name: string; column: string; type: string; isId?: boolean } = {
      name: c.name,
      column: c.name,
      type: c.type ?? 'text',
    };
    if (idNames.has(c.name)) prop.isId = true;
    return prop;
  });
}

/**
 * Build a reverse index: for each table NAME (lowercased, unqualified),
 * which of its columns are referenced by foreign keys living elsewhere?
 * This is the "third rule" of `buildNodeProperties`'s isId detection
 * — a column referenced as `refColumn` is provably a key on its table.
 *
 * The map is built ONCE per generation pass and shared across every
 * node, so it stays O(N) overall.
 */
function buildReferencedColumnIndex(
  datasets: DatasetForGenerator[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const ds of datasets) {
    const fks = ds.foreign_keys ?? [];
    for (const fk of fks) {
      const key = stripQuotedName(fk.refTable).toLowerCase();
      const set = map.get(key);
      if (set) set.add(fk.refColumn);
      else map.set(key, new Set([fk.refColumn]));
    }
  }
  return map;
}

/**
 * Build a name → dataset lookup for matching FK targets. Keys are
 * lowercased + stripped of schema qualifiers so the lookup tolerates
 * the slight name-shape variance between adapter outputs.
 *
 * If two datasets in the input have the same bare table name (e.g.
 * `public.users` and `staging.users` both showing up as name='users'
 * in the dataset list because the worker doesn't persist the schema
 * separately), the FIRST one wins. This is a known limitation; in
 * practice users sync one schema per source.
 */
function buildDatasetLookup(
  datasets: DatasetForGenerator[],
): Map<string, DatasetForGenerator> {
  const map = new Map<string, DatasetForGenerator>();
  for (const ds of datasets) {
    const key = stripQuotedName(ds.name).toLowerCase();
    if (!map.has(key)) map.set(key, ds);
  }
  return map;
}

/**
 * Build the set of dataset IDs that are referenced as FK targets from
 * ANY other dataset in the input. Used by `isJunctionTable` as the
 * critical safeguard: a table that others depend on cannot be
 * collapsed into an edge without breaking those dependencies.
 *
 * Runs in O(N × F) where N is datasets and F is average FKs per table
 * — the same order of magnitude as `buildReferencedColumnIndex`, so
 * we build both in one sweep of the input. Pre-computed ONCE per
 * generation and shared across every classification check.
 */
function buildReferencedDatasetIds(
  datasets: DatasetForGenerator[],
  lookup: ReadonlyMap<string, DatasetForGenerator>,
): Set<string> {
  const referenced = new Set<string>();
  for (const ds of datasets) {
    const fks = ds.foreign_keys ?? [];
    for (const fk of fks) {
      const targetKey = stripQuotedName(fk.refTable).toLowerCase();
      const targetDs = lookup.get(targetKey);
      if (targetDs) referenced.add(targetDs.id);
    }
  }
  return referenced;
}

// ============================================================================
// Label derivation — human-readable edge types
// ============================================================================

/**
 * Derive a human-readable relationship label from an FK group.
 *
 * Strategy:
 *   • Single-column FK: strip trailing `_id` (snake_case) or `Id`
 *     (camelCase) from the column name, uppercase. This produces
 *     readable labels from the ACTUAL semantic hint the schema gives
 *     us — the column name is almost always singular and carries
 *     domain meaning (`cliente_id` → `CLIENTE`, `created_by_id` →
 *     `CREATED_BY`, `manager_id` → `MANAGER`).
 *   • Composite FK (or single-column FK that's literally named `id`
 *     or becomes empty after stripping): fall back to the referenced
 *     table name.
 *
 * We deliberately avoid singularisation on the table-name fallback
 * because reliable English+Spanish pluralisation needs a proper
 * inflector library; stripping trailing `s` produces correct results
 * in most cases but breaks on edge cases like "especies" → "especie"
 * (vowel-stem plural). Using the raw table name gives consistent,
 * predictable labels that the user can rename if they prefer
 * verb-form convention like `BELONGS_TO_CLIENTE`.
 *
 * Examples (Spanish schema):
 *   • FK `cliente_id`  → `CLIENTE`
 *   • FK `producto_id` → `PRODUCTO`
 *   • FK `id_pedido`   → `ID_PEDIDO` (non-canonical naming; raw stem)
 *   • Composite        → `CLIENTES` (raw ref table name)
 *
 * Examples (English schema):
 *   • FK `customer_id` → `CUSTOMER`
 *   • FK `createdBy`   → (no suffix) → `CREATEDBY`
 *   • Composite        → `CUSTOMERS`
 */
function deriveFkLabel(group: FkGroup): string {
  if (group.pairs.length === 1) {
    return deriveLabelFromFkColumn(group.pairs[0].column, group.refTable);
  }
  // Composite FK: fall back to ref table.
  return stripQuotedName(group.refTable).toUpperCase();
}

/**
 * Column-based label derivation. Extracted from `deriveFkLabel` so
 * the soft-FK pass can reuse the exact same logic without having to
 * synthesise a fake `FkGroup` just to get a label out.
 *
 * Strategy mirrors `deriveFkLabel`:
 *   • Strip trailing `_id` / `Id` and uppercase the stem.
 *   • If nothing to strip, use the column name as-is uppercased.
 *   • Empty column (shouldn't happen in practice): fall back to the
 *     referenced table name.
 */
function deriveLabelFromFkColumn(columnName: string, refTable: string): string {
  const col = columnName.trim();
  const stem = col.replace(/_id$/i, '').replace(/Id$/, '');
  if (stem.length > 0 && stem !== col) {
    return stem.toUpperCase();
  }
  if (col.length > 0) return col.toUpperCase();
  return stripQuotedName(refTable).toUpperCase();
}

// ============================================================================
// Soft foreign-key detection (Sprint 2)
// ============================================================================

/**
 * Extract the stem (likely target table name) from a column name
 * that looks like a soft FK. Returns `null` if the column name
 * doesn't match any recognised pattern.
 *
 * Recognised patterns (case-insensitive):
 *   • `<stem>_id`     — snake_case, the overwhelming majority.
 *                       `cliente_id` → "cliente"
 *                       `created_by_user_id` → "created_by_user"
 *   • `id_<stem>`     — snake_case, less common but valid.
 *                       `id_cliente` → "cliente"
 *   • `<stem>Id`      — camelCase tail.
 *                       `customerId` → "customer"
 *
 * If the stem after stripping is empty (e.g. column literally named
 * `_id` or `Id`), we return null — there's nothing to resolve.
 */
function extractSoftFkStem(columnName: string): string | null {
  const col = columnName.trim();
  if (!col) return null;

  // Trailing `_id` (snake_case). Must have at least one char before `_id`.
  const trailingSnake = col.match(/^(.+)_id$/i);
  if (trailingSnake) return trailingSnake[1];

  // Trailing `Id` (camelCase). Must be at least 1 char before `Id`, and
  // the char before `Id` must be lowercase (otherwise it's a word like
  // `UUID` or `XMLID` which isn't a FK pattern).
  const trailingCamel = col.match(/^(.+[a-z])Id$/);
  if (trailingCamel) return trailingCamel[1];

  // Leading `id_` (snake_case).
  const leadingSnake = col.match(/^id_(.+)$/i);
  if (leadingSnake) return leadingSnake[1];

  return null;
}

/**
 * Given a stem extracted from a column name, find the dataset it
 * most likely refers to. Tries multiple variants because naming
 * conventions flip between singular columns (`cliente_id`) and
 * plural tables (`clientes`):
 *
 *   1. Stem itself (`cliente` → table `cliente`)
 *   2. Stem + 's' (`cliente` → `clientes`)      — Spanish/English
 *   3. Stem + 'es' (`ciudad` → `ciudades`)      — Spanish consonant plural
 *   4. Stem with 'y'→'ies' (`city` → `cities`)  — English
 *
 * First match wins (order is deterministic). Returns the full
 * dataset object so the caller has access to `id`, `schema`, etc.
 * Returns `null` if no variant matches — the soft FK is rejected.
 */
function resolveSoftFkTarget(
  stem: string,
  lookup: ReadonlyMap<string, DatasetForGenerator>,
): DatasetForGenerator | null {
  const s = stem.toLowerCase();
  if (!s) return null;

  // Variant 1: literal
  const v1 = lookup.get(s);
  if (v1) return v1;

  // Variant 2: +s
  const v2 = lookup.get(s + 's');
  if (v2) return v2;

  // Variant 3: +es (for stems ending in consonant)
  const v3 = lookup.get(s + 'es');
  if (v3) return v3;

  // Variant 4: English y→ies
  if (s.endsWith('y')) {
    const v4 = lookup.get(s.slice(0, -1) + 'ies');
    if (v4) return v4;
  }

  return null;
}

/**
 * Derive a human-readable label for a junction-table-derived edge.
 *
 * Uses the junction table's own name (uppercased), which in the
 * Neo4j convention is typically the natural relationship type name.
 * Users with Spanish schemas get labels like `DETALLES_PEDIDO`,
 * users with English schemas get labels like `ORDER_ITEMS` — both
 * already in UPPER_SNAKE_CASE form which is the standard Neo4j
 * relationship-type casing.
 *
 * Falls back to display_name when set (users with friendlier names
 * in the dataset registry get better labels automatically).
 */
function deriveJunctionLabel(junctionTable: DatasetForGenerator): string {
  const raw =
    (junctionTable.display_name && junctionTable.display_name.trim()) ||
    junctionTable.name;
  return stripQuotedName(raw).toUpperCase();
}

// ============================================================================
// Main entrypoint
// ============================================================================

/**
 * Generate a graph (nodes + edges) from a list of synced datasets.
 *
 * Pure function. Same input → same output. Safe to call from anywhere
 * (server route, client component, unit test) because it touches no
 * external state.
 *
 * Algorithm in 4 passes:
 *
 *   1. **Classify** every dataset as either 'node' or 'join-table'.
 *      Join-table classification only triggers when the strict criteria
 *      in `isPureJoinTable` are met — anything else stays as a node.
 *
 *   2. **Build nodes** for the 'node'-classified datasets. Position
 *      via grid layout (deterministic, centred on origin). Properties
 *      derived from `dataset.schema` with PK detection from FK refs.
 *
 *   3. **Build FK edges** from the FKs of the 'node'-classified
 *      datasets. Each FK group becomes one edge whose source is the
 *      owning node and whose target is the referenced node (looked up
 *      by table name). Composite FKs use the FIRST column pair as the
 *      `nodeMapping` and stash the full pair list in `attrs.fkPairs`
 *      for future inspection.
 *
 *   4. **Build join edges** from the 'join-table'-classified datasets.
 *      Each join table becomes ONE edge between the two referenced
 *      tables, carrying the join table's `id` as `attrs.datasetId`
 *      so the user can still see and edit the underlying data binding
 *      from the build sidebar.
 *
 * Edges whose source or target node doesn't exist (e.g. FK pointing to
 * an unsynced table) are silently dropped — counted in
 * `stats.danglingReferencesSkipped` so the caller can surface that
 * fact in the UI.
 */
export function generateGraphFromSchema(input: GenerateInput): GenerateOutput {
  const { datasets } = input;

  // Defensive: filter out anything obviously invalid before we start
  // building. Empty input → empty output, no error.
  const validDatasets = datasets.filter(
    (d): d is DatasetForGenerator => !!d && typeof d.id === 'string' && typeof d.name === 'string',
  );

  if (validDatasets.length === 0) {
    return {
      nodes: [],
      edges: [],
      stats: {
        datasetsConsidered: 0,
        nodesCreated: 0,
        edgesFromForeignKeys: 0,
        edgesFromSoftFks: 0,
        joinTablesDetected: 0,
        danglingReferencesSkipped: 0,
      },
    };
  }

  // ── Pre-compute lookups (one pass over the inputs each) ──────────
  // Order matters: the junction-table classifier (Pass 1) needs the
  // `referencedDatasetIds` safeguard, which in turn depends on the
  // name→dataset `lookup`. So we build the indexes BEFORE classifying.
  const referencedCols = buildReferencedColumnIndex(validDatasets);
  const lookup = buildDatasetLookup(validDatasets);
  const referencedDatasetIds = buildReferencedDatasetIds(validDatasets, lookup);

  // ── Pass 1: classify ──────────────────────────────────────────────
  // `isJunctionTable` is now relaxed (metadata columns allowed) BUT
  // guarded: a table that other datasets reference via FK cannot be
  // collapsed, because those references need a valid node target.
  // This keeps the representation lossless for hub-style tables
  // while still catching enriched N:M bridges like `detalles_pedido`.
  const nodeDatasets: DatasetForGenerator[] = [];
  const joinDatasets: DatasetForGenerator[] = [];
  for (const ds of validDatasets) {
    if (isJunctionTable(ds, referencedDatasetIds)) {
      joinDatasets.push(ds);
    } else {
      nodeDatasets.push(ds);
    }
  }

  // ── Pass 2: build nodes with placeholder positions ───────────────
  // Positions are filled in by the hybrid layout at the end of the
  // pipeline, once we've built all the edges and know which nodes
  // are connected vs orphaned. Every other node attribute (label,
  // type, properties, attrs) is computed here as before.
  const nodes: NonNullable<GraphState['nodes']> = nodeDatasets.map((ds) => {
    const label = (ds.display_name && ds.display_name.trim()) || stripQuotedName(ds.name);
    const properties = buildNodeProperties(ds, referencedCols);

    return {
      id: makeNodeId(ds.id),
      x: 0,
      y: 0,
      type: inferNodeType(ds.name),
      label,
      attrs: {
        datasetId: ds.id,
        properties,
        // The build sidebar expects these arrays to exist (even empty)
        // so its UI doesn't have to null-check on every render.
        constraints: [],
        indexes: [],
      },
    };
  });

  // Set of node ids that exist — used by both edge passes to drop
  // dangling references. Built from `nodes` (post-classification) so
  // FKs pointing to a join table become dangling and get counted.
  const existingNodeIds = new Set(nodes.map((n) => n.id));

  // Helper to resolve a refTable name to a node id, returning null
  // when the target isn't a node (either because the dataset wasn't
  // synced, or because it was classified as a join table).
  const resolveTargetNodeId = (refTable: string): string | null => {
    const targetDs = lookup.get(stripQuotedName(refTable).toLowerCase());
    if (!targetDs) return null;
    const id = makeNodeId(targetDs.id);
    return existingNodeIds.has(id) ? id : null;
  };

  let danglingReferencesSkipped = 0;

  // ── Pass 3: build FK edges from regular nodes ────────────────────
  // The edge's backing dataset is the OWNING table (the one that
  // holds the FK column), because each row in the owner's table IS
  // one instance of this relationship. Same paradigm as a join-table
  // edge, just with a different column partition: a join table has
  // (from_fk, to_fk); an FK-owning table has (primary_key, fk_col).
  //
  // This is a correction from the previous implementation, which
  // left `datasetId` unset on FK-derived edges and put `nodeMapping`
  // across two different tables — a semantic impossibility that the
  // validator rejects with EDGE_NO_DATASET / COLUMN_NOT_FOUND.
  const fkEdges: NonNullable<GraphState['edges']> = [];
  for (const ds of nodeDatasets) {
    const sourceNodeId = makeNodeId(ds.id);
    const ownerReferencedHere =
      referencedCols.get(stripQuotedName(ds.name).toLowerCase()) ??
      (new Set<string>() as ReadonlySet<string>);
    const ownerPrimaryKey = resolvePrimaryKeyColumn(ds, ownerReferencedHere);
    // No PK resolvable → owner node itself would be invalid (empty
    // schema), so skip FK edge generation from this dataset entirely.
    // The node still exists with whatever properties it has; we just
    // can't produce a valid edge mapping without a source-side ID.
    if (!ownerPrimaryKey) continue;

    const groups = groupForeignKeys(ds.foreign_keys ?? []);
    for (const group of groups) {
      const targetNodeId = resolveTargetNodeId(group.refTable);
      if (!targetNodeId) {
        danglingReferencesSkipped++;
        continue;
      }
      const firstPair = group.pairs[0];
      fkEdges.push({
        id: makeEdgeId(ds.id, group.name),
        source: sourceNodeId,
        target: targetNodeId,
        type: DEFAULT_EDGE_TYPE,
        attrs: {
          // Human-readable label derived from the FK column stem
          // (e.g., `cliente_id` → `CLIENTE`) rather than the raw
          // constraint name. Composite FKs fall back to the ref
          // table name. See `deriveFkLabel` for the full strategy.
          label: deriveFkLabel(group),
          // The edge is backed by the OWNING dataset — the table
          // where the FK column lives. Each row of this dataset is
          // one edge instance: the row's PK identifies the source
          // node, and the FK column identifies the target node.
          // This is what the validator expects and what makes the
          // build sidebar correctly surface the edge as "backed by
          // <owner table>".
          datasetId: ds.id,
          properties: [],
          constraints: [],
          indexes: [],
          // Both mapping columns live in the SAME dataset (the owner),
          // which is what the validator's COLUMN_NOT_FOUND check
          // requires. `fromColumn` is the owner's primary key (the
          // row identifier → source node ID) and `toColumn` is the
          // FK column (points to target node ID).
          nodeMapping: {
            fromColumn: ownerPrimaryKey,
            toColumn: firstPair.column,
          },
          // Composite FKs lose the extra pairs from `nodeMapping` but
          // we keep the full list under `fkPairs` so a future builder
          // pass can recover them.
          fkPairs: group.pairs,
        },
      });
    }
  }

  // ── Pass 3.5: build soft FK edges (Sprint 2) ─────────────────────
  // Heuristic detection for "soft" foreign keys — columns whose name
  // matches a FK-like pattern and whose stem resolves to a sibling
  // dataset, but which have NO formal FK constraint in the database
  // catalog. Common in legacy schemas, denormalised marts, and ORMs
  // that don't emit FKs for performance.
  //
  // Conservative rules (ALL must hold for a column to qualify):
  //   1. Column name matches `<stem>_id` / `id_<stem>` / `<stem>Id`.
  //   2. Stem resolves to a dataset in the lookup (via variants).
  //   3. Column is `nullable === false`. This is the conservative
  //      safeguard — nullable id-shaped columns are often optional
  //      metadata or free-form tags that happen to look like FKs but
  //      don't express a structural relationship.
  //   4. Column is NOT already covered by a formal FK on this table
  //      (don't double-emit the same relationship).
  //   5. The resolved target dataset has a resolvable primary key.
  //
  // Edges emitted here carry `attrs.inferred: true` so future UI can
  // render them distinctly (dashed stroke, legend badge, etc) without
  // losing the information that they were NOT in the catalog. The
  // validator doesn't check this flag — it's a pure pass-through
  // annotation.
  const softFkEdges: NonNullable<GraphState['edges']> = [];
  for (const ds of nodeDatasets) {
    const sourceNodeId = makeNodeId(ds.id);
    const cols = ds.schema ?? [];
    if (cols.length === 0) continue;

    const ownerReferencedHere =
      referencedCols.get(stripQuotedName(ds.name).toLowerCase()) ??
      (new Set<string>() as ReadonlySet<string>);
    const ownerPrimaryKey = resolvePrimaryKeyColumn(ds, ownerReferencedHere);
    // Can't produce a valid mapping without a source-side id. Skip
    // the whole dataset's soft FK pass — same behaviour as Pass 3.
    if (!ownerPrimaryKey) continue;

    // Skip columns already covered by a real FK — the formal one
    // always wins, and we don't want to emit two parallel edges for
    // the same logical relationship.
    const realFkColumns = new Set(
      (ds.foreign_keys ?? []).map((fk) => fk.column),
    );

    for (const col of cols) {
      // Rule 4: skip if already a real FK column.
      if (realFkColumns.has(col.name)) continue;

      // Rule 3: conservative NOT NULL guard.
      if (col.nullable !== false) continue;

      // Rule 1: column name matches a FK-like pattern.
      const stem = extractSoftFkStem(col.name);
      if (!stem) continue;

      // Rule 2: stem resolves to a target dataset.
      const targetDs = resolveSoftFkTarget(stem, lookup);
      if (!targetDs) continue;

      // Don't infer a self-reference via naming alone — the stem
      // accidentally matching the owner's own name is almost always
      // noise (a column like `parent_id` in a `parent` table). Real
      // self-references are caught by formal FKs, not heuristics.
      if (targetDs.id === ds.id) continue;

      // Target must be a node in the graph (not a collapsed junction).
      const targetNodeId = resolveTargetNodeId(targetDs.name);
      if (!targetNodeId) {
        danglingReferencesSkipped++;
        continue;
      }

      // Rule 5: target must have a resolvable PK.
      const targetReferencedHere =
        referencedCols.get(stripQuotedName(targetDs.name).toLowerCase()) ??
        (new Set<string>() as ReadonlySet<string>);
      const targetPrimaryKey = resolvePrimaryKeyColumn(
        targetDs,
        targetReferencedHere,
      );
      if (!targetPrimaryKey) continue;

      softFkEdges.push({
        id: `gen-soft-${ds.id}-${col.name}`,
        source: sourceNodeId,
        target: targetNodeId,
        type: DEFAULT_EDGE_TYPE,
        attrs: {
          label: deriveLabelFromFkColumn(col.name, targetDs.name),
          // Same binding as a real FK edge: the owning dataset backs
          // the relationship, and both mapping columns (PK of owner
          // + the soft FK column itself) live in it.
          datasetId: ds.id,
          properties: [],
          constraints: [],
          indexes: [],
          nodeMapping: {
            fromColumn: ownerPrimaryKey,
            toColumn: col.name,
          },
          // Single synthetic pair for consistency with real FK edges.
          fkPairs: [{ column: col.name, refColumn: targetPrimaryKey }],
          // Flag distinguishing this from a catalog-backed FK. Future
          // UI can use it to render inferred edges differently; the
          // validator ignores it.
          inferred: true,
        },
      });
    }
  }

  // ── Pass 4: build edges from junction tables ─────────────────────
  // Each junction table dissolves into a single edge between its
  // two referenced tables. Non-FK columns (surrogate PKs, timestamps,
  // payload columns like `cantidad` / `precio`) become `properties`
  // on the edge, mirroring Neo4j's "relationship with properties"
  // model. The source-of-truth for the junction's identity stays on
  // `datasetId` so the build sidebar correctly surfaces it as "this
  // relationship is backed by table X".
  const joinEdges: NonNullable<GraphState['edges']> = [];
  for (const ds of joinDatasets) {
    const groups = groupForeignKeys(ds.foreign_keys ?? []);
    // Defensive — isJunctionTable already checked this, but keep the
    // guard so a future refactor of the classifier can't accidentally
    // produce a crash here.
    if (groups.length !== 2) continue;

    const [a, b] = groups;
    const sourceNodeId = resolveTargetNodeId(a.refTable);
    const targetNodeId = resolveTargetNodeId(b.refTable);

    if (!sourceNodeId || !targetNodeId) {
      danglingReferencesSkipped++;
      continue;
    }

    const firstA = a.pairs[0];
    const firstB = b.pairs[0];

    // Extract metadata columns as edge properties. For a "pure" join
    // table with zero metadata this returns [] and the edge looks
    // exactly like the previous strict implementation. For an
    // enriched junction like `detalles_pedido(detalle_id, pedido_id,
    // producto_id, cantidad, precio)`, this returns [detalle_id,
    // cantidad, precio] with `detalle_id` flagged as isId (via the
    // cascade — rule 1 persisted isPrimaryKey).
    const junctionRefs =
      referencedCols.get(stripQuotedName(ds.name).toLowerCase()) ??
      (new Set<string>() as ReadonlySet<string>);
    const edgeProperties = extractJunctionMetadataProperties(ds, junctionRefs);

    joinEdges.push({
      id: makeJoinEdgeId(ds.id),
      source: sourceNodeId,
      target: targetNodeId,
      type: DEFAULT_EDGE_TYPE,
      attrs: {
        // Derived junction label: junction table name uppercased,
        // which in the Neo4j convention is the natural relationship
        // type name (`DETALLES_PEDIDO`, `ORDER_ITEMS`, `POST_TAGS`).
        label: deriveJunctionLabel(ds),
        // Junction edges have a backing dataset — the junction table
        // itself. Surfacing it via `datasetId` makes the build
        // sidebar treat the edge as "this many-to-many is backed by
        // table X", and the user can see + map any extra metadata
        // columns alongside the mapping.
        datasetId: ds.id,
        // Metadata columns become edge properties (non-FK columns of
        // the junction table). Pure join tables emit `[]`; enriched
        // ones emit the actual metadata.
        properties: edgeProperties,
        constraints: [],
        indexes: [],
        // The two FK columns on the junction table become the
        // canonical "from / to" pair the canvas uses to resolve
        // join rows back into endpoints. Both columns live in the
        // junction table itself (the backing dataset), which is what
        // the validator's COLUMN_NOT_FOUND check requires.
        nodeMapping: {
          fromColumn: firstA.column,
          toColumn: firstB.column,
        },
        fkPairs: [...a.pairs, ...b.pairs],
      },
    });
  }

  // ── Pass 5: hybrid layout — force-directed + orphan ring ─────────
  // Now that every edge is built, we know which nodes participate
  // in at least one relationship and which are "orphans" (datasets
  // with no FK, no soft FK, no junction link to anything). The
  // layout is a hybrid:
  //
  //   • Connected nodes go through Fruchterman-Reingold. They
  //     produce the natural "hairball" with intersections and
  //     branches — the professional graph visualization look.
  //   • Orphans sit on an outer ring around the connected cluster.
  //     They're unambiguously separate, the ring radius scales to
  //     the cluster's bbox so the two layers never overlap, and
  //     the ring order is alphabetical by dataset name for
  //     display stability.
  //
  // This step MUST run after all edges are built (it reads the
  // complete edge list to classify nodes) and BEFORE the return
  // (it mutates `nodes[].x/y` in place).
  const allEdgesForLayout = [...fkEdges, ...softFkEdges, ...joinEdges];

  // Collect the set of node IDs that participate in at least one
  // edge. A node is "connected" iff it appears as source OR target
  // of any edge; "orphan" otherwise. We deliberately count both
  // endpoints because a one-way FK still anchors both sides into
  // the force layout.
  const connectedNodeIds = new Set<string>();
  for (const e of allEdgesForLayout) {
    connectedNodeIds.add(e.source);
    connectedNodeIds.add(e.target);
  }

  // Partition the nodes. The connected list preserves insertion
  // order (matches `nodeDatasets`), which is deterministic.
  // Orphans get sorted alphabetically by their bound dataset name
  // — stable ordering that the user can predict when scanning
  // the outer ring clockwise.
  const connectedNodes = nodes.filter((n) => connectedNodeIds.has(n.id));
  const orphanNodes = nodes.filter((n) => !connectedNodeIds.has(n.id));
  orphanNodes.sort((a, b) =>
    (a.label ?? '').localeCompare(b.label ?? ''),
  );

  // Run the D3-style force-directed layout on the connected
  // subgraph. Edges are reduced to bare [source, target] pairs —
  // the algorithm doesn't care about the edge's type, label, or
  // dataset binding, only the connectivity (which drives the
  // per-edge link force + each node's degree for stiffness bias).
  const fdEdges: Array<readonly [string, string]> = allEdgesForLayout.map(
    (e) => [e.source, e.target] as const,
  );
  const connectedPositions = d3ForceDirectedLayout(
    connectedNodes.map((n) => n.id),
    fdEdges,
  );

  // Place orphans on an outer ring scaled to the connected cluster.
  // If there are no connected nodes (a schema with zero FKs /
  // soft FKs / junctions), the cluster radius is 0 and the ring
  // floor kicks in — the orphans themselves become the entire
  // layout as a single clean ring.
  const clusterMaxRadius = maxRadiusFromOrigin(connectedPositions);
  const orphanPositions = orphanRingLayout(
    orphanNodes.map((n) => n.id),
    clusterMaxRadius,
  );

  // Assign positions back onto the node skeletons. In-place
  // mutation is fine because `nodes` is a fresh array owned by
  // this function — no callers are observing it yet.
  for (const n of connectedNodes) {
    const p = connectedPositions.get(n.id);
    if (p) {
      n.x = p.x;
      n.y = p.y;
    }
  }
  for (const n of orphanNodes) {
    const p = orphanPositions.get(n.id);
    if (p) {
      n.x = p.x;
      n.y = p.y;
    }
  }

  return {
    nodes,
    // Edge ordering: real FKs first, soft FKs second, junction-derived
    // edges last. This order is stable across runs (each pass is
    // deterministic) so regenerate produces byte-identical output for
    // unchanged inputs. The canvas hydration treats all edges
    // uniformly — ordering is purely for determinism and inspection.
    edges: [...fkEdges, ...softFkEdges, ...joinEdges],
    stats: {
      datasetsConsidered: validDatasets.length,
      nodesCreated: nodes.length,
      edgesFromForeignKeys: fkEdges.length,
      edgesFromSoftFks: softFkEdges.length,
      joinTablesDetected: joinEdges.length,
      danglingReferencesSkipped,
    },
  };
}
