// lib/workers/ml/process-training-run.ts
//
// Unit-testable core of the ML training worker. Imports no Redis, no
// BullMQ, no logger module — every dependency is supplied by the
// caller. The Bull glue lives in `ml-training-worker.ts` and provides
// the production `ProcessTrainingRunDeps`.
//
// Two runner modes share this code (PR4.4.4 + PR4.4.5):
//
//   - Legacy / mock (`runner.managesLifecycle` falsy):
//     The worker owns the lifecycle — claim, stub-materialize a pending
//     snapshot for MockRunner (which doesn't read data), route metric/log
//     progress events to ml_run_metrics + ml_run_artifacts, and write
//     the terminal status.
//
//   - Python (`runner.managesLifecycle === true`):
//     The /train FastAPI endpoint claims the run, writes metrics/artifacts,
//     and marks succeeded/failed itself. The worker treats `runner.run()`
//     as opaque, only adding a fallback mark-failed if the runner threw
//     before Python ever claimed (e.g. a 503 from the runner service).

import type {
  Runner,
  RunnerInput,
  RunnerOutput,
} from '@/lib/ml/runner';
import type {
  DatasetColumn,
  DatasetSnapshot,
  RunArtifact,
} from '@/lib/ml/types';


// ──────────────────────────────────────────────────────────────────
// Row shapes (subset of the DB columns the worker actually reads)
// ──────────────────────────────────────────────────────────────────


export interface RunRow {
  id: string;
  workspace_id: string;
  status: string;
  /** v1 = TrainingRunConfig; v2 = TrainV2Config. Runners narrow internally. */
  config: unknown;
  dataset_snapshot_id: string;
  /** Set on v2 rows ('forecast'|'regression'|'classification'); null on v1. */
  purpose: string | null;
  /** 1 = legacy, 2 = Node Trainer. Routes the runner factory. */
  config_version: number;
}


