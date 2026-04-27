// lib/graphs/graph-query-ir.ts
// ═══════════════════════════════════════════════════════════════════
// GraphQueryIR — the single Intermediate Representation that every
// query in the system passes through before execution.
//
// THREE compilers produce IR:
//   chips → IR    (ExplorerSearch UI)
//   Cypher → IR   (manual Cypher input / legacy)
//   NL → IR       (Claude natural language)
//
// TWO lowerings consume IR:
//   IR → SQL      (PG pushdown for simple patterns)
//   IR → Cypher   (Kuzu for complex / variable-length patterns)
//
// Pipeline: compile → validate → plan → lower → execute
// ═══════════════════════════════════════════════════════════════════

import { z } from 'zod';

// ── Filter Operators ────────────────────────────────────────────

/**
 * All supported filter operators.
 *
 * - `eq`       : exact match (=)
 * - `neq`      : not equal (!=)
 * - `gt`       : greater than (>)
 * - `lt`       : less than (<)
 * - `gte`      : greater than or equal (>=)
 * - `lte`      : less than or equal (<=)
 * - `between`  : range match (value is [min, max])
 * - `in`       : set membership (value is string[])
 * - `null`     : IS NULL (value is ignored)
 * - `not_null` : IS NOT NULL (value is ignored)
 * - `contains` : substring match (ILIKE / CONTAINS)
 * - `regex`    : regex match (~)
 */
export const FilterOperatorSchema = z.enum([
  'eq', 'neq', 'gt', 'lt', 'gte', 'lte',
  'between', 'in',
  'null', 'not_null',
  'contains', 'regex',
]);
export type FilterOperator = z.infer<typeof FilterOperatorSchema>;

// ── Filter ──────────────────────────────────────────────────────

export const IRFilterSchema = z.object({
  /** The property name (as defined in the schema). */
  property: z.string().min(1),
  /** The underlying column name in dataset_rows data JSONB. */
  column: z.string().min(1),
  /** The operator to apply. */
  operator: FilterOperatorSchema,
  /** The value(s) to compare against. Null-check operators ignore this. */
  value: z.union([z.string(), z.array(z.string())]).optional(),
  /** The data type of the property (used for lowering decisions). */
  dataType: z.string().optional(),
});
export type IRFilter = z.infer<typeof IRFilterSchema>;

// ── Node ────────────────────────────────────────────────────────

export const IRNodeSchema = z.object({
  /** Unique alias within this IR (n0, n1, ...). */
  alias: z.string().min(1),
  /** Node label (e.g. "Person", "Company"). */
  label: z.string().min(1),
  /** Dataset UUID that backs this node label. */
  datasetId: z.string().uuid(),
  /** Primary key column(s) for this node label. */
  idColumns: z.array(z.string()),
  /** Full property definitions from the schema. */
  properties: z.array(z.object({
    name: z.string(),
    column: z.string(),
    dataType: z.string(),
    isId: z.boolean(),
  })),
  /** Zero or more filters on this node's properties. */
  filters: z.array(IRFilterSchema).default([]),
});
export type IRNode = z.infer<typeof IRNodeSchema>;

// ── Edge ────────────────────────────────────────────────────────

export const IREdgeSchema = z.object({
  /** Unique alias within this IR (r0, r1, ...). */
  alias: z.string().min(1),
  /** Edge label (e.g. "WORKS_AT"). Null = any relationship. */
  label: z.string().nullable(),
  /** The source node alias. */
  source: z.string().min(1),
  /** The target node alias. */
  target: z.string().min(1),
  /** Direction of traversal relative to schema definition. */
  direction: z.enum(['forward', 'reverse', 'any']).default('forward'),
  // ── Resolution metadata (for PG lowering) ────
  /** Edge's own dataset UUID (join-table edges). Null = FK edge. */
  datasetId: z.string().uuid().nullable().default(null),
  /** Column on the source side used for FK/join resolution. */
  fromColumn: z.string().nullable().default(null),
  /** Column on the target side used for FK/join resolution. */
  toColumn: z.string().nullable().default(null),
});
export type IREdge = z.infer<typeof IREdgeSchema>;

// ── Variable-Length Path ────────────────────────────────────────

export const IRPathSchema = z.object({
  /** Source node alias. */
  source: z.string().min(1),
  /** Target node alias. */
  target: z.string().min(1),
  /** Minimum hop depth. */
  minDepth: z.number().int().min(1).max(10),
  /** Maximum hop depth. */
  maxDepth: z.number().int().min(1).max(10),
}).nullable();
export type IRPath = z.infer<typeof IRPathSchema>;

// ── Aggregation ─────────────────────────────────────────────────

export const IRAggregationSchema = z.object({
  /** Aggregation function. */
  fn: z.enum(['count', 'sum', 'avg', 'min', 'max', 'collect']),
  /** Output alias for the aggregated value. */
  alias: z.string().min(1),
  /** Node alias to aggregate over. */
  over: z.string().min(1),
  /** Property name to aggregate (not needed for count). */
  property: z.string().optional(),
});
export type IRAggregation = z.infer<typeof IRAggregationSchema>;

// ── Projection ──────────────────────────────────────────────────

export const IRProjectionSchema = z.object({
  /** Which aliases to return (n0, r0, n1, ...). */
  returns: z.array(z.string()).min(1),
  /** Aggregations to compute. Empty = no aggregation (graph mode). */
  aggregations: z.array(IRAggregationSchema).default([]),
  /** Group-by aliases (only when aggregations are present). */
  groupBy: z.array(z.string()).default([]),
});
export type IRProjection = z.infer<typeof IRProjectionSchema>;

// ── Full IR ─────────────────────────────────────────────────────

export const GraphQueryIRSchema = z.object({
  /** Schema version for forward compat. Always 1 for now. */
  version: z.literal(1),
  /** Node definitions in the query. */
  nodes: z.array(IRNodeSchema).min(1),
  /** Edge definitions connecting nodes. */
  edges: z.array(IREdgeSchema).default([]),
  /** Variable-length path (mutually exclusive with edges). */
  path: IRPathSchema.default(null),
  /** What to return and how to aggregate. */
  projection: IRProjectionSchema,
  /** Maximum number of results. */
  limit: z.number().int().min(1).max(500).default(30),
});
export type GraphQueryIR = z.infer<typeof GraphQueryIRSchema>;

// ── Execution Route ─────────────────────────────────────────────

/**
 * The planner assigns one of these routes after analyzing the IR.
 *
 * - `pg-single`    : single node scan, optional filter → PG index scan
 * - `pg-chain`     : multi-hop FK/join resolved → PG sequential hops
 * - `kuzu-guided`  : requires Cypher engine (var-length, unresolvable)
 */
export type IRRoute = 'pg-single' | 'pg-chain' | 'kuzu-guided';

/**
 * The execution plan produced by the planner.
 */
export interface IRExecutionPlan {
  /** Which engine to use. */
  route: IRRoute;
  /** The validated IR. */
  ir: GraphQueryIR;
  /** For pg-chain: resolved edge definitions in hop order. */
  resolvedEdges: IREdge[];
}
