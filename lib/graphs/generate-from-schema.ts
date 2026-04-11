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
 * Grid layout config. Wide enough that nodes don't visually overlap
 * even with long labels (the build sidebar shows full table names).
 * The canvas's force layout reorganises this on mount, so the grid is
 * a transient seed — only its determinism matters, not its prettiness.
 */
const LAYOUT_COLUMNS = 4;
const LAYOUT_X_SPACING = 320;
const LAYOUT_Y_SPACING = 240;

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
 * Deterministic position from a 0-based index. The grid is centred
 * around x=0 so that any dataset count produces a layout that's
 * roughly balanced around the origin — important because the canvas
 * fits the camera to the bbox of the hydrated nodes (GraphCanvas.tsx
 * line 2191), so an off-centre seed would land the user looking at a
 * corner of their graph.
 */
function gridPosition(index: number): { x: number; y: number } {
  const col = index % LAYOUT_COLUMNS;
  const row = Math.floor(index / LAYOUT_COLUMNS);
  // Centre horizontally: cols 0..3 → offsets -1.5..1.5 in column units.
  const xOffset = (col - (LAYOUT_COLUMNS - 1) / 2) * LAYOUT_X_SPACING;
  const yOffset = row * LAYOUT_Y_SPACING;
  return { x: xOffset, y: yOffset };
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
 * Detect a "pure" join table — one that only exists to bridge two
 * other tables and carries no metadata of its own.
 *
 * Strict criteria (any failure → not a join table → render as a node):
 *   1. Exactly 2 FK groups (so the table bridges 2 entities, not 3+).
 *   2. The schema is known and non-empty.
 *   3. EVERY column in the schema is an FK column.
 *
 * Why strict? Anything looser silently hides data from the user. A
 * `post_tags` table with only `(post_id, tag_id)` is a join table.
 * Add a `created_at` and it becomes "a relation with metadata", which
 * deserves to be a first-class node so the user can map that
 * timestamp as a property. The user can still manually convert
 * borderline cases through the build sidebar after generation.
 */
function isPureJoinTable(dataset: DatasetForGenerator): boolean {
  const fks = dataset.foreign_keys ?? [];
  if (fks.length === 0) return false;

  const groups = groupForeignKeys(fks);
  if (groups.length !== 2) return false;

  const cols = dataset.schema ?? [];
  if (cols.length === 0) return false;

  const fkColumns = new Set(fks.map((fk) => fk.column));
  return cols.every((c) => fkColumns.has(c.name));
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
  const cols = dataset.schema ?? [];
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
  const outboundFkColumns = new Set(
    (dataset.foreign_keys ?? []).map((fk) => fk.column),
  );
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
        joinTablesDetected: 0,
        danglingReferencesSkipped: 0,
      },
    };
  }

  // ── Pass 1: classify ──────────────────────────────────────────────
  const nodeDatasets: DatasetForGenerator[] = [];
  const joinDatasets: DatasetForGenerator[] = [];
  for (const ds of validDatasets) {
    if (isPureJoinTable(ds)) {
      joinDatasets.push(ds);
    } else {
      nodeDatasets.push(ds);
    }
  }

  // ── Pre-compute lookups (one pass over the inputs each) ──────────
  const referencedCols = buildReferencedColumnIndex(validDatasets);
  // Lookup goes against the FULL dataset list, not just nodeDatasets,
  // because a join-table edge's endpoints may resolve to nodes that
  // exist in nodeDatasets — but we use the same key vocabulary either
  // way, so passing everything is fine and more defensive.
  const lookup = buildDatasetLookup(validDatasets);

  // ── Pass 2: build nodes ───────────────────────────────────────────
  const nodes: NonNullable<GraphState['nodes']> = nodeDatasets.map((ds, idx) => {
    const { x, y } = gridPosition(idx);
    const label = (ds.display_name && ds.display_name.trim()) || stripQuotedName(ds.name);
    const properties = buildNodeProperties(ds, referencedCols);

    return {
      id: makeNodeId(ds.id),
      x,
      y,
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
          // Human-readable label for the edge — composite FKs surface
          // the column count so the user can spot them at a glance.
          label:
            group.pairs.length > 1
              ? `${group.name} (composite, ${group.pairs.length} cols)`
              : group.name,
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

  // ── Pass 4: build edges from join tables ─────────────────────────
  const joinEdges: NonNullable<GraphState['edges']> = [];
  for (const ds of joinDatasets) {
    const groups = groupForeignKeys(ds.foreign_keys ?? []);
    if (groups.length !== 2) continue; // defensive — isPureJoinTable already checked

    const [a, b] = groups;
    const sourceNodeId = resolveTargetNodeId(a.refTable);
    const targetNodeId = resolveTargetNodeId(b.refTable);

    if (!sourceNodeId || !targetNodeId) {
      danglingReferencesSkipped++;
      continue;
    }

    const firstA = a.pairs[0];
    const firstB = b.pairs[0];
    const label = stripQuotedName(ds.display_name || ds.name);

    joinEdges.push({
      id: makeJoinEdgeId(ds.id),
      source: sourceNodeId,
      target: targetNodeId,
      type: DEFAULT_EDGE_TYPE,
      attrs: {
        label,
        // Join-table edges DO have a backing dataset — the join
        // table itself. Surfacing it via `datasetId` makes the
        // build sidebar treat the edge as "this many-to-many is
        // backed by table X", and the user can map any extra
        // columns on the join table as edge properties.
        datasetId: ds.id,
        properties: [],
        constraints: [],
        indexes: [],
        // The two FK columns on the join table become the
        // canonical "from / to" pair the canvas uses to resolve
        // join rows back into endpoints. The OPPOSITE side
        // (refColumn) lives on the endpoint node already, so it's
        // implicit.
        nodeMapping: {
          fromColumn: firstA.column,
          toColumn: firstB.column,
        },
        fkPairs: [...a.pairs, ...b.pairs],
      },
    });
  }

  return {
    nodes,
    edges: [...fkEdges, ...joinEdges],
    stats: {
      datasetsConsidered: validDatasets.length,
      nodesCreated: nodes.length,
      edgesFromForeignKeys: fkEdges.length,
      joinTablesDetected: joinEdges.length,
      danglingReferencesSkipped,
    },
  };
}
