// lib/workers/pipelines/dataset-write-strategies/append-new.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy.
//
// Semantics: take rows from the source, drop any whose PK already
// exists in the target, append the survivors. Existing target rows
// are preserved verbatim (no updates, no overwrites).
//
// D·5 · aquí vivía `apply()`: una sentencia CTE contra el plano de datos
// de Postgres que hacía el anti-join DENTRO del SQL —`__existing_pks__`
// leído del target, `NOT EXISTS` con `IS NOT DISTINCT FROM` (NULL-safe),
// e INSERT continuando el `row_index` del target—. Era inalcanzable desde
// D·2 y se ha ido con el plano. **El anti-join no se ha perdido: ha
// cambiado de lugar.** Hoy lo hace el materialiser en Node
// (`buildAppendNewFilter`), leyendo los PK del target POR LA PUERTA y
// filtrando el lote antes del append nativo — ver `nativeAppendNew`.
// Este fichero sólo aporta el CÓMPUTO. Ver §D·5 de
// docs/architecture/legacy-plane-removal.md.
//
// PKs are validated by the materialiser before this strategy runs, so we
// trust `ctx.primaryKeys` to be present + all in `ctx.outputSchema`.
// ═══════════════════════════════════════════════════════════════════

import type { WriteContext, WriteStrategy } from './types';
import { sourceProjection, buildOutputProjection } from './projection-sql';
import { deltaPredicate } from '@/lib/pipelines/incremental';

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
  // 2d.3 B4: narra el compute a la ventana delta `(low,high]` (incremental); bounds
  // $2/$3. El anti-join contra los PKs del target (buildAppendNewFilter) se aplica
  // DESPUÉS sobre las filas de la ventana → sólo se appendean las de PK nuevo.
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
export const appendNewStrategy: WriteStrategy = { computeReplaceSql, nativeAppendNew: true };
