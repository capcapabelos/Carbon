// lib/ml/runner/python/python-runner-v2.test.ts
//
// Unit tests for PythonRunnerV2 + the asTrainV2Config validation
// helper + the small SSE log formatters. Every external dep
// (ensureSnapshotReady, trainViaPythonV2) is injected as a stub so
// the tests stay sub-second and never touch the network or DB.

import { describe, expect, it, vi } from 'vitest';
import type {
  TrainV2DoneEvent,
  TrainV2ProgressEvent,
  TrainV2Config,
} from '@/lib/ml/contracts/train-v2';
import type { DatasetSnapshot } from '@/lib/ml/types';
import type {
  MaterializeProgressEvent,
} from './types';
import {
  PythonRunnerV2,
  _testing,
  asTrainV2Config,
} from './python-runner-v2';

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

function makeReadySnapshot(): DatasetSnapshot {
  return {
    id: 'snap-1',
    workspaceId: 'ws-1',
    datasetId: 'ds-1',
    version: 1,
    rowCount: 1000,
    schemaHash: 'h',
    columns: [
      { name: 'feature1', type: 'Double', nullable: false },
      { name: 'feature2', type: 'String', nullable: true },
      { name: 'target', type: 'Double', nullable: false },
    ],
    storageUri: 'storage://ws-1/ds-1/v1/data.parquet',
    storageFormat: 'parquet',
    status: 'ready',
    error: null,
    materializedAt: '2026-05-26T00:00:00Z',
    partitionCount: 1,
  };
}

function makeRegressionConfig(): TrainV2Config {
  return {
    purpose: 'regression',
    forecastColumnMapping: null,
    tabularColumnMapping: {
      target_col: 'target',
      excluded_from_training: [],
      column_selection_mode: 'include',
      column_selection: [],
    },
    forecastTrainingConfig: null,
    regressionTrainingConfig: {
      evaluation_metric: 'mean_squared_error',
      training_preset: 'medium_quality',
      training_time_limit_seconds: 600,
      inference_time_limit_seconds: null,
      excluded_model_types: [],
      prediction_column_name: '',
      refit_on_full_data: false,
      enable_verbose_logging: false,
      fit_weighted_ensemble: true,
      fit_last_ensemble_with_all_models: true,
      fit_additional_ensemble: false,
      shap_explanations: false,
      hyperparameters: '',
    },
    classificationTrainingConfig: null,
    resourceConfig: { vcpu_cores: 2, memory_gb: 8, enable_gpu: false },
  };
}

function makeDoneEvent(overrides: Partial<TrainV2DoneEvent> = {}): TrainV2DoneEvent {
  return {
    run_id: 'run-1',
    purpose: 'regression',
    engine: 'autogluon-tabular',
    engine_version: '1.4.0',
    best_model: 'WeightedEnsemble_L2',
    model_uri: 'https://public/model.bin',
    metrics_uri: 'https://public/metrics.json',
    leaderboard_uri: 'https://public/leaderboard.json',
    feature_importance_uri: 'https://public/fi.json',
    shap_uri: null,
    predictions_uri: null,
    metrics: { 'val.score': 0.91, 'test.score': 0.89 },
    leaderboard: [],
    n_train: 800,
    n_val: 100,
    n_test: 100,
    n_features: 2,
    duration_ms: 12345,
    ...overrides,
  };
}

// ─────────────────────────────────────────────────────────────────
// asTrainV2Config — narrowing + validation
// ─────────────────────────────────────────────────────────────────

describe('asTrainV2Config', () => {
  it('accepts a well-formed config', () => {
    const cfg = makeRegressionConfig();
    expect(asTrainV2Config(cfg)).toBe(cfg);
  });

  it('throws when config is null or not an object', () => {
    expect(() => asTrainV2Config(null)).toThrow(/config is empty/);
    expect(() => asTrainV2Config('string')).toThrow(/config is empty/);
    expect(() => asTrainV2Config(123)).toThrow(/config is empty/);
  });

  it('throws when purpose is missing', () => {
    expect(() =>
      asTrainV2Config({ resourceConfig: { vcpu_cores: 1, memory_gb: 1, enable_gpu: false } }),
    ).toThrow(/purpose missing/);
  });

  it('throws when resourceConfig is missing', () => {
    expect(() => asTrainV2Config({ purpose: 'regression' })).toThrow(/resourceConfig missing/);
  });
});

// ─────────────────────────────────────────────────────────────────
// PythonRunnerV2.run() — orchestration with stubbed deps
// ─────────────────────────────────────────────────────────────────

