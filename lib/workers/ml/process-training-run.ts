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
  TrainingRunConfig,
} from '@/lib/ml/types';


// ──────────────────────────────────────────────────────────────────
// Row shapes (subset of the DB columns the worker actually reads)
// ──────────────────────────────────────────────────────────────────


export interface RunRow {
  id: string;
  workspace_id: string;
  status: string;
  config: TrainingRunConfig;
  dataset_snapshot_id: string;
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
  getRunner: () => Runner;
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

  const runner = deps.getRunner();
  const externalLifecycle = runner.managesLifecycle === true;

  if (!externalLifecycle && snapshot.status === 'pending') {
    await deps.stubMaterializeForMock(snapshot.id);
    snapshot = (await deps.fetchSnapshot(snapshot.id)) ?? snapshot;
  }

  if (!externalLifecycle) {
    const claimed = await deps.claimRun(runId);
    if (!claimed) return { status: 'skipped', runId, durationMs: 0 };
  }

  const input: RunnerInput = {
    runId,
    workspaceId: run.workspace_id,
    config: run.config,
    datasetSnapshot: snapshotRowToType(snapshot),
    onProgress: async (event) => {
      if (event.kind === 'metric' && !externalLifecycle) {
        await deps.logMetric(runId, event.key, event.value, event.step);
      }
    },
  };

  let result: RunnerOutput;
  try {
    result = await runner.run(input);
  } catch (err: unknown) {
    return await handleRunnerFailure(runId, err, {
      externalLifecycle,
      start,
      now,
      deps,
    });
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
        artifactKind: 'other',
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
