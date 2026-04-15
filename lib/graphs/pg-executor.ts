// lib/graphs/pg-executor.ts
// ═══════════════════════════════════════════════════════════════════
// PostgreSQL pushdown executor for graph queries.
//
// Executes chip-based queries directly against dataset_rows using
// the partial indexes created by schema-compiler.ts.  No KuZu
// needed — scales to millions of rows per dataset.
// ═══════════════════════════════════════════════════════════════════

import { workerDb } from '@/lib/db/worker-pool';
import type {
  QueryChip,
  QueryNodeChip,
  QueryEdgeLabel,
  QueryResult,
  UnifiedNode,
  UnifiedEdge,
} from './query-types';
import { buildNodeId, buildDisplay } from './query-types';

// ── Safety ─────────────────────────────────────────────────────

const SAFE_COLUMN_RE = /^[a-zA-Z0-9_ .\-]+$/;
function isSafeColumn(name: string): boolean {
  return SAFE_COLUMN_RE.test(name) && name.length > 0 && name.length <= 128;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(val: string): boolean {
  return UUID_RE.test(val);
}

// ── Helpers ────────────────────────────────────────────────────

/** Map a raw dataset_rows row to a UnifiedNode. */
function rowToNode(
  label: string,
  datasetId: string,
  idColumns: string[],
  properties: Array<{ name: string; column: string }>,
  row: { row_index: number; data: Record<string, unknown> },
): UnifiedNode {
  const data = row.data ?? {};
  const props: Record<string, unknown> = {};
  for (const p of properties) {
    const col = p.column ?? p.name;
    props[p.name] = data[col];
  }
  const id = buildNodeId(label, idColumns, data, row.row_index);
  return { id, label, datasetId, properties: props, display: buildDisplay(props, id) };
}

/** Extract the PK value(s) from a data row for a given set of id columns. */
function extractPk(idColumns: string[], data: Record<string, unknown>): string {
  return idColumns.map((c) => String(data[c] ?? '')).join(':');
}

// ── Single node search ─────────────────────────────────────────

/**
 * Execute a single-node search against dataset_rows.
 *
 * Strategy based on filter column type:
 *   - ID column  → exact match (=) → B-tree partial index
 *   - Other prop → ILIKE substring → GIN trigram partial index
 */
export async function executePgSingle(
  chip: QueryNodeChip,
  limit: number,
): Promise<QueryResult> {
  const t0 = Date.now();
  if (!isUuid(chip.datasetId)) {
    return { nodes: [], edges: [], route: 'pg-single', elapsed: 0 };
  }

  let sql = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1`;
  const params: unknown[] = [chip.datasetId];

  if (chip.filter && isSafeColumn(chip.filter.column)) {
    const isIdColumn = chip.properties.some(
      (p) => p.column === chip.filter!.column && p.isId,
    );

    if (isIdColumn) {
      // Exact match → hits B-tree partial index (node_id purpose)
      sql += ` AND data->>'${chip.filter.column}' = $2`;
    } else {
      // Substring match → hits GIN trigram partial index (property purpose)
      sql += ` AND data->>'${chip.filter.column}' ILIKE '%' || $2 || '%'`;
    }
    params.push(chip.filter.value);
  }

  sql += ` ORDER BY row_index LIMIT $${params.length + 1}`;
  params.push(Math.min(limit, 200));

  const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(sql, params);

  const nodes = rows.map((r) => rowToNode(
    chip.label, chip.datasetId, chip.idColumns, chip.properties, r,
  ));

  return { nodes, edges: [], route: 'pg-single', elapsed: Date.now() - t0 };
}

// ── Chain pattern (multi-hop JOINs) ────────────────────────────

/**
 * Execute a chain pattern via sequential PG hops.
 *
 * For each hop:
 *   1. Resolve edge (FK or join-table) from current node PKs
 *   2. Load target nodes by resolved PKs
 *   3. Accumulate nodes + edges into result maps
 */
export async function executePgChain(
  chips: QueryChip[],
  resolvedEdges: QueryEdgeLabel[],
  limit: number,
): Promise<QueryResult> {
  const t0 = Date.now();
  const allNodes = new Map<string, UnifiedNode>();
  const allEdges = new Map<string, UnifiedEdge>();
  const hopCap = Math.min(limit * 10, 300);

  // Extract node chips in order
  const nodeChips: QueryNodeChip[] = [];
  for (const c of chips) {
    if (c.kind === 'node') nodeChips.push(c);
  }

  if (nodeChips.length < 2 || resolvedEdges.length < 1) {
    return { nodes: [], edges: [], route: 'pg-chain', elapsed: 0 };
  }

  // ── Hop 0: load initial nodes ────────────────────────────────
  const firstChip = nodeChips[0];
  const initialNodes = await loadNodes(firstChip, limit);
  for (const n of initialNodes) allNodes.set(n.id, n);

  let currentNodes = initialNodes;

  // ── Hop 1..N: resolve edges + load next nodes ────────────────
  for (let i = 0; i < resolvedEdges.length; i++) {
    const edgeDef = resolvedEdges[i];
    const srcChip = nodeChips[i];
    const tgtChip = nodeChips[i + 1];
    if (!tgtChip) break;

    const isForward = edgeDef.sourceLabel === srcChip.label;
    const result = await resolveHop(
      currentNodes, edgeDef, srcChip, tgtChip, isForward, hopCap,
    );

    for (const n of result.nodes) allNodes.set(n.id, n);
    for (const e of result.edges) allEdges.set(e.id, e);

    currentNodes = result.nodes;
    if (currentNodes.length === 0) break;
  }

  return {
    nodes: [...allNodes.values()],
    edges: [...allEdges.values()],
    route: 'pg-chain',
    elapsed: Date.now() - t0,
  };
}

// ── Internal hop resolution ────────────────────────────────────

async function loadNodes(chip: QueryNodeChip, limit: number): Promise<UnifiedNode[]> {
  if (!isUuid(chip.datasetId)) return [];

  let sql = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1`;
  const params: unknown[] = [chip.datasetId];

  if (chip.filter && isSafeColumn(chip.filter.column)) {
    const isIdColumn = chip.properties.some(
      (p) => p.column === chip.filter!.column && p.isId,
    );
    if (isIdColumn) {
      sql += ` AND data->>'${chip.filter.column}' = $2`;
    } else {
      sql += ` AND data->>'${chip.filter.column}' ILIKE '%' || $2 || '%'`;
    }
    params.push(chip.filter.value);
  }

  sql += ` ORDER BY row_index LIMIT $${params.length + 1}`;
  params.push(Math.min(limit, 200));

  const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(sql, params);
  return rows.map((r) => rowToNode(chip.label, chip.datasetId, chip.idColumns, chip.properties, r));
}

interface HopResult {
  nodes: UnifiedNode[];
  edges: UnifiedEdge[];
}

async function resolveHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcChip: QueryNodeChip,
  tgtChip: QueryNodeChip,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  if (sourceNodes.length === 0) return { nodes: [], edges: [] };

  const hasJoinTable = edgeDef.datasetId && edgeDef.fromColumn && edgeDef.toColumn;

  if (hasJoinTable) {
    return resolveJoinTableHop(sourceNodes, edgeDef, srcChip, tgtChip, isForward, limit);
  }

  return resolveFkHop(sourceNodes, edgeDef, srcChip, tgtChip, isForward, limit);
}

