// lib/workers/pipelines/dataset-write-strategies/snapshot-replace.ts
// ═══════════════════════════════════════════════════════════════════
// Snapshot-replace strategy.
//
// Semantics: merge the previous target with the new source by primary
// key. Within the new source, last-wins for intra-batch duplicates
// (the row with the highest source row_index wins). Previous target
// rows whose PK isn't in the dedup'd new set are PRESERVED. The
// final output is "one row per PK", combining survivors from both
// sides with new values overriding old on PK collision.
//
// SQL shape (single CTE-chain so PG sees one consistent snapshot
// for the read + delete + insert; the caller's SAVEPOINT makes the
// whole thing atomic):
//
//   __source__              upstream JSONB → typed columns,
//                           carrying __src_row_index__ for last-wins
//                           tie-break inside __new_deduped__
//   __final__               rename + recast under output names
//   __new_deduped__         DISTINCT ON (pks) ORDER BY pks, src_idx
//                           DESC → last-wins per PK
//   __new_pks__             just the PK cols of __new_deduped__,
//                           the join key for the anti-join below
//   __preserved_candidates__  current target rows + their typed PKs
//   __preserved__           target rows whose PK isn't in __new_pks__
//                           (anti-join via NOT EXISTS + NULL-safe
//                           IS NOT DISTINCT FROM)
//   __new_rows__            strip __src_row_index__ from the new
//                           rows' JSON serialisation
//   __combined__            UNION ALL of __new_rows__ + __preserved__
//                           with a fresh sequential row_number()
//   __stats__               telemetry (source / new / preserved
//                           counts) — surfaced via WriteResult
//   __wipe__                DELETE target rows. Data-modifying CTE
//                           executes even though not referenced
//                           downstream; the final SELECT keeps the
//                           statement coherent.
//   __inserted__            INSERT-SELECT __combined__ with
//                           sequential row_index = (new_idx - 1)
//
// PG guarantees:
//   1. All CTEs share the same snapshot, so __preserved_candidates__
//      sees the PRE-DELETE state of the target even though __wipe__
//      also runs in the statement.
//   2. Data-modifying CTEs always execute, even if unreferenced.
//   3. The whole WITH...INSERT is atomic: throw mid-statement and
//      everything rolls back via the caller's SAVEPOINT.
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteResult, WriteStrategy } from './types';
import {
  sourceProjection,
  buildOutputProjection,
  pkSelectList,
  pkMatchClause,
  pkIdentList,
} from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

interface StatRow {
  source_count: number;
  new_count: number;
  preserved_count: number;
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
  // Incremental: narrow the source scan to the (low, high] delta ($4/$5)
  // — the previous-output read ($2) is always full (the merge needs it).
  const sourceDeltaSql = sourceDelta ? `\n    AND ${deltaPredicate('$1', '$4', '$5')}` : '';

  // PK lookup: materialiser already validated that every name in
  // `primaryKeys` exists in `outputSchema`, so `.get(...)!` is safe.
  // Order follows the user's pick (deterministic SQL).
  const pkByName = new Map(outputSchema.map((c) => [c.name, c] as const));
  const pkCols = primaryKeys.map((n) => pkByName.get(n)!);

  const sourceProjections = upstreamSchema
    .map((c) => sourceProjection(c))
    .join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  const pkIdents     = pkIdentList(pkCols);
  const pkExtract    = pkSelectList(pkCols);
  const pkAntiMatch  = pkMatchClause(pkCols, '__new_pks__', '__preserved_candidates__');

