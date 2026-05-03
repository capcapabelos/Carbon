// lib/ml/runner/types.ts
//
// Runner abstraction. The worker submits a RunnerInput; the runner trains
// the model and emits progress (metrics) along the way; the worker writes
// progress to ml_run_metrics in real time and persists artifacts on
// completion.
//
// PR3 ships a MockRunner (Node-side stub). PR4 swaps in a PythonRunner
// that talks to the Python container hosting sklearn/XGBoost/LightGBM.

import type { DatasetSnapshot, TrainingRunConfig, RunArtifact } from '../types';

export interface RunnerInput {
  runId: string;
  workspaceId: string;
  config: TrainingRunConfig;
  datasetSnapshot: DatasetSnapshot;
  signal?: AbortSignal;
  onProgress?: (event: RunnerProgressEvent) => void | Promise<void>;
}

export type RunnerProgressEvent =
  | { kind: 'metric'; key: string; value: number; step: number }
  | { kind: 'log'; message: string };

export interface RunnerOutput {
  metrics: Record<string, number>;        // final aggregate metrics (frozen at end)
  artifacts: RunArtifact[];
  modelArtifact?: {
    uri: string;
    hash?: string;
    sizeBytes?: number;
    signature?: { inputs: Array<{ name: string; type: string }>; outputs: Array<{ name: string; type: string }> };
  };
}

export interface Runner {
  readonly name: string;
  /**
   * When true, this runner is responsible for the full run lifecycle:
   * claim, status transitions, metric inserts, artifact rows, and
   * mark-succeeded/failed all happen inside `run()` (or the service it
   * delegates to). The worker treats `run()` as a black box and does
   * NOT double-write to PG.
   *
   * The Python runner sets this to true (the /train FastAPI endpoint
   * owns the lifecycle). The MockRunner leaves it falsy so the worker
   * keeps performing the legacy claim+mark+log dance for it.
   */
  readonly managesLifecycle?: boolean;
  run(input: RunnerInput): Promise<RunnerOutput>;
}
