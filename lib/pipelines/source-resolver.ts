// lib/pipelines/source-resolver.ts
// ═══════════════════════════════════════════════════════════════════
// El LINCHPIN. Resuelve la FUENTE de un pipeline (el input del `WITH … INSERT`)
// HIDRATÁNDOLA desde el data space a una TEMP table con la forma que el SQL compilado
// espera, en la MISMA transacción/sesión del build (la temp `ON COMMIT DROP` es visible
// al `WITH … INSERT` y se limpia sola).
//
// D·1 · Aquí había DOS ramas: la nativa (hydrate) y una rama Postgres que devolvía
// `{ sourceTable: 'dataset_rows' }`. Esa segunda rama era el defecto, y por eso el
// pipeline seguía leyendo el plano legacy aunque el linchpin estuviera "cerrado".
// Demolido el plano, no hay entre qué elegir: **queda una sola rama**. Con ella se van
// el fallback fail-safe (un hipo de la facade ya no puede desviar silenciosamente la
// lectura a otro substrato) y el flag `pipeline.source`, que no tenía ni fila.
//
// ⛔ CERRADO: el camino DELTA. La ventana incremental es un concepto del ledger de
// Postgres (`transaction_id` + `committed_at`) y no tiene equivalente en un snapshot
// Iceberg. Se cierra fail-loud y queda en el hand-off (§7 de legacy-plane-removal.md).
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { loadItemForConsumption } from '@/lib/compute/junction';
import { workerLogger } from '@/lib/logger';

const LOG = '[pipeline.source]';

/** Cap de filas para hydrate-to-temp — un source nativo por encima de esto no se
 *  materializa por build (riesgo OOM al drenar a PG). Configurable; default 1M.
 *  (El guard de output de joins ya vive en runtime.ts JOIN_MAX_OUTPUT_ROWS = 10M.) */
const MAX_HYDRATE_ROWS = (() => {
  const raw = parseInt(process.env.PIPELINE_SOURCE_MAX_HYDRATE_ROWS || '1000000', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 1_000_000;
})();
const HYDRATE_BATCH = 5_000;

export interface ResolvedSource {
  /** Nombre de la temp table hidratada que el CTE debe leer. */
  sourceTable: string;
}

/**
 * Resuelve la fuente de un pipeline hidratándola desde el data space. `client` es la
 * conexión pg del build (misma transacción → la temp `ON COMMIT DROP` es visible y se
 * autolimpia).
 *
 * Lanza si la resolución falla y si se pide una ventana delta — ninguno de los dos
 * casos tiene ya un camino alternativo, y devolver uno en silencio es justo lo que
 * hacía que el plano legacy siguiera vivo.
 */
export async function resolvePipelineSource(
  client: PoolClient,
  datasetId: string,
  workspaceId: string | null,
  opts?: { hasDelta?: boolean },
): Promise<ResolvedSource> {
  // ⛔ D·1 · El build incremental leía la ventana del ledger de Postgres
  // (`transaction_id` + `committed_at`) directamente sobre `dataset_rows`. Sin ese
  // plano no hay ventana que leer, y un snapshot Iceberg no la puede reconstruir.
  // Se cierra en voz alta en vez de degradar a un snapshot completo, que daría un
  // resultado distinto sin avisar.
  if (opts?.hasDelta) {
    throw new Error(
      `${LOG} el build DELTA (incremental) no tiene camino: la ventana incremental es ` +
        `un concepto del ledger de Postgres y el plano de datos PG está retirado. ` +
        `Reconstruye el pipeline en modo snapshot. Ver docs/architecture/legacy-plane-removal.md §7.`,
    );
  }

  const handle = await loadItemForConsumption(
    { datasetId },
    'stream',
    { readerId: 'pipeline.source', workspaceId },
    { workspaceId },
  );

  // ── Hydrate-to-temp — la ÚNICA rama ──
  if (handle.rowCount != null && handle.rowCount > MAX_HYDRATE_ROWS) {
    throw new Error(
      `${LOG} dataset ${datasetId} tiene ${handle.rowCount} filas > cap ${MAX_HYDRATE_ROWS} para hydrate-to-temp. ` +
        `Sube PIPELINE_SOURCE_MAX_HYDRATE_ROWS o espera al compute nativo (Fase 4/Karma).`,
    );
  }

  // Nombre generado (hex de uuid) — de confianza, sin input de usuario. La temp lleva
  // la forma `(dataset_id, row_index, data)` que el SQL compilado espera (`WHERE
  // dataset_id + data->>col`) — una FORMA heredada del plano legacy, no el plano: se
  // arma aquí en memoria y muere con la transacción. `row_index` es sintético y el CTE
  // no lo proyecta (el output re-indexa con `row_number()`), así que no se drena
  // identidad de ningún sitio.
  const tempTable = `__src_${randomUUID().replace(/-/g, '')}`;
  await client.query(
    `CREATE TEMP TABLE ${tempTable} (dataset_id uuid, row_index bigint, data jsonb) ON COMMIT DROP`,
  );
  const insertSql =
    `INSERT INTO ${tempTable} (dataset_id, row_index, data) ` +
    `SELECT $1::uuid, x.row_index, x.data ` +
    `FROM jsonb_to_recordset($2::jsonb) AS x(row_index bigint, data jsonb)`;

  let batch: Array<{ row_index: number; data: Record<string, unknown> }> = [];
  let total = 0;
  const flush = async () => {
    if (batch.length === 0) return;
    await client.query(insertSql, [datasetId, JSON.stringify(batch)]);
    total += batch.length;
    batch = [];
  };

  let idx = 0;
  for await (const row of handle.stream()) {
    batch.push({ row_index: idx++, data: row as Record<string, unknown> });
    if (idx > MAX_HYDRATE_ROWS) {
      throw new Error(`${LOG} dataset ${datasetId} superó el cap ${MAX_HYDRATE_ROWS} durante el hydrate.`);
    }
    if (batch.length >= HYDRATE_BATCH) await flush();
  }
  await flush();

  workerLogger.info({ datasetId, rows: total, tempTable }, `${LOG} native source hidratado → temp`);
  return { sourceTable: tempTable };
}