/**
 * Resolve a hop via a join table (edge has its own dataset).
 *
 * 1. Extract source PKs
 * 2. Query join table WHERE data->>'fromCol' = ANY(sourcePKs)
 * 3. Extract target PKs from join-table rows
 * 4. Query target dataset WHERE data->>'pk' = ANY(targetPKs)
 * 5. Build edges
 */
async function resolveJoinTableHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcChip: QueryNodeChip,
  tgtChip: QueryNodeChip,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  const matchCol = isForward ? edgeDef.fromColumn! : edgeDef.toColumn!;
  const otherCol = isForward ? edgeDef.toColumn! : edgeDef.fromColumn!;

  if (!isSafeColumn(matchCol) || !isSafeColumn(otherCol) || !isUuid(edgeDef.datasetId!)) {
    return { nodes: [], edges: [] };
  }

  // Extract source PK values
  const srcPks = sourceNodes.map((n) => {
    const pkCols = srcChip.idColumns;
    return pkCols.length > 0
      ? pkCols.map((c) => String(n.properties[c] ?? '')).join(':')
      : n.id.split(':').slice(1).join(':');
  }).filter(Boolean);

  if (srcPks.length === 0) return { nodes: [], edges: [] };

  // For single-column PKs, use the raw value. For composite, this won't work via simple ANY.
  // Most common case is single PK.
  const srcIdCol = srcChip.idColumns[0];
  const srcPkValues = sourceNodes
    .map((n) => String(n.properties[srcIdCol] ?? ''))
    .filter(Boolean);

  if (srcPkValues.length === 0) return { nodes: [], edges: [] };

  // Query join table
  const { rows: joinRows } = await workerDb.query<{ data: Record<string, unknown> }>(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${matchCol}' = ANY($2::text[]) LIMIT $3`,
    [edgeDef.datasetId, srcPkValues, limit],
  );

  // Extract target PK values from join rows
  const tgtPkValues = [...new Set(
    joinRows.map((r) => String((r.data ?? {})[otherCol] ?? '')).filter(Boolean),
  )];

  if (tgtPkValues.length === 0) return { nodes: [], edges: [] };

  // Load target nodes
  const tgtIdCol = tgtChip.idColumns[0];
  if (!tgtIdCol || !isSafeColumn(tgtIdCol) || !isUuid(tgtChip.datasetId)) {
    return { nodes: [], edges: [] };
  }

  const { rows: tgtRows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
    `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${tgtIdCol}' = ANY($2::text[]) LIMIT $3`,
    [tgtChip.datasetId, tgtPkValues, limit],
  );

  const targetNodes = tgtRows.map((r) =>
    rowToNode(tgtChip.label, tgtChip.datasetId, tgtChip.idColumns, tgtChip.properties, r),
  );

  // Build edge lookup for target nodes
  const tgtById = new Map(targetNodes.map((n) => [String(n.properties[tgtIdCol] ?? ''), n]));

  // Build edges from join rows
  const edges: UnifiedEdge[] = [];
  const srcById = new Map(sourceNodes.map((n) => [String(n.properties[srcIdCol] ?? ''), n]));

  for (const jr of joinRows) {
    const d = jr.data ?? {};
    const srcPk = String(d[matchCol] ?? '');
    const tgtPk = String(d[otherCol] ?? '');
    const srcNode = srcById.get(srcPk);
    const tgtNode = tgtById.get(tgtPk);
    if (srcNode && tgtNode) {
      const sourceId = isForward ? srcNode.id : tgtNode.id;
      const targetId = isForward ? tgtNode.id : srcNode.id;
      const edgeId = `${edgeDef.label}|${sourceId}|${targetId}`;
      edges.push({ id: edgeId, label: edgeDef.label, sourceId, targetId });
    }
  }

  return { nodes: targetNodes, edges };
}

