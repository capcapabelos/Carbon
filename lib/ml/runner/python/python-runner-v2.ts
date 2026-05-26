// lib/ml/runner/python/python-runner-v2.ts
//
// `PythonRunnerV2` — implements the `Runner` interface against the
// /train/v2 endpoint. Composes the same `ensureSnapshotReady` helper
// the v1 runner uses (materialization is contract-agnostic) with the
// new `trainViaPythonV2` driver.
//
// The Python service is authoritative for the run lifecycle (claim,
// metrics inserts, artifact rows, mark_succeeded), so the worker
// returns a `RunnerOutput` with empty artifacts/modelArtifact — the
// `done` event metrics are populated only for informational logging.

import type {
  Runner,
  RunnerInput,
  RunnerOutput,
} from '../types';
import type {
  TrainV2Config,
  TrainV2DoneEvent,
  TrainV2ProgressEvent,
} from '@/lib/ml/contracts/train-v2';
import type { MaterializeProgressEvent } from './types';

import { ensureSnapshotReady } from './materialize';
import { trainViaPythonV2 } from './train-v2';

// ─────────────────────────────────────────────────────────────────────
// Options + adapter from RunnerInput.config to TrainV2Config
// ─────────────────────────────────────────────────────────────────────

export interface PythonRunnerV2Options {
  /** Base URL of the Python ml-runner, e.g. http://localhost:8000 */
  runnerUrl: string;
  /** Bearer token shared with the runner */
  token: string;

  // Test injection — production callers leave these undefined.
  ensureSnapshotReadyImpl?: typeof ensureSnapshotReady;
  trainViaPythonV2Impl?: typeof trainViaPythonV2;
}

/**
 * The `RunnerInput.config` blob persisted on `ml_training_runs.config`
 * for a v2 run is shaped like a `TrainV2Config`. This narrowing helper
 * exists so the typecheck error message is friendly when something
 * upstream forgets to set `config_version=2` and routes a v1 row here.
 */
export function asTrainV2Config(config: unknown): TrainV2Config {
  if (!config || typeof config !== 'object') {
    throw new Error(
      '[PythonRunnerV2] config is empty or not an object — was config_version=2 set?',
    );
  }
  const cfg = config as Partial<TrainV2Config>;
  if (!cfg.purpose) {
    throw new Error(
      "[PythonRunnerV2] config.purpose missing — expected 'forecast' | 'regression' | 'classification'",
    );
  }
  if (!cfg.resourceConfig) {
    throw new Error('[PythonRunnerV2] config.resourceConfig missing');
  }
  return cfg as TrainV2Config;
}

// ─────────────────────────────────────────────────────────────────────
// Runner implementation
// ─────────────────────────────────────────────────────────────────────

export class PythonRunnerV2 implements Runner {
  readonly name = 'python-v2';
  /**
   * /train/v2 claims the run, writes metrics + artifacts, and marks
   * succeeded/failed itself. The worker treats `runner.run()` as
   * opaque, mirroring the v1 PythonRunner.
   */
  readonly managesLifecycle = true;

  constructor(private readonly opts: PythonRunnerV2Options) {}

  async run(input: RunnerInput): Promise<RunnerOutput> {
    const ensureFn = this.opts.ensureSnapshotReadyImpl ?? ensureSnapshotReady;
    const trainFn = this.opts.trainViaPythonV2Impl ?? trainViaPythonV2;

    const log = async (message: string): Promise<void> => {
      if (input.onProgress) {
        await input.onProgress({ kind: 'log', message });
      }
    };

    const config = asTrainV2Config(input.config);

    // ── 1. Make sure the snapshot is materialized. ─────────────
    // ensureSnapshotReady is contract-agnostic — it speaks /materialize
    // and only cares about DatasetSnapshot fields, not Train shapes.
    const ready = await ensureFn(input.datasetSnapshot, {
      runnerUrl: this.opts.runnerUrl,
      token: this.opts.token,
      runId: input.runId,
      signal: input.signal,
      onProgress: async (e) => {
        await log(formatMaterializeProgress(e));
      },
    });

    // ── 2. Drive /train/v2 end-to-end. ──────────────────────────
    const done = await trainFn(
      { runId: input.runId, snapshot: ready, config },
      {
        runnerUrl: this.opts.runnerUrl,
        token: this.opts.token,
        signal: input.signal,
        onProgress: async (e) => {
          await log(formatTrainV2Progress(e));
        },
      },
    );

    return toRunnerOutput(done);
  }
}

// ─────────────────────────────────────────────────────────────────────
// Translation
// ─────────────────────────────────────────────────────────────────────

function toRunnerOutput(done: TrainV2DoneEvent): RunnerOutput {
  return {
    metrics: { ...done.metrics },
    // Python is authoritative — leave these empty so the worker doesn't
    // double-insert into ml_run_artifacts.
    artifacts: [],
    modelArtifact: undefined,
  };
}

function formatMaterializeProgress(e: MaterializeProgressEvent): string {
  const parts: string[] = [`[materialize] phase=${e.phase}`];
  if (e.rows_read != null) parts.push(`rows_read=${e.rows_read}`);
  if (e.bytes_uploaded != null && e.bytes_total != null) {
    parts.push(`bytes=${e.bytes_uploaded}/${e.bytes_total}`);
  }
  return parts.join(' ');
}

function formatTrainV2Progress(e: TrainV2ProgressEvent): string {
  const parts: string[] = [`[train/v2] phase=${e.phase}`];
  switch (e.phase) {
    case 'download':
      if (e.bytes_downloaded != null && e.bytes_total != null) {
        parts.push(`bytes=${e.bytes_downloaded}/${e.bytes_total}`);
      }
      break;
    case 'load':
      if (e.rows_loaded != null) parts.push(`rows=${e.rows_loaded}`);
      break;
    case 'fit':
      if (e.fit_stage) parts.push(`stage=${e.fit_stage}`);
      if (e.models_fitted != null) parts.push(`models_fitted=${e.models_fitted}`);
      if (e.engine && e.engine_version) parts.push(`engine=${e.engine}@${e.engine_version}`);
      break;
    case 'leaderboard':
      if (e.leaderboard_size != null) parts.push(`size=${e.leaderboard_size}`);
      break;
    case 'eval':
      if (e.metric_scope && e.metric_key && e.metric_value != null) {
        parts.push(`${e.metric_scope}.${e.metric_key}=${e.metric_value.toFixed(4)}`);
      }
      break;
    case 'upload':
      if (e.artifact) parts.push(`artifact=${e.artifact}`);
      if (e.bytes_uploaded != null && e.bytes_total != null) {
        parts.push(`bytes=${e.bytes_uploaded}/${e.bytes_total}`);
      }
      break;
    default:
      // claim, shap, persist — phase alone is enough
      break;
  }
  return parts.join(' ');
}

// Internal export for testing only.
export const _testing = {
  formatMaterializeProgress,
  formatTrainV2Progress,
  toRunnerOutput,
  asTrainV2Config,
};
