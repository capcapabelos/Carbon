// lib/workers/pipelines/expectations/checks/_shared.ts
// ═══════════════════════════════════════════════════════════════════
// Helpers shared by the per-column validators (value_is_not_null,
// floats_and_doubles_are_not_nan). Both assert a boolean predicate over
// each selected column and report which columns have offending rows.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { ExpectationContext } from '../types';
import { resolveSqlSource, hydratedFrom } from '@/lib/lakehouse/sql-source-hydration';

/**
 * Resolve the produced dataset's rows as a SQL SOURCE for an expectation query,
 * through the Data Space facade. Two shapes, both consumed via `ctx.query`:
 *   · PG (mode=off today) → the `dataset_rows` clause on the tx client →
 *     read-your-writes on the JUST-written output (expectations run inside the
 *     materialise tx, before COMMIT).
 *   · Native (Iceberg, when the output flips in 2d.1) → the snapshot rows are
 *     hydrated to an inline `jsonb_to_recordset` source (the same hydrate-to-
 *     inline-jsonb primitive as sql-editor / dashboards-QUERY, a pure function),
 *     so the aggregation SQL (COUNT FILTER / GROUP BY / compiled predicates) runs
 *     UNCHANGED. Closes the "gate inerte": a native output isn't validated against
 *     a drained dataset_rows (0 rows → checks pass in false).
 * The FROM clause consumes exactly `$1`; bind the returned `param` as the only
 * parameter. EVENTUAL freshness (the just-written snapshot IS the latest → never
 * falls back to a drained PG).
 */
export async function resolveExpectationSource(
  datasetId: string,
): Promise<{ from: string; param: string }> {
  const src = await resolveSqlSource(datasetId, 'pipeline.expectations', null);
  return src.kind === 'hydrated'
    ? { from: hydratedFrom(1), param: src.param }
    : { from: 'FROM dataset_rows WHERE dataset_id = $1', param: src.param };
}

/** Picked columns that don't exist in the produced output schema — a
 *  config error surfaced as a failure so the user re-points the pick. */
export function findMissingColumns(
  outputSchema: SchemaColumn[],
  columns: string[],
): string[] {
  const present = new Set(outputSchema.map((c) => c.name));
  return columns.filter((c) => !present.has(c));
}

/** A column and how many produced rows violated the predicate. */
export interface ColumnOffense {
  name: string;
  count: number;
}

/** Single-pass per-column count of rows matching a boolean predicate.
 *  `predicate(keyExpr)` receives `(data->>'<escaped>')` for one column
 *  and returns the SQL boolean to count (e.g. `${keyExpr} IS NULL`).
 *  Returns the dataset total + the columns with ≥1 offending row.
 *  Caller guarantees a non-empty `columns` (empty → skip upstream). */
export async function countByColumnPredicate(
  ctx: ExpectationContext,
  columns: string[],
  predicate: (keyExpr: string) => string,
): Promise<{ total: number; offenders: ColumnOffense[] }> {
  const selects = columns.map((name, i) => {
    const keyExpr = `(data->>'${name.replace(/'/g, "''")}')`;
    return `COUNT(*) FILTER (WHERE ${predicate(keyExpr)})::int AS hit_${i}`;
  });
  const { from, param } = await resolveExpectationSource(ctx.datasetId);
  const sql =
    `SELECT ${selects.join(', ')}, COUNT(*)::int AS total\n` +
    from;
  const rows = await ctx.query<Record<string, number>>(sql, [param]);
  const row = rows[0] ?? {};
  const offenders = columns
    .map((name, i) => ({ name, count: row[`hit_${i}`] ?? 0 }))
    .filter((o) => o.count > 0);
  return { total: row.total ?? 0, offenders };
}
