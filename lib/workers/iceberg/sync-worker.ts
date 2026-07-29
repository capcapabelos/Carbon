// lib/workers/iceberg/sync-worker.ts
/**
 * Iceberg Sync Worker — Stage 0a dual-write executor (Node side).
 *
 * Consumes `iceberg-sync` jobs enqueued by the poller. For each job:
 *   1. mark the iceberg_sync_log row 'running'
 *   2. read the dataset's schema and resolve BASE_TYPE → Iceberg type via the
 *      single source of truth (lib/types/iceberg-types.ts)
 *   3. POST the resolved schema to ml-runner `POST /lakehouse/sync`, which reads
 *      the rows from Postgres and writes an Iceberg snapshot (overwrite)
 *   4. record the result (snapshot id, rows, bytes) on the log row
 *
 * The publish is an idempotent OVERWRITE, so attempts>1 is safe: a failed job
 * re-runs and rewrites the same current dataset state.
 *
 * Wiring mirrors lib/workers/table-export-worker.ts.
 */

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { resolveIcebergSchema, type IcebergField } from '@/lib/types/iceberg-types';
import { resolveDatasetNamespace } from '@/lib/lakehouse/dataset-namespace';

const LOG = '[IcebergSyncWorker]';

export interface IcebergSyncJobData {
  datasetId: string;
  workspaceId: string | null;
  pgTransactionId: string;
}