export interface SnapshotRow {
  id: string;
  workspace_id: string;
  dataset_id: string;
  version: number;
  row_count: number;
  schema_hash: string;
  columns: DatasetColumn[];
  storage_uri: string | null;
  storage_format: 'parquet' | 'jsonl' | 'csv';
  status: 'pending' | 'materializing' | 'ready' | 'failed';
}


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface ProcessTrainingRunDeps {
  fetchRun: (runId: string) => Promise<RunRow | null>;
  fetchSnapshot: (snapshotId: string) => Promise<SnapshotRow | null>;
  claimRun: (runId: string) => Promise<boolean>;
  markSucceeded: (runId: string, durationMs: number) => Promise<void>;
  markFailed: (
    runId: string,
    durationMs: number,
    message: string,
    code?: string,
  ) => Promise<void>;
  stubMaterializeForMock: (snapshotId: string) => Promise<void>;
  logMetric: (
    runId: string,
    key: string,
    value: number,
    step: number,
  ) => Promise<void>;
  logArtifact: (runId: string, artifact: RunArtifact) => Promise<void>;
  /**
   * Append a structured event to ml_run_events. Only invoked for v2
   * runs whose runner emits `kind: 'event'` progress payloads.
   */
  logEvent: (
    runId: string,
    workspaceId: string,
    phase: string,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  /**
   * Factory receives the run's config_version so v1 rows route to
   * PythonRunner and v2 rows route to PythonRunnerV2. The MockRunner
   * is contract-agnostic and shared across versions.
   */
  getRunner: (configVersion: number) => Runner;
  /** Optional clock for deterministic tests. */
  now?: () => number;
}


export interface ProcessTrainingRunResult {
  status: string;
  runId: string;
  durationMs: number;
}


const TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled']);


export async function processTrainingRun(
  runId: string,
  deps: ProcessTrainingRunDeps,
): Promise<ProcessTrainingRunResult> {
  const now = deps.now ?? Date.now;
  const start = now();

  const run = await deps.fetchRun(runId);
  if (!run) return { status: 'orphan', runId, durationMs: 0 };
  if (TERMINAL_STATES.has(run.status)) {
    return { status: run.status, runId, durationMs: 0 };
  }

  let snapshot = await deps.fetchSnapshot(run.dataset_snapshot_id);
  if (!snapshot) {
    await deps.markFailed(runId, 0, 'snapshot_not_found', 'SNAPSHOT_MISSING');
    return { status: 'failed', runId, durationMs: now() - start };
  }

  // Route by config_version: v1 → PythonRunner, v2 → PythonRunnerV2.
  // MockRunner ignores the version (contract-agnostic).
  const configVersion = run.config_version ?? 1;
  const runner = deps.getRunner(configVersion);
  const externalLifecycle = runner.managesLifecycle === true;

  if (!externalLifecycle && snapshot.status === 'pending') {
    await deps.stubMaterializeForMock(snapshot.id);
    snapshot = (await deps.fetchSnapshot(snapshot.id)) ?? snapshot;
  }

  if (!externalLifecycle) {
    const claimed = await deps.claimRun(runId);
    if (!claimed) return { status: 'skipped', runId, durationMs: 0 };
  }

  // Phase 7.3 — AbortController e2e for cancel propagation.
  //
  // The DELETE /api/ml/runs/:id endpoint flips ml_training_runs.status
  // to 'cancelled' from a different process (Vercel function) — it
  // has no in-memory handle to the AbortController this worker owns.
  // We bridge the gap with a status-poll loop: every 3 s while the
  // runner is mid-fit, we re-read the run row; if it transitioned to
  // 'cancelled' (or the row vanished), we abort the controller. The
  // signal propagates through PythonRunnerV2 → trainViaPythonV2 →
  // postAndStreamSse → fetch AbortSignal, which closes the SSE
  // connection. The Python /train/v2 handler already cancels its
  // pipeline_task on client disconnect, so the subprocess actually
  // stops mid-fit instead of running to completion with a wasted
  // result. Pre-7.3 behaviour was that the DB row flipped but the
  // Python kept running.
  const cancelController = new AbortController();
  let cancelPoll: ReturnType<typeof setInterval> | null = null;
  if (externalLifecycle && typeof setInterval === 'function') {
    cancelPoll = setInterval(async () => {
      try {
        const latest = await deps.fetchRun(runId);
        if (!latest || latest.status === 'cancelled') {
          cancelController.abort();
        }
      } catch {
        // Polling errors are tolerable — we'll catch the next tick or
        // the runner itself will surface a clean failure.
      }
    }, 3000);
  }

  const input: RunnerInput = {
    runId,
    workspaceId: run.workspace_id,
    config: run.config,
    datasetSnapshot: snapshotRowToType(snapshot),
    signal: cancelController.signal,
    onProgress: async (event) => {
      // v1 path: stream metric events into ml_run_metrics.
      if (event.kind === 'metric' && !externalLifecycle) {
        await deps.logMetric(runId, event.key, event.value, event.step);
        return;
      }
      // v2 path: persist structured events into ml_run_events. The
      // runner emits `kind: 'event'` for every SSE phase; this is the
      // append-only timeline the frontend tails for live UI.
      if (event.kind === 'event') {
        await deps.logEvent(runId, run.workspace_id, event.phase, event.payload);
        return;
      }
      // 'log' events are intentionally not persisted — they're for
      // BullMQ stdout / Sentry breadcrumbs only.
    },
  };

  let result: RunnerOutput;
  try {
    result = await runner.run(input);
  } catch (err: unknown) {
    console.error(`[MLTraining] runner.run() threw for runId=${runId}:`, err instanceof Error ? err.message : err);
    if (cancelPoll !== null) clearInterval(cancelPoll);
    return await handleRunnerFailure(runId, err, {
      externalLifecycle,
      start,
      now,
      deps,
    });
  } finally {
    // Stop the cancel poll regardless of outcome; nothing further to
    // detect once runner.run() returned (or threw).
    if (cancelPoll !== null) clearInterval(cancelPoll);
  }

  if (!externalLifecycle) {
    for (const artifact of result.artifacts) {
      await deps.logArtifact(runId, artifact);
    }
    if (result.modelArtifact) {
      await deps.logArtifact(runId, {
        name: 'model',
        uri: result.modelArtifact.uri,
        hash: result.modelArtifact.hash,
        sizeBytes: result.modelArtifact.sizeBytes,
        contentType: 'application/octet-stream',
        // Phase 0 migration widened ml_run_artifacts.artifact_kind with
        // 'model'; safe to emit here for v1 mock runs too.
        artifactKind: 'model',
      });
    }
    await deps.markSucceeded(runId, now() - start);
  }

  return { status: 'succeeded', runId, durationMs: now() - start };
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


async function handleRunnerFailure(
  runId: string,
  err: unknown,
  ctx: {
    externalLifecycle: boolean;
    start: number;
    now: () => number;
    deps: ProcessTrainingRunDeps;
  },
): Promise<ProcessTrainingRunResult> {
  const message = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as any).code === 'string'
      ? (err as { code: string }).code
      : undefined;
  const durationMs = ctx.now() - ctx.start;

  if (!ctx.externalLifecycle) {
    await ctx.deps.markFailed(runId, durationMs, message, code);
    return { status: 'failed', runId, durationMs };
  }

  // Python is authoritative; only mark failed if Python never reached
  // the row (network failure, runner down) or crashed mid-stream.
  const current = await ctx.deps.fetchRun(runId);
  if (current && (current.status === 'pending' || current.status === 'running')) {
    await ctx.deps.markFailed(runId, durationMs, message, code);
  }
  return { status: 'failed', runId, durationMs };
}


export function snapshotRowToType(row: SnapshotRow): DatasetSnapshot {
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
    status: row.status,
    error: null,
    materializedAt: null,
    partitionCount: 1,
  };
}