/**
 * Resolve a hop via FK (no join table).
 *
 * Forward: source row has FK column pointing to target PK.
 * Reverse: scan target rows whose FK = source PK.
 */
async function resolveFkHop(
  sourceNodes: UnifiedNode[],
  edgeDef: QueryEdgeLabel,
  srcChip: QueryNodeChip,
  tgtChip: QueryNodeChip,
  isForward: boolean,
  limit: number,
): Promise<HopResult> {
  const fkCol = edgeDef.fromColumn;
  if (!fkCol || !isSafeColumn(fkCol)) return { nodes: [], edges: [] };

  if (isForward) {
    // FK is on the source table pointing to target PK
    // Extract FK values from source node properties
    const fkValues = [...new Set(
      sourceNodes.map((n) => String(n.properties[fkCol] ?? '')).filter(Boolean),
    )];
    if (fkValues.length === 0) return { nodes: [], edges: [] };

    const tgtIdCol = tgtChip.idColumns[0];
    if (!tgtIdCol || !isSafeColumn(tgtIdCol) || !isUuid(tgtChip.datasetId)) {
      return { nodes: [], edges: [] };
    }

    const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
      `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${tgtIdCol}' = ANY($2::text[]) LIMIT $3`,
      [tgtChip.datasetId, fkValues, limit],
    );

    const targetNodes = rows.map((r) =>
      rowToNode(tgtChip.label, tgtChip.datasetId, tgtChip.idColumns, tgtChip.properties, r),
    );

    // Build edges: source.FK → target.PK
    const tgtById = new Map(targetNodes.map((n) => [String(n.properties[tgtIdCol] ?? ''), n]));
    const edges: UnifiedEdge[] = [];

    for (const src of sourceNodes) {
      const fkVal = String(src.properties[fkCol] ?? '');
      const tgt = tgtById.get(fkVal);
      if (tgt) {
        const edgeId = `${edgeDef.label}|${src.id}|${tgt.id}`;
        edges.push({ id: edgeId, label: edgeDef.label, sourceId: src.id, targetId: tgt.id });
      }
    }

    return { nodes: targetNodes, edges };
  }

  // Reverse: scan target (which is the edge's source) for rows whose FK matches our PK
  const srcIdCol = srcChip.idColumns[0];
  if (!srcIdCol || !isUuid(tgtChip.datasetId)) return { nodes: [], edges: [] };

  const srcPkValues = [...new Set(
    sourceNodes.map((n) => String(n.properties[srcIdCol] ?? '')).filter(Boolean),
  )];
  if (srcPkValues.length === 0) return { nodes: [], edges: [] };

  const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
    `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND data->>'${fkCol}' = ANY($2::text[]) LIMIT $3`,
    [tgtChip.datasetId, srcPkValues, limit],
  );

  const targetNodes = rows.map((r) =>
    rowToNode(tgtChip.label, tgtChip.datasetId, tgtChip.idColumns, tgtChip.properties, r),
  );

  const edges: UnifiedEdge[] = [];
  const srcById = new Map(sourceNodes.map((n) => [String(n.properties[srcIdCol] ?? ''), n]));

  for (const tgtNode of targetNodes) {
    const fkVal = String(tgtNode.properties[fkCol] ?? '');
    const srcNode = srcById.get(fkVal);
    if (srcNode) {
      const edgeId = `${edgeDef.label}|${tgtNode.id}|${srcNode.id}`;
      edges.push({ id: edgeId, label: edgeDef.label, sourceId: tgtNode.id, targetId: srcNode.id });
    }
  }

  return { nodes: targetNodes, edges };
}