  const fullSql =
    `WITH __source__ AS (\n` +
    `  SELECT\n` +
    `    row_index AS "__src_row_index__",\n` +
    `    ${sourceProjections}\n` +
    `  FROM ${sourceTable}\n` +
    `  WHERE dataset_id = $1${sourceDeltaSql}\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n` +
    `    "__src_row_index__",\n` +
    `    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `),\n` +
    `__new_deduped__ AS (\n` +
    `  SELECT DISTINCT ON (${pkIdents}) *\n` +
    `  FROM __final__\n` +
    `  ORDER BY ${pkIdents}, "__src_row_index__" DESC\n` +
    `),\n` +
    `__new_pks__ AS (\n` +
    `  SELECT ${pkIdents}\n` +
    `  FROM __new_deduped__\n` +
    `),\n` +
    `__preserved_candidates__ AS (\n` +
    `  SELECT data AS row_data, ${pkExtract}\n` +
    `  FROM dataset_rows\n` +
    `  WHERE dataset_id = $2\n` +
    `),\n` +
    `__preserved__ AS (\n` +
    `  SELECT row_data\n` +
    `  FROM __preserved_candidates__\n` +
    `  WHERE NOT EXISTS (\n` +
    `    SELECT 1 FROM __new_pks__\n` +
    `    WHERE ${pkAntiMatch}\n` +
    `  )\n` +
    `),\n` +
    `__new_rows__ AS (\n` +
    `  SELECT (to_jsonb(__new_deduped__.*) - '__src_row_index__') AS row_data\n` +
    `  FROM __new_deduped__\n` +
    `),\n` +
    `__combined__ AS (\n` +
    `  SELECT row_data, row_number() OVER () AS new_idx\n` +
    `  FROM (\n` +
    `    SELECT row_data FROM __new_rows__\n` +
    `    UNION ALL\n` +
    `    SELECT row_data FROM __preserved__\n` +
    `  ) u\n` +
    `),\n` +
    `__stats__ AS (\n` +
    `  SELECT\n` +
    `    (SELECT COUNT(*)::int FROM __final__)        AS source_count,\n` +
    `    (SELECT COUNT(*)::int FROM __new_deduped__)  AS new_count,\n` +
    `    (SELECT COUNT(*)::int FROM __preserved__)    AS preserved_count\n` +
    `),\n` +
    `__wipe__ AS (\n` +
    `  DELETE FROM dataset_rows WHERE dataset_id = $2 RETURNING 1\n` +
    `),\n` +
    `__inserted__ AS (\n` +
    `  INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
    `  SELECT $2::uuid, $3::uuid, (new_idx - 1)::int, row_data\n` +
    `  FROM __combined__\n` +
    `  RETURNING 1\n` +
    `)\n` +
    `SELECT\n` +
    `  (SELECT source_count    FROM __stats__) AS source_count,\n` +
    `  (SELECT new_count       FROM __stats__) AS new_count,\n` +
    `  (SELECT preserved_count FROM __stats__) AS preserved_count,\n` +
    `  (SELECT COUNT(*)::int FROM __inserted__) AS inserted_count`;

  const res = await client.query<StatRow>(fullSql, [
    sourceDatasetId,
    targetDatasetId,
    transactionId,
    ...(sourceDelta ? [sourceDelta.low, sourceDelta.high] : []),
  ]);
  const stat = res.rows[0] ?? {
    source_count: 0, new_count: 0, preserved_count: 0, inserted_count: 0,
  };

  return {
    rowsWritten: stat.inserted_count,
    // Intra-source dedup count — rows the user had in source whose
    // PK collided with a later row in the same batch.
    rowsSkipped: Math.max(0, stat.source_count - stat.new_count),
    rowsPreserved: stat.preserved_count,
  };
}

/**
 * 2d.2 replace-first compute: emits the DEDUP'd `__new_deduped__` rows as one
 * `data jsonb` per row — the SAME last-wins-by-PK dedup `apply` runs, but WITHOUT
 * the target read / `__preserved__` anti-join / `__wipe__` / INSERT envelope.
 * Only invoked on an EMPTY target (first deploy) where there is nothing to
 * preserve, so the merge collapses to "the deduped new rows" = a pure replace.
 * (`default` aliases this.) Delta is never native (full-rebuild-first).
 */
export function computeReplaceSql(ctx: WriteContext): { sql: string; params: unknown[] } {
  const { sourceDatasetId, sourceTable, primaryKeys, upstreamSchema, outputSchema, output } = ctx;
  const pkByName = new Map(outputSchema.map((c) => [c.name, c] as const));
  const pkCols = primaryKeys.map((n) => pkByName.get(n)!);
  const sourceProjections = upstreamSchema.map((c) => sourceProjection(c)).join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  const pkIdents = pkIdentList(pkCols);
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` cuando el build es
  // incremental (mirror de `apply`; aquí los bounds son $2/$3 porque el compute solo
  // lleva [source] de prefijo). El write mode del re-deploy (upsert) mergea las filas
  // de la ventana por PK — el delta es aditivo (garantía windowAllowsDelta).
  const sourceDeltaSql = ctx.sourceDelta ? `\n    AND ${deltaPredicate('$1', '$2', '$3')}` : '';
  const sql =
    `WITH __source__ AS (\n` +
    `  SELECT\n    row_index AS "__src_row_index__",\n    ${sourceProjections}\n` +
    `  FROM ${sourceTable}\n` +
    `  WHERE dataset_id = $1${sourceDeltaSql}\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n    "__src_row_index__",\n    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `),\n` +
    `__new_deduped__ AS (\n` +
    `  SELECT DISTINCT ON (${pkIdents}) *\n` +
    `  FROM __final__\n` +
    `  ORDER BY ${pkIdents}, "__src_row_index__" DESC\n` +
    `)\n` +
    `SELECT (to_jsonb(__new_deduped__.*) - '__src_row_index__') AS data FROM __new_deduped__`;
  return {
    sql,
    params: ctx.sourceDelta ? [sourceDatasetId, ctx.sourceDelta.low, ctx.sourceDelta.high] : [sourceDatasetId],
  };
}

// 2d.3: a native re-deploy merges by PK (update matched + insert new + keep the
// rest) — exactly the merge-on-read `upsert` primitive. The compute already
// DISTINCT ON (pk) dedups the new batch, so ml-runner receives unique PKs.
export const snapshotReplaceStrategy: WriteStrategy = { apply, computeReplaceSql, nativeReplayMode: 'upsert' };
