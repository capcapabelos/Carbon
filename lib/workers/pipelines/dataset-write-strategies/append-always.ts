// lib/workers/pipelines/dataset-write-strategies/append-always.ts
// ═══════════════════════════════════════════════════════════════════
// Always-append-rows strategy.
//
// Semantics: every row from the source is appended to the target,
// no deduplication, no primary-key check. Existing target rows are
// preserved verbatim — this is the canonical "event log / audit
// trail" mode where the dataset only grows.
//
// SQL shape:
//   - Standard __source__ → __final__ projection CTEs (same as
//     snapshot_replace, reusing projection-sql helpers).
//   - INSERT with row_index = MAX(existing) + row_number() so the
//     new rows continue the existing sequence. `COALESCE(MAX, -1)`
//     handles the empty-target case (first deploy / clean state)
//     so the very first batch starts at row_index 0.
//
// This strategy ignores `ctx.primaryKeys` by design — the materialiser
// is expected to pass an empty array, but the strategy doesn't assert
// it (forward-compat: a future "append with optional dedup" variant
// could opt-in to PK use without breaking the contract).
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteResult, WriteStrategy } from './types';
import { sourceProjection, buildOutputProjection } from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

export async function apply(ctx: WriteContext): Promise<WriteResult> {
  const {
    client,
    targetDatasetId,
    sourceDatasetId,
    sourceTable,
    transactionId,
    upstreamSchema,
    output,
    sourceDelta,
  } = ctx;

  const sourceProjections = upstreamSchema
    .map((c) => sourceProjection(c))
    .join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);

  // Incremental: narrow the source scan to the (low, high] delta. $4/$5
  // bind the window bounds (appended to params below). Absent → full scan.
  const sourceDeltaSql = sourceDelta ? `\n    AND ${deltaPredicate('$1', '$4', '$5')}` : '';

  // `COALESCE(MAX(row_index), -1) + row_number()` gives:
  //   • empty target → -1 + 1, -1 + 2, … → 0, 1, … (clean start)
  //   • existing max=9 → 9 + 1, 9 + 2, … → 10, 11, … (continued)
  // row_number() is sequential but unordered; row_index uniqueness
  // is the only guarantee, not stable cross-deploy ordering.
  const fullSql =
    `WITH __source__ AS (\n` +
    `  SELECT\n    ${sourceProjections}\n` +
    `  FROM ${sourceTable}\n` +
    `  WHERE dataset_id = $1${sourceDeltaSql}\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `)\n` +
    `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
    `SELECT $2::uuid, $3::uuid,\n` +
    `       (COALESCE(\n` +
    `         (SELECT MAX(row_index) FROM dataset_rows WHERE dataset_id = $2),\n` +
    `         -1\n` +
    `       ) + row_number() OVER ())::int,\n` +
    `       to_jsonb(__final__.*)\n` +
    `FROM __final__`;

  const insertRes = await client.query(fullSql, [
    sourceDatasetId,
    targetDatasetId,
    transactionId,
    ...(sourceDelta ? [sourceDelta.low, sourceDelta.high] : []),
  ]);
  const rowsWritten = insertRes.rowCount ?? 0;

  return { rowsWritten, rowsSkipped: 0, rowsPreserved: 0 };
}

/**
 * 2d.2 replace-first compute: the same `__source__ → __final__` projection as
 * `apply`, but emitting one `data jsonb` per row (no INSERT, no row_index, no
 * target read, no delta — a native output is full-rebuild). append_always adds
 * no dedup, so this is the plain projection. Only invoked on an EMPTY target
 * (first deploy), where an append degenerates to a replace.
 */
export function computeReplaceSql(ctx: WriteContext): { sql: string; params: unknown[] } {
  const { sourceDatasetId, sourceTable, upstreamSchema, output } = ctx;
  const sourceProjections = upstreamSchema.map((c) => sourceProjection(c)).join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` (incremental) — mirror
  // de `apply`; bounds $2/$3 (el compute lleva solo [source] de prefijo). El re-deploy
  // las appendea (nativeReplayMode='append').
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

// 2d.3: a native re-deploy accumulates onto the existing snapshot — the `append`
// primitive (no dedup, no PK, ml-runner continues row_index from the table total).
export const appendAlwaysStrategy: WriteStrategy = { apply, computeReplaceSql, nativeReplayMode: 'append' };
