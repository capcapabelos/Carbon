// lib/workers/ml/ml-training-worker.ts
//
// BullMQ worker that drives the ml_training_runs state machine:
//   pending → running → succeeded | failed | cancelled
//
// Delegates the actual work to a Runner (PR3: MockRunner; PR4: PythonRunner).
// Uses workerDb (raw pg) — RLS is enforced at submission time, runs by id
// are workspace-trusted at this point.

import { Worker, Job } from 'bullmq';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { getRunner } from '@/lib/ml/runner';
import { logMetric, logArtifact } from '@/lib/ml/tracking/log';
import type { MLTrainingJobData, DatasetSnapshot, TrainingRunConfig } from '@/lib/ml/types';
import type { DatasetColumn } from '@/lib/ml/types';

interface RunRow {
  id: string;
  workspace_id: string;
  status: string;
  config: TrainingRunConfig;
  dataset_snapshot_id: string;
}

interface SnapshotRow {
  id: string;
  workspace_id: string;
  dataset_id: string;
  version: number;
  row_count: number;
  schema_hash: string;
  columns: DatasetColumn[];
  storage_uri: string;
  storage_format: 'parquet' | 'jsonl' | 'csv';
}

async function fetchRun(runId: string): Promise<RunRow | null> {
  const { rows } = await workerDb.query<RunRow>(
    `SELECT id, workspace_id, status, config, dataset_snapshot_id
     FROM public.ml_training_runs WHERE id = $1`,
    [runId],
  );
  return rows[0] ?? null;
}

async function fetchSnapshot(snapshotId: string): Promise<SnapshotRow | null> {
  const { rows } = await workerDb.query<SnapshotRow>(
    `SELECT id, workspace_id, dataset_id, version, row_count, schema_hash,
            columns, storage_uri, storage_format
     FROM public.ml_dataset_snapshots WHERE id = $1`,
    [snapshotId],
  );
  return rows[0] ?? null;
}

/**
 * Atomically claim a run: only one worker can transition pending|running →
 * running. Returns true if this caller now owns the run.
 */
async function claimRun(runId: string): Promise<boolean> {
  const { rowCount } = await workerDb.query(
    `UPDATE public.ml_training_runs
     SET status = 'running', started_at = COALESCE(started_at, now())
     WHERE id = $1 AND status IN ('pending', 'running')`,
    [runId],
  );
  return (rowCount ?? 0) > 0;
}

async function markSucceeded(runId: string, durationMs: number): Promise<void> {
  await workerDb.query(
    `UPDATE public.ml_training_runs
     SET status = 'succeeded', finished_at = now(), duration_ms = $2
     WHERE id = $1`,
    [runId, durationMs],
  );
}

async function markFailed(runId: string, durationMs: number, message: string, code?: string): Promise<void> {
  await workerDb.query(
    `UPDATE public.ml_training_runs
     SET status = 'failed', finished_at = now(), duration_ms = $2,
         error = $3, error_code = $4
     WHERE id = $1`,
    [runId, durationMs, message, code ?? null],
  );
}

function snapshotRowToType(row: SnapshotRow): DatasetSnapshot {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    datasetId: row.dataset_id,
    version: row.version,
    rowCount: row.row_count,
    schemaHash: row.schema_hash,
    columns: row.columns,
    storageUri: row.storage_uri,
    storageFormat: row.storage_format,
  };
}

async function processJob(job: Job<MLTrainingJobData>): Promise<{ status: string; runId: string; durationMs: number }> {
  const { runId } = job.data;
  const start = Date.now();

  workerLogger.info({ jobId: job.id, runId }, '[MLTraining] Job picked up');

  const run = await fetchRun(runId);
  if (!run) {
    workerLogger.warn({ runId }, '[MLTraining] Run not found — orphan job');
    return { status: 'orphan', runId, durationMs: 0 };
  }

  if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled') {
    workerLogger.info({ runId, status: run.status }, '[MLTraining] Run already terminal — skipping');
    return { status: run.status, runId, durationMs: 0 };
  }

  const claimed = await claimRun(runId);
  if (!claimed) {
    workerLogger.warn({ runId }, '[MLTraining] Could not claim run (status race) — skipping');
    return { status: 'skipped', runId, durationMs: 0 };
  }

  const snapshotRow = await fetchSnapshot(run.dataset_snapshot_id);
  if (!snapshotRow) {
    const dur = Date.now() - start;
    await markFailed(runId, dur, 'snapshot_not_found', 'SNAPSHOT_MISSING');
    return { status: 'failed', runId, durationMs: dur };
  }

  const runner = getRunner();
  workerLogger.info({ runId, runner: runner.name, algorithm: run.config.algorithm }, '[MLTraining] Running');

  try {
    const result = await runner.run({
      runId,
      workspaceId: run.workspace_id,
      config: run.config,
      datasetSnapshot: snapshotRowToType(snapshotRow),
      onProgress: async (event) => {
        if (event.kind === 'metric') {
          await logMetric(runId, event.key, event.value, event.step);
        } else if (event.kind === 'log') {
          workerLogger.debug({ runId, msg: event.message }, '[MLTraining] runner log');
        }
      },
    });

    for (const artifact of result.artifacts) {
      await logArtifact(runId, artifact);
    }
    if (result.modelArtifact) {
      await logArtifact(runId, {
        name: 'model',
        uri: result.modelArtifact.uri,
        hash: result.modelArtifact.hash,
        sizeBytes: result.modelArtifact.sizeBytes,
        contentType: 'application/octet-stream',
        artifactKind: 'other',
      });
    }

    const dur = Date.now() - start;
    await markSucceeded(runId, dur);
    workerLogger.info({ runId, durationMs: dur, metrics: result.metrics }, '[MLTraining] ✅ succeeded');
    return { status: 'succeeded', runId, durationMs: dur };
  } catch (err: any) {
    const dur = Date.now() - start;
    const message = err?.message ?? String(err);
    await markFailed(runId, dur, message);
    workerLogger.error({ runId, durationMs: dur, err: message }, '[MLTraining] ❌ failed');
    return { status: 'failed', runId, durationMs: dur };
  }
}

let mlTrainingWorker: Worker | null = null;

export function startMLTrainingWorker(): Worker {
  mlTrainingWorker = new Worker<MLTrainingJobData>(
    QUEUE_NAMES.ML_TRAINING,
    async (job) => processJob(job),
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.ML_TRAINING_CONCURRENCY ?? 2),
    },
  );

  mlTrainingWorker.on('completed', (job, result) => {
    workerLogger.info({ jobId: job.id, ...result }, '[MLTraining] Job completed');
  });

  mlTrainingWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '[MLTraining] Job failed');
  });

  workerLogger.info('🧪 [MLTraining] Worker started (mock runner — PR3)');
  return mlTrainingWorker;
}

export async function stopMLTrainingWorker(): Promise<void> {
  if (mlTrainingWorker) {
    await mlTrainingWorker.close();
    mlTrainingWorker = null;
  }
}