interface RunnerSyncResult {
  identifier: string;
  rows: number;
  snapshot_id: number | null;
  location: string;
  size_bytes?: number;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — cannot reach the lakehouse writer');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

async function loadSchema(datasetId: string): Promise<IcebergField[]> {
  const { rows } = await workerDb.query<{
    schema: Array<{ name: string; type?: string; nullable?: boolean }>;
  }>(`SELECT schema FROM datasets WHERE id = $1`, [datasetId]);
  const schema = rows[0]?.schema;
  if (!Array.isArray(schema) || schema.length === 0) {
    throw new Error(`dataset ${datasetId} has no schema`);
  }
  return resolveIcebergSchema(schema);
}

async function pgRowCount(datasetId: string): Promise<number> {
  const { rows } = await workerDb.query<{ count: string }>(
    `SELECT count(*)::bigint AS count FROM dataset_rows WHERE dataset_id = $1`,
    [datasetId],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Se lanza cuando publicar DESTRUIRÍA datos. Es un fallo deliberado y ruidoso. */
export class DestructivePublishError extends Error {
  readonly code = 'DESTRUCTIVE_PUBLISH';
}

/**
 * GUARD ANTI-DESTRUCCIÓN — el candado que faltaba.
 *
 * `/lakehouse/sync` publica haciendo un **overwrite** de la tabla Iceberg con lo que
 * haya en `dataset_rows`. Si `dataset_rows` está VACÍO pero el dataset dice tener
 * filas, publicar no es un no-op: **borra el snapshot de R2**.
 *
 * Ese escenario no es teórico. Un dataset con sink `iceberg_native` deja
 * `dataset_rows` vacío A PROPÓSITO (los datos viven en R2). El poller solo sabía
 * reconocer ese caso si la txn estaba estampada en `dataset_transactions`; una txn
 * nacida en `pipeline_build_transactions` (manual.table, pipeline.output) NO lleva
 * ese sello — no existe ni la columna — así que colaba y se publicaba un overwrite
 * de 0 filas sobre una tabla con datos.
 *
 * Este guard es DELIBERADAMENTE independiente del ledger: no pregunta de qué tabla
 * vino la transacción ni qué sink declara. Pregunta lo único que importa —
 * *¿destruiría esto datos?*— y por eso cubre también las variantes que aún no
 * hemos encontrado. La comprobación de procedencia (`is_native` en el poller) es la
 * corrección de correctitud; esto es la red que la sostiene si vuelve a fallar.
 *
 * Falla LOUD (marca el job failed) en vez de destruir en silencio: la asimetría
 * read=fail-safe / write=fail-loud de la arquitectura.
 */
export async function assertPublishIsNotDestructive(datasetId: string): Promise<void> {
  const pgRows = await pgRowCount(datasetId);
  if (pgRows > 0) return; // hay algo que publicar: no puede destruir por vacío

  const { rows } = await workerDb.query<{ row_count: number | null }>(
    `SELECT row_count FROM datasets WHERE id = $1`,
    [datasetId],
  );
  const declared = Number(rows[0]?.row_count ?? 0);
  if (declared <= 0) return; // el dataset también dice estar vacío: publicar es no-op

  throw new DestructivePublishError(
    `publish abortado: dataset_rows está VACÍO pero datasets.row_count=${declared}. ` +
      `Publicar haría un overwrite de 0 filas y BORRARÍA el snapshot de R2. ` +
      `Causa típica: el dataset escribe iceberg_native (sus filas viven en R2, no en PG) ` +
      `y una transacción sin el sello de sink llegó al mirror. Ver sync-poller.is_native.`,
  );
}

async function callRunner(datasetId: string, fields: IcebergField[]): Promise<RunnerSyncResult> {
  const { url, token } = runnerConfig();
  const namespace = await resolveDatasetNamespace(datasetId);
  const res = await fetch(`${url}/lakehouse/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ dataset_id: datasetId, namespace, schema: fields }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/sync ${res.status}: ${body.slice(0, 300)}`);
  }
  return (await res.json()) as RunnerSyncResult;
}

// ── iceberg_sync_log transitions ──

async function markRunning(datasetId: string, txnId: string): Promise<void> {
  await workerDb.query(
    `UPDATE iceberg_sync_log SET status = 'running', started_at = now()
      WHERE dataset_id = $1 AND pg_transaction_id = $2`,
    [datasetId, txnId],
  );
}

async function markSucceeded(datasetId: string, txnId: string, r: RunnerSyncResult): Promise<void> {
  await workerDb.query(
    `UPDATE iceberg_sync_log
        SET status = 'succeeded', finished_at = now(), error = NULL,
            iceberg_table = $3, iceberg_snapshot_id = $4, rows = $5, size_bytes = $6,
            has_identity = true
      WHERE dataset_id = $1 AND pg_transaction_id = $2`,
    [datasetId, txnId, r.identifier, r.snapshot_id, r.rows, r.size_bytes ?? null],
  );
}

async function markFailed(datasetId: string, txnId: string, error: string): Promise<void> {
  await workerDb.query(
    `UPDATE iceberg_sync_log SET status = 'failed', finished_at = now(), error = $3
      WHERE dataset_id = $1 AND pg_transaction_id = $2`,
    [datasetId, txnId, error.slice(0, 2000)],
  );
}

async function processJob(job: Job<IcebergSyncJobData>): Promise<void> {
  const { datasetId, pgTransactionId } = job.data;
  await markRunning(datasetId, pgTransactionId);
  try {
    // ANTES de tocar el motor: ¿publicar destruiría datos? Va aquí y no en el
    // poller a propósito — es la última barrera, y una barrera que solo protege
    // el camino por el que llegó el bug conocido no protege del siguiente.
    await assertPublishIsNotDestructive(datasetId);

    const fields = await loadSchema(datasetId);
    const result = await callRunner(datasetId, fields);
    await markSucceeded(datasetId, pgTransactionId, result);

    // Drift check (rowCount): the publish overwrote the table with result.rows
    // rows; the live Postgres count should match. Logged, NOT failed — a
    // mismatch can be a benign race with a concurrent write, or a real cursor
    // truncation worth investigating. The race-free hard assertion lives in
    // ml-runner's writer (snapshot total-records == rows written).
    try {
      const pgRows = await pgRowCount(datasetId);
      if (pgRows !== result.rows) {
        workerLogger.warn(
          { datasetId, published: result.rows, pgRows, drift: pgRows - result.rows },
          `${LOG} row count drift after publish`,
        );
      }
    } catch {
      /* drift check is best-effort */
    }

    workerLogger.info(
      { datasetId, snapshot: result.snapshot_id, rows: result.rows },
      `${LOG} published`,
    );
  } catch (err: any) {
    await markFailed(datasetId, pgTransactionId, err?.message ?? String(err)).catch(() => {});
    if (err instanceof DestructivePublishError) {
      // No es un fallo transitorio: reintentar da exactamente lo mismo. Se registra
      // como INCIDENTE para que se vea en el log operativo, no como ruido de retry.
      workerLogger.error(
        { datasetId, pgTransactionId },
        `${LOG} 🛑 PUBLISH BLOQUEADO — habría borrado el snapshot de R2. ${err.message}`,
      );
    }
    throw err; // surface to BullMQ → retry (attempts:3); publish is idempotent
  }
}

// ── Lifecycle ──

let worker: Worker | null = null;

export function startIcebergSyncWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.ICEBERG_SYNC,
    async (job: Job<IcebergSyncJobData>) => processJob(job),
    { connection: createRedisConnection(), concurrency: 4 },
  );
  worker.on('completed', (job) => workerLogger.debug({ jobId: job.id }, `${LOG} job completed`));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, error: err?.message }, `${LOG} job failed`),
  );
  workerLogger.info(`${LOG} Worker started (concurrency: 4)`);
  return worker;
}

export async function stopIcebergSyncWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) {
    await target.close();
    worker = null;
  }
}
