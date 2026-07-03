// lib/pipelines/source-resolver.ts
// ═══════════════════════════════════════════════════════════════════
// El LINCHPIN, rutado por la facade. Resuelve la FUENTE de un pipeline
// (el input del `WITH … INSERT`) vía `loadItemForConsumption` en vez de
// hardcodear el read de `dataset_rows`:
//
//   · source = postgres (mode=off hoy)  → { sourceTable: 'dataset_rows' } — NO-OP.
//   · source = iceberg (nativo)         → HIDRATA el dataset en una TEMP table con
//     la forma de dataset_rows, en la MISMA transacción/sesión del build (la temp
//     `ON COMMIT DROP` es visible al `WITH … INSERT` y se limpia sola), y devuelve su
//     nombre → el SQL compilado corre IDÉNTICO contra la temp.
//
// Ships inert-but-ready: hoy TODO resuelve a PG (no-op estructural — cierra el único
// read hardcodeado de `dataset_rows`). La rama de hydrate se activa cuando el flag
// 'pipeline.source' flipea para un dataset Iceberg-nativo (canary-gated). El WRITE del
// pipeline (el INSERT de salida) es una frontera aparte (paso 6 / Fase 4).
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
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
  /** Tabla que el CTE debe leer: 'dataset_rows' (PG) o una temp hidratada. */
  sourceTable: string;
}

const PG_SOURCE: ResolvedSource = { sourceTable: 'dataset_rows' };

/**
 * Resuelve la fuente de un pipeline por la facade. `client` es la conexión pg del
 * build (misma transacción → la temp `ON COMMIT DROP` es visible y se autolimpia).
 * `hasDelta` fuerza PG: la ventana delta es un concepto del ledger PG (transaction_id
 * + committed_at), sin equivalente en un snapshot Iceberg → el camino delta se queda
 * en dataset_rows por ahora.
 */
export async function resolvePipelineSource(
  client: PoolClient,
  datasetId: string,
  workspaceId: string | null,
  opts?: { hasDelta?: boolean },
): Promise<ResolvedSource> {
  let handle;
  try {
    handle = await loadItemForConsumption(
      { datasetId },
      'stream',
      { readerId: 'pipeline.source', workspaceId },
      { workspaceId },
    );
  } catch (e) {
    // Fail-safe: si la resolución falla, seguir con PG (comportamiento actual). Fase 0
    // no puede romper builds existentes por un hipo de la facade.
    workerLogger.warn(
      { datasetId, err: e instanceof Error ? e.message : String(e) },
      `${LOG} facade resolve failed → PG fallback`,
    );
    return PG_SOURCE;
  }

  // No-op: PG (mode=off hoy) o delta (ventana PG-ledger; native+delta no soportado aún).
  if (handle.freshness.source !== 'iceberg' || opts?.hasDelta) {
    return PG_SOURCE;
  }

  // ── Source Iceberg-nativo → hydrate-to-temp ──
  if (handle.rowCount != null && handle.rowCount > MAX_HYDRATE_ROWS) {
    throw new Error(
      `${LOG} dataset ${datasetId} tiene ${handle.rowCount} filas > cap ${MAX_HYDRATE_ROWS} para hydrate-to-temp. ` +
        `Sube PIPELINE_SOURCE_MAX_HYDRATE_ROWS o espera al compute nativo (Fase 4/Karma).`,
    );
  }

  // Nombre generado (hex de uuid) — de confianza, sin input de usuario. La temp lleva
  // la MISMA forma que dataset_rows para que el CTE (WHERE dataset_id + data->>col)
  // corra sin cambio. `row_index` es sintético: el CTE no lo proyecta (el output
  // re-indexa con row_number()), así que no drenamos identidad — funciona incluso si
  // el Iceberg no está identity-backfilled.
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
