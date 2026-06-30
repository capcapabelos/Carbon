// lib/workers/pipelines/expectations/checks/_shared.ts
// ═══════════════════════════════════════════════════════════════════
// Helpers shared by the per-column validators (value_is_not_null,
// floats_and_doubles_are_not_nan). Both assert a boolean predicate over
// each selected column and report which columns have offending rows.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { ExpectationContext } from '../types';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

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
  const sql =
    `SELECT ${selects.join(', ')}, COUNT(*)::int AS total\n` +
    `FROM dataset_rows WHERE dataset_id = $1`;
  const __src = await resolveDatasetRowSource('pipeline.expectations', ctx.datasetId, { workspaceId: null });
  const rows = await __src.run({
    postgres: () => ctx.query<Record<string, number>>(sql, [ctx.datasetId]),
  });
  const row = rows[0] ?? {};
  const offenders = columns
    .map((name, i) => ({ name, count: row[`hit_${i}`] ?? 0 }))
    .filter((o) => o.count > 0);
  return { total: row.total ?? 0, offenders };
}