describe('PythonRunnerV2.run', () => {
  it('composes ensureSnapshotReady + trainViaPythonV2 and returns RunnerOutput', async () => {
    const ready = makeReadySnapshot();
    const done = makeDoneEvent();

    const ensureFn = vi.fn(async () => ready);
    const trainFn = vi.fn(async () => done);

    const runner = new PythonRunnerV2({
      runnerUrl: 'http://runner',
      token: 'tok',
      ensureSnapshotReadyImpl: ensureFn as any,
      trainViaPythonV2Impl: trainFn as any,
    });

    const out = await runner.run({
      runId: 'run-1',
      workspaceId: 'ws-1',
      config: makeRegressionConfig() as any,
      datasetSnapshot: makeReadySnapshot(),
      onProgress: async () => {},
    });

    // ensureSnapshotReady got the snapshot + runner creds + runId
    expect(ensureFn).toHaveBeenCalledTimes(1);
    const ensureCall = (ensureFn.mock.calls as any[])[0];
    expect(ensureCall[0]).toMatchObject({ id: 'snap-1' });
    expect(ensureCall[1]).toMatchObject({ runnerUrl: 'http://runner', token: 'tok', runId: 'run-1' });

    // trainViaPythonV2 got the ready snapshot + narrowed config
    expect(trainFn).toHaveBeenCalledTimes(1);
    const trainCall = (trainFn.mock.calls as any[])[0];
    expect(trainCall[0]).toMatchObject({ runId: 'run-1', snapshot: ready });
    expect(trainCall[0].config.purpose).toBe('regression');

    // Translation: metrics flow through; artifacts/modelArtifact are empty
    // (Python owns the inserts).
    expect(out.metrics).toEqual(done.metrics);
    expect(out.artifacts).toEqual([]);
    expect(out.modelArtifact).toBeUndefined();
  });

  it('forwards a log line for every materialize and train progress event', async () => {
    const ready = makeReadySnapshot();
    const done = makeDoneEvent();

    const ensureFn = vi.fn(async (_snap: any, opts: any) => {
      await opts.onProgress({ phase: 'stream', rows_read: 500 } as MaterializeProgressEvent);
      return ready;
    });
    const trainFn = vi.fn(async (_input: any, opts: any) => {
      await opts.onProgress({ phase: 'fit', engine: 'autogluon-tabular', engine_version: '1.4.0' } as TrainV2ProgressEvent);
      await opts.onProgress({ phase: 'eval', metric_scope: 'val', metric_key: 'score', metric_value: 0.91 } as TrainV2ProgressEvent);
      return done;
    });

    const logs: string[] = [];
    const runner = new PythonRunnerV2({
      runnerUrl: 'http://runner',
      token: 'tok',
      ensureSnapshotReadyImpl: ensureFn as any,
      trainViaPythonV2Impl: trainFn as any,
    });
    await runner.run({
      runId: 'run-1',
      workspaceId: 'ws-1',
      config: makeRegressionConfig() as any,
      datasetSnapshot: ready,
      onProgress: async (evt) => {
        if (evt.kind === 'log') logs.push(evt.message);
      },
    });

    expect(logs).toEqual([
      '[materialize] phase=stream rows_read=500',
      '[train/v2] phase=fit engine=autogluon-tabular@1.4.0',
      '[train/v2] phase=eval val.score=0.9100',
    ]);
  });

  it('rejects with the underlying error when trainViaPythonV2 throws', async () => {
    const ensureFn = vi.fn(async () => makeReadySnapshot());
    const trainFn = vi.fn(async () => {
      throw new Error('UPLOAD_FAILED');
    });

    const runner = new PythonRunnerV2({
      runnerUrl: 'http://runner',
      token: 'tok',
      ensureSnapshotReadyImpl: ensureFn as any,
      trainViaPythonV2Impl: trainFn as any,
    });
    await expect(
      runner.run({
        runId: 'run-1',
        workspaceId: 'ws-1',
        config: makeRegressionConfig() as any,
        datasetSnapshot: makeReadySnapshot(),
        onProgress: async () => {},
      }),
    ).rejects.toThrow('UPLOAD_FAILED');
  });
});

// ─────────────────────────────────────────────────────────────────
// Log formatters — phase-by-phase shape
// ─────────────────────────────────────────────────────────────────

describe('formatTrainV2Progress', () => {
  it.each([
    [
      { phase: 'claim' } as TrainV2ProgressEvent,
      '[train/v2] phase=claim',
    ],
    [
      { phase: 'download', bytes_downloaded: 1024, bytes_total: 2048 } as TrainV2ProgressEvent,
      '[train/v2] phase=download bytes=1024/2048',
    ],
    [
      { phase: 'load', rows_loaded: 12345 } as TrainV2ProgressEvent,
      '[train/v2] phase=load rows=12345',
    ],
    [
      { phase: 'fit', fit_stage: 'refit_full', models_fitted: 5, engine: 'autogluon-tabular', engine_version: '1.4.0' } as TrainV2ProgressEvent,
      '[train/v2] phase=fit stage=refit_full models_fitted=5 engine=autogluon-tabular@1.4.0',
    ],
    [
      { phase: 'leaderboard', leaderboard_size: 7 } as TrainV2ProgressEvent,
      '[train/v2] phase=leaderboard size=7',
    ],
    [
      { phase: 'eval', metric_scope: 'test', metric_key: 'score', metric_value: 0.85 } as TrainV2ProgressEvent,
      '[train/v2] phase=eval test.score=0.8500',
    ],
    [
      { phase: 'upload', artifact: 'model', bytes_uploaded: 5000, bytes_total: 10000 } as TrainV2ProgressEvent,
      '[train/v2] phase=upload artifact=model bytes=5000/10000',
    ],
    [
      { phase: 'persist' } as TrainV2ProgressEvent,
      '[train/v2] phase=persist',
    ],
  ])('renders %j as %s', (event, expected) => {
    expect(_testing.formatTrainV2Progress(event as any)).toBe(expected);
  });
});

// ─────────────────────────────────────────────────────────────────
// toRunnerOutput — translation
// ─────────────────────────────────────────────────────────────────

describe('toRunnerOutput', () => {
  it('passes done metrics through and empties artifacts/modelArtifact', () => {
    const done = makeDoneEvent({
      metrics: { 'val.r2': 0.85, 'test.r2': 0.83 },
    });
    const out = _testing.toRunnerOutput(done);
    expect(out.metrics).toEqual({ 'val.r2': 0.85, 'test.r2': 0.83 });
    expect(out.artifacts).toEqual([]);
    expect(out.modelArtifact).toBeUndefined();
  });

  it('returns a new metrics object (not a reference to done.metrics)', () => {
    const done = makeDoneEvent({ metrics: { 'val.score': 0.5 } });
    const out = _testing.toRunnerOutput(done);
    (out.metrics as any)['val.score'] = 999;
    expect(done.metrics['val.score']).toBe(0.5);
  });
});
