// lib/workers/pipelines/dataset-write-strategies/append-new.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy.
//
// Semantics: take rows from the source, drop any whose PK already
// exists in the target, append the survivors. Existing target rows
// are preserved verbatim (no updates, no overwrites).
//
// SQL shape (single statement, atomic with the caller's SAVEPOINT):
//   __source__       → unpack upstream JSONB → typed cols
//   __final__        → rename/recast to output cols
//   __existing_pks__ → extract PK cols (typed) from current target
//   __filtered__     → __final__ \ __existing_pks__ via NOT EXISTS
//   __source_count__ → COUNT(*) FROM __final__ (for skipped telemetry)
//   __inserted__     → INSERT-SELECT __filtered__ with row_index
//                      = MAX(target row_index) + row_number()
//   final SELECT     → returns (source_count, inserted_count) so the
//                      strategy can report rowsWritten + rowsSkipped
//
// PK matching uses `IS NOT DISTINCT FROM` (NULL-safe). PKs are
// validated by the materialiser before this strategy runs, so we
// trust `ctx.primaryKeys` to be present + all in `ctx.outputSchema`.
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteResult, WriteStrategy } from './types';
import {
  sourceProjection,
  buildOutputProjection,
  pkSelectList,
  pkMatchClause,
} from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

interface StatRow {
  source_count: number;
  inserted_count: number;
}

export async function apply(ctx: WriteContext): Promise<WriteResult> {
  const {
    client,
    targetDatasetId,
    sourceDatasetId,
    sourceTable,
    primaryKeys,
    transactionId,
    upstreamSchema,
    outputSchema,
    output,
    sourceDelta,
  } = ctx;
  // Incremental: narrow the source scan to the (low, high] delta ($4/$5).
  const sourceDeltaSql = sourceDelta ? `\n    AND ${deltaPredicate('$1', '$4', '$5')}` : '';

  // The materialiser has validated that every name in `primaryKeys`
  // exists in `outputSchema`; here we just look them up. Order
  // follows the user's pick (matters for deterministic SQL).
  const pkByName = new Map(outputSchema.map((c) => [c.name, c] as const));
  const pkCols = primaryKeys.map((n) => pkByName.get(n)!);

  const sourceProjections = upstreamSchema
    .map((c) => sourceProjection(c))
    .join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  const pkExtract = pkSelectList(pkCols);
  const pkMatch = pkMatchClause(pkCols, '__existing_pks__', '__final__');

  const fullSql =
    `WITH __source__ AS (\n` +
    `  SELECT\n    ${sourceProjections}\n` +
    `  FROM ${sourceTable}\n` +
    `  WHERE dataset_id = $1${sourceDeltaSql}\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `),\n` +
    `__existing_pks__ AS (\n` +
    `  SELECT ${pkExtract}\n` +
    `  FROM dataset_rows\n` +
    `  WHERE dataset_id = $2\n` +
    `),\n` +
    `__filtered__ AS (\n` +
    `  SELECT __final__.* FROM __final__\n` +
    `  WHERE NOT EXISTS (\n` +
    `    SELECT 1 FROM __existing_pks__\n` +
    `    WHERE ${pkMatch}\n` +
    `  )\n` +
    `),\n` +
    `__source_count__ AS (\n` +
    `  SELECT COUNT(*)::int AS cnt FROM __final__\n` +
    `),\n` +
    `__inserted__ AS (\n` +
    `  INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
    `  SELECT $2::uuid, $3::uuid,\n` +
    `         (COALESCE(\n` +
    `           (SELECT MAX(row_index) FROM dataset_rows WHERE dataset_id = $2),\n` +
    `           -1\n` +
    `         ) + row_number() OVER ())::int,\n` +
    `         to_jsonb(__filtered__.*)\n` +
    `  FROM __filtered__\n` +
    `  RETURNING 1\n` +
    `)\n` +
    `SELECT\n` +
    `  (SELECT cnt FROM __source_count__) AS source_count,\n` +
    `  (SELECT COUNT(*)::int FROM __inserted__) AS inserted_count`;

  const res = await client.query<StatRow>(fullSql, [
    sourceDatasetId,
    targetDatasetId,
    transactionId,
    ...(sourceDelta ? [sourceDelta.low, sourceDelta.high] : []),
  ]);
  const stat = res.rows[0] ?? { source_count: 0, inserted_count: 0 };

  return {
    rowsWritten: stat.inserted_count,
    rowsSkipped: Math.max(0, stat.source_count - stat.inserted_count),
    rowsPreserved: 0,
  };
}

/**
 * 2d.3 B3 native compute: the plain `__source__ → __final__` projection (one
 * `data jsonb` per row, NO dedup, NO target read) — identical in shape to
 * append_always's. The anti-join against the target's EXISTING PKs is NOT done
 * here: the materialiser reads the target PKs through the facade and drops the
 * colliding rows via a `rowFilter` before the append (see `nativeAppendNew`).
 * On a FIRST deploy (empty target) there is nothing to anti-join, so this is a
 * clean replace of the new rows.
 */
export function computeReplaceSql(ctx: WriteContext): { sql: string; params: unknown[] } {
  const { sourceDatasetId, sourceTable, upstreamSchema, output } = ctx;
  const sourceProjections = upstreamSchema.map((c) => sourceProjection(c)).join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` (incremental) — mirror
  // de `apply`; bounds $2/$3. El anti-join contra los PKs del target (buildAppendNewFilter)
  // se aplica DESPUÉS sobre las filas de la ventana → solo se appendean las de PK nuevo.
  const sourceDeltaSql = ctx.sourceDelta ? `\n    AND ${deltaPredicate('$1', '$2', '$3')}` : '';
  const sql =
    `WITH __source__ AS (\n` +
    `  SELECT\n    ${sourceProjections}\n` +
    `  FROM ${sourceTable}\n` +
    `  WHERE dataset_id = $1${sourceDeltaSql}\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `)\n` +
    `SELECT to_jsonb(__final__.*) AS data FROM __final__`;
  return {
    sql,
    params: ctx.sourceDelta ? [sourceDatasetId, ctx.sourceDelta.low, ctx.sourceDelta.high] : [sourceDatasetId],
  };
}

// 2d.3 B3: a native re-deploy anti-joins the compute against the target's existing
// PKs (read via the facade) and appends only the new ones — the materialiser owns
// the target-PK read + rowFilter (buildAppendNewFilter). Requires a primary key.
export const appendNewStrategy: WriteStrategy = { apply, computeReplaceSql, nativeAppendNew: true };
