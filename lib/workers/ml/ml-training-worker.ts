// lib/workers/ml/ml-training-worker.ts
//
// BullMQ wiring for the ML training worker. The pipeline logic lives in
// `process-training-run.ts` (unit-testable, no Redis/Bull imports). This
// file only:
//   - implements the production deps (workerDb queries, runner factory,
//     tracking inserts) and binds them to the job handler
//   - registers the BullMQ Worker against QUEUE_NAMES.ML_TRAINING

import { Worker, Job } from 'bullmq';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { getRunner } from '@/lib/ml/runner';
import { logMetric, logArtifact } from '@/lib/ml/tracking/log';
import type { MLTrainingJobData } from '@/lib/ml/types';
import {
  processTrainingRun,
  type ProcessTrainingRunDeps,
  type ProcessTrainingRunResult,
  type RunRow,
  type SnapshotRow,
} from './process-training-run';


// ──────────────────────────────────────────────────────────────────
// Production DB helpers
// ──────────────────────────────────────────────────────────────────


async function fetchRun(runId: string): Promise<RunRow | null> {
  const { rows } = await workerDb.query<RunRow>(
    `SELECT id, workspace_id, status, config, dataset_snapshot_id,
            purpose, config_version
       FROM public.ml_training_runs WHERE id = $1`,
    [runId],
  );
  return rows[0] ?? null;
}


async function logEvent(
  runId: string,
  workspaceId: string,
  phase: string,
  payload: Record<string, unknown>,
): Promise<void> {
  // Append to ml_run_events. workspace_id is denormalized for RLS so
  // tail-and-follow reads don't have to subquery ml_training_runs.
  // The Phase 0 migration created this table with a serial id + index
  // on (run_id, id) for ORDER BY-friendly streaming.
  await workerDb.query(
    `INSERT INTO public.ml_run_events (run_id, workspace_id, phase, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [runId, workspaceId, phase, JSON.stringify(payload)],
  );
}


async function fetchSnapshot(snapshotId: string): Promise<SnapshotRow | null> {
  const { rows } = await workerDb.query<SnapshotRow>(
    `SELECT id, workspace_id, dataset_id, version, row_count, schema_hash,
            columns, storage_uri, storage_format, status
       FROM public.ml_dataset_snapshots WHERE id = $1`,
    [snapshotId],
  );
  return rows[0] ?? null;
}


async function stubMaterializeForMock(snapshotId: string): Promise<void> {
  await workerDb.query(
    `UPDATE public.ml_dataset_snapshots
        SET status = 'ready',
            storage_uri = COALESCE(storage_uri, 'stub://snapshot/' || id),
            materialized_at = COALESCE(materialized_at, now())
      WHERE id = $1 AND status = 'pending'`,
    [snapshotId],
  );
}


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


async function markFailed(
  runId: string,
  durationMs: number,
  message: string,
  code?: string,
): Promise<void> {
  await workerDb.query(
    `UPDATE public.ml_training_runs
        SET status = 'failed', finished_at = now(), duration_ms = $2,
            error = $3, error_code = $4
      WHERE id = $1`,
    [runId, durationMs, message, code ?? null],
  );
}


// ──────────────────────────────────────────────────────────────────
// Bull glue
// ──────────────────────────────────────────────────────────────────


const productionDeps: ProcessTrainingRunDeps = {
  fetchRun,
  fetchSnapshot,
  claimRun,
  markSucceeded,
  markFailed,
  stubMaterializeForMock,
  logMetric,
  logArtifact,
  logEvent,
  getRunner,
};


async function processJob(
  job: Job<MLTrainingJobData>,
): Promise<ProcessTrainingRunResult> {
  const { runId } = job.data;
  const configVersion = (await fetchRun(runId))?.config_version ?? 1;
  workerLogger.info(
    { jobId: job.id, runId, configVersion, runner: getRunner(configVersion).name, ML_RUNNER: process.env.ML_RUNNER, ML_RUNNER_URL: process.env.ML_RUNNER_URL ? '✓' : '✗' },
    '[MLTraining] Job picked up',
  );
  const result = await processTrainingRun(runId, productionDeps);
  workerLogger.info(
    { jobId: job.id, ...result, runner: getRunner(configVersion).name },
    `[MLTraining] ${result.status === 'succeeded' ? '✅' : 'ℹ️'} ${result.status}`,
  );
  return result;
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
    workerLogger.error(
      { jobId: job?.id, error: err.message },
      '[MLTraining] Job failed',
    );
  });

  // Default v1 runner is constructed eagerly for the startup log; v2
  // runners are lazily resolved per-run in processTrainingRun via the
  // config_version argument to getRunner(...).
  workerLogger.info(
    { runner: getRunner(1).name },
    '🧪 [MLTraining] Worker started',
  );
  return mlTrainingWorker;
}


export async function stopMLTrainingWorker(): Promise<void> {
  if (mlTrainingWorker) {
    await mlTrainingWorker.close();
    mlTrainingWorker = null;
  }
}
