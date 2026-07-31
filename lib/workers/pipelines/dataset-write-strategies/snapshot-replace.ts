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
// D·5 · aquí vivía `apply()`: una sola sentencia CTE contra el plano de
// datos de Postgres —leer el target, anti-join por PK, borrarlo y
// reinsertar la unión con un `row_index` fresco— que se apoyaba en tres
// garantías de PG (todas las CTE ven el mismo snapshot; una CTE que
// modifica se ejecuta aunque nadie la referencie; el WITH…INSERT es
// atómico). Ese brazo era inalcanzable desde D·2 y se ha ido con el
// plano. **La preservación no se ha perdido: se ha mudado de lado.**
// Hoy la hace el motor sobre la tabla Iceberg —`nativeReplayMode:
// 'upsert'`, que ml-runner ejecuta server-side— y lo único que este
// fichero aporta al write es el CÓMPUTO (`computeReplaceSql`): la
// proyección deduplicada por PK, sin envoltura de INSERT ni lectura del
// target. Ver docs/architecture/legacy-plane-removal.md §D·5.
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteStrategy } from './types';
import {
  sourceProjection,
  buildOutputProjection,
  pkIdentList,
} from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

/**
 * Replace-first compute: emits the DEDUP'd `__new_deduped__` rows as one
 * `data jsonb` per row — the last-wins-by-PK dedup, WITHOUT any target read or
 * INSERT envelope. On an EMPTY target (first deploy) there is nothing to
 * preserve, so the merge collapses to "the deduped new rows" = a pure replace;
 * on a re-deploy the preservation is the engine's (`nativeReplayMode: 'upsert'`).
 * (`default` aliases this.)
 */
export function computeReplaceSql(ctx: WriteContext): { sql: string; params: unknown[] } {
  const { sourceDatasetId, sourceTable, primaryKeys, upstreamSchema, outputSchema, output } = ctx;
  const pkByName = new Map(outputSchema.map((c) => [c.name, c] as const));
  const pkCols = primaryKeys.map((n) => pkByName.get(n)!);
  const sourceProjections = upstreamSchema.map((c) => sourceProjection(c)).join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);
  const pkIdents = pkIdentList(pkCols);
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` cuando el build es
  // incremental; los bounds son $2/$3 porque el compute sólo lleva [source] de
  // prefijo. El write mode del re-deploy (upsert) mergea las filas de la ventana
  // por PK — el delta es aditivo (garantía windowAllowsDelta).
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
export const snapshotReplaceStrategy: WriteStrategy = { computeReplaceSql, nativeReplayMode: 'upsert' };
