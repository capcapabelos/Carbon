// lib/ml/runs/create-v2.ts
//
// Submit a Node Trainer (config_version=2) run. Mirrors
// :func:`createTrainingRun` (v1) but stores the wizard payload
// verbatim in `ml_training_runs.config jsonb` + denormalises
// `purpose` for indexing and routes through the v2 worker on pickup.
//
// Wire boundary:
//   - The wizard POSTs a TrainV2Config blob.
//   - This function adds workspace_id, dataset snapshot, run id,
//     status='pending', config_version=2, and enqueues the same
//     BullMQ ML_TRAINING queue.
//   - The worker reads `config_version` off the row and calls
//     getRunner(2) → PythonRunnerV2, which speaks /train/v2.

import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  TrainV2ConfigSchema,
  type TrainV2Config,
} from '@/lib/ml/contracts/train-v2';
import { registerSchemaDependency } from '@/lib/datasets/schemaDependencies';
import { workerLogger as queueLogger } from '@/lib/logger';
import { getMLTrainingQueue } from '@/lib/queues/definitions';
import type { RunStatus, TrainingRun } from '../types';
import { findOrCreateSnapshot } from './snapshots';

// ─────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────

export interface CreateRunV2Input {
  workspaceId: string;
  userId: string;
  name: string;
  description?: string;
  datasetId: string;
  /** Wizard payload — TrainV2Config-shaped. Validated with Zod here. */
  config: unknown;
  idempotencyKey?: string;
  /**
   * Phase 7.4 — the ml_models row that owns this run. Null means
   * "unattached" (legacy / smoke tests / future container push flow).
   * The Experiments sidebar filters by this when the user is viewing
   * a specific model.
   */
  modelId?: string | null;
  /**
   * The ml_model_configurations row this run was spawned from. Set by
   * the overview's blue button; null when a run is submitted outside
   * the configuration-version flow.
   */
  configurationId?: string | null;
  /**
   * When false, the run row is inserted with status='pending' but no
   * BullMQ job is enqueued — the worker won't pick it up. Used by the
   * configurations endpoint to create a "queued" placeholder that the
   * overview's blue button later starts. Default true (back-compat).
   */
  enqueueBullmq?: boolean;
  /**
   * When > 0, the BullMQ job is enqueued with this delay (ms) so the run
   * sits 'queued' for that long before the worker picks it up — the grace
   * window before AutoGluon runs. The "Start training run" button promotes
   * the delayed job to run now.
   */
  delayMs?: number;
}

export interface CreateRunV2Result {
  run: TrainingRun;
  reused: boolean;          // idempotency-key match → existing run
  snapshotReused: boolean;  // attached an existing ready snapshot
}

export class CreateRunV2ValidationError extends Error {
  constructor(message: string, readonly issues?: unknown) {
    super(message);
    this.name = 'CreateRunV2ValidationError';
  }
}

// ─────────────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────────────

interface RunRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  dataset_snapshot_id: string;
  config: unknown;
  purpose: string | null;
  config_version: number;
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

const RUN_COLUMNS = `
  id, workspace_id, name, description, dataset_snapshot_id, config,
  purpose, config_version, status, error, error_code, bullmq_job_id,
  idempotency_key, started_at, finished_at, duration_ms, initiated_by,
  created_at, updated_at
`;

