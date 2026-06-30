// lib/workers/pipelines/expectations/checks/primaryKey.ts
// ═══════════════════════════════════════════════════════════════════
// Primary-key expectation checker.
//
// Foundry semantics: the selected columns constitute a primary key iff
// they are (a) unique together and (b) all non-null on every row. We
// evaluate both in one pass over the produced `dataset_rows`:
//
//   __rows   typed PK projection (reuses `pkSelectList` so the dedup
//            grouping lines up byte-for-byte with how the write
//            strategies dedup by PK) + the raw `data` blob for the
//            null test.
//   counts   total rows, rows with a null in any key column, and the
//            number of duplicate key groups among the non-null rows.
//
// Null detection uses `data->>'col' IS NULL`, which is universally
// correct: `->>` returns SQL NULL for both an absent key and a JSON
// null, regardless of the column's base type. Uniqueness groups by the
// typed identifiers so 1 and 1.0 (etc.) compare the same way the rest
// of the pipeline compares keys.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { pkSelectList, pkIdentList } from '../../dataset-write-strategies/projection-sql';
import type { ExpectationContext, ExpectationOutcome } from '../types';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

interface CountRow {
  total_rows: number;
  null_rows: number;
  dup_groups: number;
  dup_excess: number;
}

export async function checkPrimaryKey(
  expectation: Extract<DataExpectation, { type: 'primary_key' }>,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> {
  const base = {
    id: expectation.id,
    type: 'primary_key' as const,
    errorBehavior: expectation.errorBehavior,
    columns: expectation.columns,
  };

  // No columns picked → the expectation is incomplete; nothing to
  // assert. The editor's validity gate normally prevents this, but a
  // legacy/partial spec shouldn't crash the build.
  if (expectation.columns.length === 0) {
    return { ...base, status: 'skipped', reason: 'No key columns selected' };
  }

  // Resolve picked names → produced schema columns. A referenced column
  // missing from the output is a config error we surface as a failure
  // (so the user fixes the pick) rather than silently passing.
  const byName = new Map(ctx.outputSchema.map((c) => [c.name, c] as const));
  const missing = expectation.columns.filter((n) => !byName.has(n));
  if (missing.length > 0) {
    return {
      ...base,
      status: 'fail',
      reason: `Primary key references column${missing.length > 1 ? 's' : ''} not in the output: ${missing.join(', ')}`,
    };
  }
  const pkCols: SchemaColumn[] = expectation.columns.map((n) => byName.get(n)!);

  const nullPredicate = expectation.columns
    .map((name) => `(data->>'${name.replace(/'/g, "''")}') IS NULL`)
    .join(' OR ');
  const pkExtract = pkSelectList(pkCols);
  const pkIdents = pkIdentList(pkCols);

  const sql =
    `WITH __rows AS (\n` +
    `  SELECT data, ${pkExtract}\n` +
    `  FROM dataset_rows\n` +
    `  WHERE dataset_id = $1\n` +
    `),\n` +
    `__dups AS (\n` +
    `  SELECT COUNT(*)::int AS c\n` +
    `  FROM __rows\n` +
    `  WHERE NOT (${nullPredicate})\n` +
    `  GROUP BY ${pkIdents}\n` +
    `  HAVING COUNT(*) > 1\n` +
    `)\n` +
    `SELECT\n` +
    `  (SELECT COUNT(*)::int FROM __rows) AS total_rows,\n` +
    `  (SELECT COUNT(*)::int FROM __rows WHERE ${nullPredicate}) AS null_rows,\n` +
    `  (SELECT COUNT(*)::int FROM __dups) AS dup_groups,\n` +
    `  (SELECT COALESCE(SUM(c - 1), 0)::int FROM __dups) AS dup_excess`;

  const __src = await resolveDatasetRowSource('pipeline.expectations', ctx.datasetId, { workspaceId: null });
  const rows = await __src.run({
    postgres: () => ctx.query<CountRow>(sql, [ctx.datasetId]),
  });
  const row = rows[0] ?? { total_rows: 0, null_rows: 0, dup_groups: 0, dup_excess: 0 };

  const metrics = {
    totalRows: row.total_rows,
    nullRows: row.null_rows,
    duplicateGroups: row.dup_groups,
    duplicateExcessRows: row.dup_excess,
  };

  if (row.null_rows === 0 && row.dup_groups === 0) {
    return { ...base, status: 'pass', metrics };
  }
  return {
    ...base,
    status: 'fail',
    reason: composeReason(expectation.columns, row),
    metrics,
  };
}

function composeReason(columns: string[], row: CountRow): string {
  const key = columns.join(', ');
  const parts: string[] = [];
  if (row.null_rows > 0) {
    parts.push(`${row.null_rows} row${row.null_rows === 1 ? '' : 's'} with a null key value`);
  }
  if (row.dup_groups > 0) {
    parts.push(
      `${row.dup_groups} duplicate key combination${row.dup_groups === 1 ? '' : 's'}` +
        ` (${row.dup_excess} extra row${row.dup_excess === 1 ? '' : 's'})`,
    );
  }
  return `Primary key (${key}) is not satisfied: ${parts.join(' and ')}.`;
}
