// lib/ml/runner/python/python-runner.ts
//
// `PythonRunner` — implements the worker-side `Runner` interface by
// composing `ensureSnapshotReady` (PR4.4.2) and `trainViaPython`
// (PR4.4.3). The Python service is authoritative for run lifecycle,
// metric inserts, and artifact rows; the worker only consumes the
// stream for live logging and receives the final summary metrics
// for completion logs.
//
// That means the `RunnerOutput` returned here intentionally has:
//   - `metrics`        populated from the `done` event (informational).
//   - `artifacts`      empty — Python already inserted ml_run_artifacts.
//   - `modelArtifact`  undefined — same reason.
// PR4.4.5 cleans up the worker so it stops double-writing to PG.

import type {
  Runner,
  RunnerInput,
  RunnerOutput,
  RunnerProgressEvent,
} from '../types';
import { ensureSnapshotReady } from './materialize';
import { trainViaPython } from './train';
import type {
  MaterializeProgressEvent,
  TrainArtifactKind,
  TrainDoneEvent,
  TrainPhase,
  TrainProgressEvent,
} from './types';


export interface PythonRunnerOptions {
  /** Base URL of the Python ml-runner, e.g. http://localhost:8000 */
  runnerUrl: string;
  /** Bearer token shared with the runner */
  token: string;
  // Test injection — production callers leave these undefined.
  ensureSnapshotReadyImpl?: typeof ensureSnapshotReady;
  trainViaPythonImpl?: typeof trainViaPython;
}


export class PythonRunner implements Runner {
  readonly name = 'python';
  /**
   * The /train endpoint claims the run, writes metrics + artifacts,
   * and marks succeeded/failed itself. The worker should not duplicate
   * any of that against PG (PR4.4.5).
   */
  readonly managesLifecycle = true;

  constructor(private readonly opts: PythonRunnerOptions) {}

  async run(input: RunnerInput): Promise<RunnerOutput> {
    const ensureFn = this.opts.ensureSnapshotReadyImpl ?? ensureSnapshotReady;
    const trainFn = this.opts.trainViaPythonImpl ?? trainViaPython;

    const log = async (message: string): Promise<void> => {
      if (input.onProgress) {
        await input.onProgress({ kind: 'log', message });
      }
    };

    // ── 1. Make sure the snapshot is materialized. ─────────────
    const ready = await ensureFn(input.datasetSnapshot, {
      runnerUrl: this.opts.runnerUrl,
      token: this.opts.token,
      runId: input.runId,
      signal: input.signal,
      onProgress: async (e) => {
        await log(formatMaterializeProgress(e));
      },
    });

    // ── 2. Drive /train end-to-end. ─────────────────────────────
    // RunnerInput.config is `unknown` so v1 + v2 share the interface;
    // here we narrow to the legacy TrainingRunConfig shape that v1
    // expects (config_version=1 rows; new wizard rows go to v2).
    const v1Config = input.config as import('../types').RunnerInput['config'] as
      import('@/lib/ml/types').TrainingRunConfig;
    const done = await trainFn(
      { runId: input.runId, snapshot: ready, config: v1Config },
      {
        runnerUrl: this.opts.runnerUrl,
        token: this.opts.token,
        signal: input.signal,
        onProgress: async (e) => {
          await log(formatTrainProgress(e));
        },
      },
    );

    return toRunnerOutput(done);
  }
}


// ──────────────────────────────────────────────────────────────────
// Translation
// ──────────────────────────────────────────────────────────────────


function toRunnerOutput(done: TrainDoneEvent): RunnerOutput {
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


function formatTrainProgress(e: TrainProgressEvent): string {
  const parts: string[] = [`[train] phase=${e.phase}`];
  switch (e.phase as TrainPhase) {
    case 'download':
      if (e.bytes_downloaded != null && e.bytes_total != null) {
        parts.push(`bytes=${e.bytes_downloaded}/${e.bytes_total}`);
      }
      break;
    case 'load':
      if (e.rows_loaded != null) parts.push(`rows=${e.rows_loaded}`);
      break;
    case 'split':
      if (e.n_train != null) parts.push(`n_train=${e.n_train}`);
      if (e.n_val != null) parts.push(`n_val=${e.n_val}`);
      if (e.n_test != null) parts.push(`n_test=${e.n_test}`);
      break;
    case 'hpo':
      if (e.trial_number != null && e.total_trials != null) {
        parts.push(`trial=${e.trial_number}/${e.total_trials}`);
      }
      break;
    case 'eval':
      if (e.metric_key && e.metric_value != null) {
        parts.push(`${e.metric_key}=${e.metric_value.toFixed(4)}`);
      }
      break;
    case 'upload':
      if (e.artifact) parts.push(`artifact=${e.artifact as TrainArtifactKind}`);
      if (e.bytes_uploaded != null && e.bytes_total != null) {
        parts.push(`bytes=${e.bytes_uploaded}/${e.bytes_total}`);
      }
      break;
    default:
      // claim, fit, persist — phase alone is enough
      break;
  }
  return parts.join(' ');
}


// Internal export for testing only — production code uses Runner.run.
export const _testing = {
  formatMaterializeProgress,
  formatTrainProgress,
  toRunnerOutput,
};
export type { RunnerProgressEvent };
