// lib/ml/runs/create.ts
//
// Submit a new ML training run: create a dataset snapshot, insert the
// run row, persist params, enqueue the BullMQ job, and stamp the run
// with the BullMQ job_id.
//
// Idempotency lives at two levels:
//   1. ml_training_runs UNIQUE (workspace_id, idempotency_key) — DB-level.
//      A retry with the same key returns the existing run, never two.
//   2. BullMQ jobId = `ml-run-${runId}` — queue-level. Re-enqueueing the
//      same run is a no-op. ('-' separator, not ':' — BullMQ 5.x rejects
//      colons in custom jobIds unless they split into exactly 3 parts.)

import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getMLTrainingQueue } from '@/lib/queues/definitions';
import { queueLogger } from '@/lib/logger';
import { registerSchemaDependency } from '@/lib/datasets/schemaDependencies';
import type { TrainingRunConfig, TrainingRun, RunStatus } from '../types';
import { findOrCreateSnapshot } from './snapshots';

export interface CreateRunInput {
  workspaceId: string;
  userId: string;
  name: string;
  description?: string;
  datasetId: string;
  config: TrainingRunConfig;
  idempotencyKey?: string;
}

export interface CreateRunResult {
  run: TrainingRun;
  reused: boolean;          // true if an idempotency-key match returned an existing run
  snapshotReused: boolean;  // true if we attached an existing ready snapshot instead of materializing
}

interface RunRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  dataset_snapshot_id: string;
  config: any;
  status: RunStatus;
  error: string | null;
  error_code: string | null;
  bullmq_job_id: string | null;
  idempotency_key: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  initiated_by: string | null;
  created_at: string;
  updated_at: string;
}

function rowToRun(row: RunRow): TrainingRun {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    datasetSnapshotId: row.dataset_snapshot_id,
    config: row.config as TrainingRunConfig,
    status: row.status,
    error: row.error,
    errorCode: row.error_code,
    bullmqJobId: row.bullmq_job_id,
    idempotencyKey: row.idempotency_key,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    initiatedBy: row.initiated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function deriveIdempotencyKey(input: CreateRunInput): string {
  if (input.idempotencyKey) return input.idempotencyKey;
  // Default: hash of dataset + config so identical resubmissions collapse.
  const canonical = JSON.stringify({ d: input.datasetId, c: input.config });
  return createHash('sha256').update(canonical).digest('hex').substring(0, 32);
}

export async function createTrainingRun(
  db: SupabaseClient,
  input: CreateRunInput,
): Promise<CreateRunResult> {
  const idempotencyKey = deriveIdempotencyKey(input);

  // Short-circuit: an earlier submission with the same key already exists.
  const { data: existing, error: lookupErr } = await db
    .from('ml_training_runs')
    .select('id, workspace_id, name, description, dataset_snapshot_id, config, status, error, error_code, bullmq_job_id, idempotency_key, started_at, finished_at, duration_ms, initiated_by, created_at, updated_at')
    .eq('workspace_id', input.workspaceId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle<RunRow>();

  if (lookupErr) throw new Error(`run_lookup_failed: ${lookupErr.message}`);
  if (existing) return { run: rowToRun(existing), reused: true, snapshotReused: false };

  const { snapshot, reused: snapshotReused } = await findOrCreateSnapshot(db, {
    workspaceId: input.workspaceId,
    datasetId: input.datasetId,
    createdBy: input.userId,
  });

  const { data: inserted, error: insErr } = await db
    .from('ml_training_runs')
    .insert({
      workspace_id: input.workspaceId,
      name: input.name,
      description: input.description ?? null,
      dataset_snapshot_id: snapshot.id,
      config: input.config,
      status: 'pending' as RunStatus,
      idempotency_key: idempotencyKey,
      initiated_by: input.userId,
    })
    .select('id, workspace_id, name, description, dataset_snapshot_id, config, status, error, error_code, bullmq_job_id, idempotency_key, started_at, finished_at, duration_ms, initiated_by, created_at, updated_at')
    .single<RunRow>();

  if (insErr || !inserted) throw new Error(`run_insert_failed: ${insErr?.message ?? 'unknown'}`);

  // Persist hyperparams as ml_run_params (MLflow-style flat key/value)
  if (input.config.hyperparams && Object.keys(input.config.hyperparams).length > 0) {
    const paramRows = Object.entries(input.config.hyperparams).map(([key, value]) => ({
      run_id: inserted.id,
      key,
      value: typeof value === 'string' ? value : JSON.stringify(value),
    }));
    const { error: paramErr } = await db.from('ml_run_params').insert(paramRows);
    if (paramErr) queueLogger.warn({ runId: inserted.id, error: paramErr.message }, 'Failed to persist run params');
  }

  // Enqueue BullMQ job. jobId is deterministic so retries from the API don't double-enqueue.
  const queue = getMLTrainingQueue();
  const jobId = `ml-run-${inserted.id}`;
  await queue.add('train', { runId: inserted.id }, { jobId });

  // Stamp the run with its BullMQ job_id for traceability.
  await db.from('ml_training_runs').update({ bullmq_job_id: jobId }).eq('id', inserted.id);

  // Phase 3: register the run's schema dependency on the source
  // dataset. column_refs = feature_columns + target. follow_mode is
  // 'auto_head' because ML runs intentionally consume live data —
  // breaking schema changes mean retraining, not auto-rebinding.
  // Snapshot isolation gives us safety while the run is alive; the
  // dependency tells the impact panel WHICH runs need attention
  // when the dataset's schema moves.
  const features = (input.config.feature_columns ?? []).filter(
    (c): c is string => typeof c === 'string' && c.length > 0,
  );
  const target =
    typeof input.config.target_column === 'string' && input.config.target_column.length > 0
      ? [input.config.target_column]
      : [];
  await registerSchemaDependency({
    workspaceId: input.workspaceId,
    consumerKind: 'ml_training_run',
    consumerId: inserted.id,
    datasetId: snapshot.datasetId,
    columnRefs: [...features, ...target],
    followMode: 'auto_head',
    metadata: {
      snapshotId: snapshot.id,
      target: input.config.target_column ?? null,
    },
  });

  queueLogger.info({
    runId: inserted.id,
    jobId,
    workspaceId: input.workspaceId,
    snapshotId: snapshot.id,
    snapshotStatus: snapshot.status,
    snapshotReused,
  }, '[ML] Training run submitted');

  return {
    run: rowToRun({ ...inserted, bullmq_job_id: jobId }),
    reused: false,
    snapshotReused,
  };
}
