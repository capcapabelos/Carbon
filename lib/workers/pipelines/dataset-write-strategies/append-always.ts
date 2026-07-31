// lib/workers/pipelines/dataset-write-strategies/append-always.ts
// ═══════════════════════════════════════════════════════════════════
// Always-append-rows strategy.
//
// Semantics: every row from the source is appended to the target,
// no deduplication, no primary-key check. Existing target rows are
// preserved verbatim — this is the canonical "event log / audit
// trail" mode where the dataset only grows.
//
// D·5 · aquí vivía `apply()`: el INSERT contra el plano de datos de
// Postgres, con `COALESCE(MAX(row_index), -1) + row_number()` para
// continuar la secuencia del target. Era inalcanzable desde D·2 y se ha
// ido con el plano — y con él la última continuación de un contador
// monótono nuestro, que es justo la pieza que §0 señala como el disfraz.
// **La acumulación no se ha perdido:** hoy la hace el motor sobre la
// tabla Iceberg (`nativeReplayMode: 'append'`), que no necesita saber
// dónde acabó el lote anterior. Ver §D·5 de
// docs/architecture/legacy-plane-removal.md.
//
// This strategy ignores `ctx.primaryKeys` by design — the materialiser
// is expected to pass an empty array, but the strategy doesn't assert
// it (forward-compat: a future "append with optional dedup" variant
// could opt-in to PK use without breaking the contract).
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteStrategy } from './types';
import { sourceProjection, buildOutputProjection } from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

/**
 * Replace-first compute: the `__source__ → __final__` projection emitting one
 * `data jsonb` per row (no INSERT, no row_index, no target read). append_always
 * adds no dedup, so this is the plain projection. On an EMPTY target (first
 * deploy) an append degenerates to a replace.
 */
export function computeReplaceSql(ctx: WriteContext): { sql: string; params: unknown[] } {
  const { sourceDatasetId, sourceTable, upstreamSchema, output } = ctx;
  const sourceProjections = upstreamSchema.map((c) => sourceProjection(c)).join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` (incremental); bounds
  // $2/$3 (el compute lleva sólo [source] de prefijo). El re-deploy las appendea
  // (nativeReplayMode='append').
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
export const appendAlwaysStrategy: WriteStrategy = { computeReplaceSql, nativeReplayMode: 'append' };