function rowToRun(row: RunRow): TrainingRun {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    datasetSnapshotId: row.dataset_snapshot_id,
    // TrainingRun.config is typed v1 but v2 widens at the boundary.
    // Callers that care narrow by row.purpose / row.config_version.
    config: row.config as any,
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

function deriveIdempotencyKey(input: CreateRunV2Input): string {
  if (input.idempotencyKey) return input.idempotencyKey;
  // Default: hash of dataset + config — identical resubmissions collapse.
  const canonical = JSON.stringify({ d: input.datasetId, c: input.config });
  return createHash('sha256').update(canonical).digest('hex').substring(0, 32);
}

/**
 * Pick the column refs to register as a schema dependency. The model
 * "consumes" the columns it reads; if the dataset's schema drops one
 * of them, the run's impact panel will surface a warning.
 */
function deriveColumnRefs(config: TrainV2Config): string[] {
  if (config.purpose === 'forecast' && config.forecastColumnMapping) {
    const m = config.forecastColumnMapping;
    return [
      m.target_col,
      m.timestamp_col,
      ...(m.item_id_col ? [m.item_id_col] : []),
      ...m.known_covariates,
    ];
  }
  if (config.tabularColumnMapping) {
    const m = config.tabularColumnMapping;
    return [m.target_col, ...m.excluded_from_training];
  }
  return [];
}

// ─────────────────────────────────────────────────────────────────
// Submit
// ─────────────────────────────────────────────────────────────────

export async function createTrainingRunV2(
  db: SupabaseClient,
  input: CreateRunV2Input,
): Promise<CreateRunV2Result> {
  // ── Validate the wizard config ──────────────────────────────
  const parsed = TrainV2ConfigSchema.safeParse(input.config);
  if (!parsed.success) {
    throw new CreateRunV2ValidationError(
      'TrainV2Config failed validation',
      parsed.error.issues,
    );
  }
  const config = parsed.data;

  const idempotencyKey = deriveIdempotencyKey(input);

  // ── Idempotency short-circuit ───────────────────────────────
  const { data: existing, error: lookupErr } = await db
    .from('ml_training_runs')
    .select(RUN_COLUMNS)
    .eq('workspace_id', input.workspaceId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle<RunRow>();

  if (lookupErr) throw new Error(`run_lookup_failed: ${lookupErr.message}`);
  if (existing) {
    return { run: rowToRun(existing), reused: true, snapshotReused: false };
  }

  // ── Resolve snapshot (cache reuse via findOrCreateSnapshot) ──
  const { snapshot, reused: snapshotReused } = await findOrCreateSnapshot(db, {
    workspaceId: input.workspaceId,
    datasetId: input.datasetId,
    createdBy: input.userId,
  });

  // ── Insert the run row ───────────────────────────────────────
  // The concurrency cap (1 active run per workspace) is enforced by
  // the partial UNIQUE index installed in migration 20261101. A
  // racing insert hits Postgres unique_violation → mapped to a
  // typed error here so the API can surface 409 WORKSPACE_TRAINING_BUSY.
  const { data: inserted, error: insErr } = await db
    .from('ml_training_runs')
    .insert({
      workspace_id: input.workspaceId,
      name: input.name,
      description: input.description ?? null,
      dataset_snapshot_id: snapshot.id,
      config,
      purpose: config.purpose,
      config_version: 2,
      status: 'pending' as RunStatus,
      idempotency_key: idempotencyKey,
      initiated_by: input.userId,
      // Phase 7.4 — record the originating model when known.
      // Migration 20261103 added this column nullable with ON DELETE
      // SET NULL, so passing undefined / null is safe.
      model_id: input.modelId ?? null,
      // Migration 20261104 — link the run to the immutable configuration
      // snapshot it was spawned from so the overview can render the
      // real version number in the CONFIGURATION VERSION column.
      configuration_id: input.configurationId ?? null,
    })
    .select(RUN_COLUMNS)
    .single<RunRow>();

  if (insErr || !inserted) {
    // Postgres unique_violation = "23505". The partial UNIQUE index on
    // (workspace_id) WHERE status IN ('pending','running') translates
    // a second concurrent run into a typed busy error.
    if ((insErr as any)?.code === '23505') {
      throw new WorkspaceTrainingBusyError(input.workspaceId);
    }
    throw new Error(`run_insert_failed: ${insErr?.message ?? 'unknown'}`);
  }

  // ── Enqueue BullMQ job (same queue as v1) ────────────────────
  // The worker reads config_version off the row and dispatches to
  // getRunner(2) → PythonRunnerV2. Deterministic jobId so retries
  // from the API don't double-enqueue.
  //
  // Skip when `enqueueBullmq === false` — caller wants a queued
  // placeholder (configurations endpoint creates these on Save, the
  // overview's blue button enqueues them later).
  // BullMQ 5.x rejects jobIds containing ':' unless they split into
  // exactly 3 parts (legacy repeatable-job format). Use '-' as the
  // separator so the validation passes cleanly.
  const shouldEnqueue = input.enqueueBullmq !== false;
  const jobId = shouldEnqueue ? `ml-run-${inserted.id}` : null;
  if (shouldEnqueue && jobId) {
    const queue = getMLTrainingQueue();
    await queue.add(
      'train',
      { runId: inserted.id },
      input.delayMs && input.delayMs > 0 ? { jobId, delay: input.delayMs } : { jobId },
    );
    // Stamp bullmq_job_id for traceability.
    await db.from('ml_training_runs').update({ bullmq_job_id: jobId }).eq('id', inserted.id);
  }

  // ── Schema dependency for impact analysis ───────────────────
  // Use the canonical dataset_id from the snapshot — input.datasetId may
  // be a project_files.id (the FileBrowserModal hands those over), which
  // findOrCreateSnapshot resolves on entry.
  const columnRefs = deriveColumnRefs(config);
  await registerSchemaDependency({
    workspaceId: input.workspaceId,
    consumerKind: 'ml_training_run',
    consumerId: inserted.id,
    datasetId: snapshot.datasetId,
    columnRefs,
    followMode: 'auto_head',
    metadata: {
      snapshotId: snapshot.id,
      purpose: config.purpose,
      configVersion: 2,
    },
  });

  queueLogger.info({
    runId: inserted.id,
    jobId,
    workspaceId: input.workspaceId,
    purpose: config.purpose,
    snapshotId: snapshot.id,
    snapshotStatus: snapshot.status,
    snapshotReused,
  }, '[ML v2] Training run submitted');

  return {
    run: rowToRun({ ...inserted, bullmq_job_id: jobId }),
    reused: false,
    snapshotReused,
  };
}

// ─────────────────────────────────────────────────────────────────
// Typed errors
// ─────────────────────────────────────────────────────────────────

export class WorkspaceTrainingBusyError extends Error {
  readonly code = 'WORKSPACE_TRAINING_BUSY';
  constructor(public readonly workspaceId: string) {
    super(`workspace ${workspaceId} already has an active training run`);
    this.name = 'WorkspaceTrainingBusyError';
  }
}
