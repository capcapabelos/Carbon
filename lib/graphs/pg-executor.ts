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
import {
  isSafeColumn,
  isUuid,
  rowToNode,
  resolveHop,
} from './pg-edge-resolver';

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
    const propDef = chip.properties.find(p => p.column === chip.filter!.column);
    const isIdColumn = propDef?.isId;
    const isNumericOrBool = propDef?.dataType === 'number' || propDef?.dataType === 'boolean' || propDef?.dataType === 'date';

    if (isIdColumn || isNumericOrBool) {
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

  const nodes = rows.map((r) => rowToNode(chip, r));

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

// ── Internal node loading ────────────────────────────────────

async function loadNodes(chip: QueryNodeChip, limit: number): Promise<UnifiedNode[]> {
  if (!isUuid(chip.datasetId)) return [];

  let sql = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1`;
  const params: unknown[] = [chip.datasetId];

  if (chip.filter && isSafeColumn(chip.filter.column)) {
    const propDef = chip.properties.find(p => p.column === chip.filter!.column);
    const isIdColumn = propDef?.isId;
    const isNumericOrBool = propDef?.dataType === 'number' || propDef?.dataType === 'boolean' || propDef?.dataType === 'date';
    
    if (isIdColumn || isNumericOrBool) {
      sql += ` AND data->>'${chip.filter.column}' = $2`;
    } else {
      sql += ` AND data->>'${chip.filter.column}' ILIKE '%' || $2 || '%'`;
    }
    params.push(chip.filter.value);
  }

  sql += ` ORDER BY row_index LIMIT $${params.length + 1}`;
  params.push(Math.min(limit, 200));

  const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(sql, params);
  return rows.map((r) => rowToNode(chip, r));
}

// ── IR-based node mapping ──────────────────────────────────────

import type { IRNode } from './graph-query-ir';
import { buildNodeId, buildDisplay } from './query-types';

/**
 * Map a raw PG row to a UnifiedNode using IR node metadata.
 * Used by ir-executor when running SQL generated from IR lowering.
 */
export function rowToNodeFromIR(
  irNode: IRNode,
  row: { row_index: number; data: Record<string, unknown> },
): UnifiedNode {
  const d = row.data ?? {};
  const id = buildNodeId(irNode.label, irNode.idColumns, d, row.row_index);
  const props: Record<string, unknown> = {};
  for (const p of irNode.properties) {
    const col = p.column ?? p.name;
    if (col in d) props[p.name] = d[col];
  }

  // 4C: Lineage Tracking
  const _lineage: Record<string, unknown> = { sourceTable: irNode.datasetId };
  if (d._source_url) _lineage.sourceUrl = d._source_url;
  if (d._created_at) _lineage.ingestedAt = d._created_at;

  return {
    id,
    label: irNode.label,
    datasetId: irNode.datasetId,
    properties: props,
    display: buildDisplay(props, id),
    _lineage,
  };
}

