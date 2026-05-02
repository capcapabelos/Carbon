// lib/ml/runner/python/python-runner.test.ts

import { describe, expect, it, vi } from 'vitest';
import type {
  DatasetSnapshot,
  TrainingRunConfig,
} from '@/lib/ml/types';
import type { RunnerInput, RunnerProgressEvent } from '../types';
import { PythonRunner, _testing } from './python-runner';
import type {
  TrainDoneEvent,
  TrainProgressEvent,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function snapshot(overrides: Partial<DatasetSnapshot> = {}): DatasetSnapshot {
  return {
    id: 'snap-1',
    workspaceId: 'ws-1',
    datasetId: 'ds-1',
    version: 1,
    rowCount: 1000,
    schemaHash: 'h',
    columns: [
      { name: 'age', type: 'integer' },
      { name: 'label', type: 'integer' },
    ],
    storageUri: 'https://x',
    storageFormat: 'parquet',
    status: 'ready',
    error: null,
    materializedAt: '2026-01-01',
    partitionCount: 1,
    ...overrides,
  };
}

function config(): TrainingRunConfig {
  return {
    algorithm: 'xgboost_classifier',
    ml_task: 'classification',
    target_column: 'label',
  };
}

function input(overrides: Partial<RunnerInput> = {}): RunnerInput {
  return {
    runId: 'run-1',
    workspaceId: 'ws-1',
    config: config(),
    datasetSnapshot: snapshot(),
    ...overrides,
  };
}

const DONE: TrainDoneEvent = {
  run_id: 'run-1',
  model_uri: 'https://pub/model.joblib',
  metrics_uri: 'https://pub/metrics.json',
  feature_importance_uri: 'https://pub/importance.json',
  metrics: { 'val.accuracy': 0.91, 'test.f1': 0.85 },
  best_params: null,
  n_train: 600,
  n_val: 200,
  n_test: 200,
  n_features: 1,
  duration_ms: 12345,
};


// ──────────────────────────────────────────────────────────────────
// PythonRunner.run — happy path
// ──────────────────────────────────────────────────────────────────


describe('PythonRunner — happy path', () => {
  it('runs ensureSnapshotReady → trainViaPython → returns RunnerOutput', async () => {
    const ensureFn = vi.fn(async (snap: DatasetSnapshot) => snap);
    const trainFn = vi.fn(async () => DONE);

    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: ensureFn,
      trainViaPythonImpl: trainFn,
    });

    const out = await runner.run(input());

    expect(out.metrics).toEqual(DONE.metrics);
    // Python is authoritative — we MUST NOT echo artifacts back.
    expect(out.artifacts).toEqual([]);
    expect(out.modelArtifact).toBeUndefined();
    expect(ensureFn).toHaveBeenCalledOnce();
    expect(trainFn).toHaveBeenCalledOnce();
  });

  it('passes the runnerUrl + token to both deps', async () => {
    let ensureOpts: any = null;
    let trainOpts: any = null;
    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 'sekret',
      ensureSnapshotReadyImpl: vi.fn(async (snap, opts) => {
        ensureOpts = opts;
        return snap;
      }),
      trainViaPythonImpl: vi.fn(async (_inp, opts) => {
        trainOpts = opts;
        return DONE;
      }),
    });

    await runner.run(input());

    expect(ensureOpts.runnerUrl).toBe('http://r');
    expect(ensureOpts.token).toBe('sekret');
    expect(ensureOpts.runId).toBe('run-1');
    expect(trainOpts.runnerUrl).toBe('http://r');
    expect(trainOpts.token).toBe('sekret');
  });

  it('forwards the abort signal to both phases', async () => {
    const ctrl = new AbortController();
    let ensureSignal: AbortSignal | undefined;
    let trainSignal: AbortSignal | undefined;

    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: vi.fn(async (snap, opts) => {
        ensureSignal = opts.signal;
        return snap;
      }),
      trainViaPythonImpl: vi.fn(async (_inp, opts) => {
        trainSignal = opts.signal;
        return DONE;
      }),
    });

    await runner.run(input({ signal: ctrl.signal }));

    expect(ensureSignal).toBe(ctrl.signal);
    expect(trainSignal).toBe(ctrl.signal);
  });

  it('uses the ready snapshot returned by ensureSnapshotReady (not the input one)', async () => {
    const inputSnap = snapshot({ status: 'pending' });
    const readySnap = snapshot({ status: 'ready', storageUri: 'https://final' });

    let trainSnap: DatasetSnapshot | null = null;

    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: vi.fn(async () => readySnap),
      trainViaPythonImpl: vi.fn(async (inp) => {
        trainSnap = inp.snapshot;
        return DONE;
      }),
    });

    await runner.run(input({ datasetSnapshot: inputSnap }));
    expect(trainSnap).toBe(readySnap);
  });
});


// ──────────────────────────────────────────────────────────────────
// Progress translation
// ──────────────────────────────────────────────────────────────────


describe('PythonRunner — progress translation', () => {
  it('translates materialize + train phases into log events', async () => {
    const seen: RunnerProgressEvent[] = [];
    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: async (snap, opts) => {
        await opts.onProgress!({
          phase: 'stream',
          rows_read: 5_000,
        } as any);
        return snap;
      },
      trainViaPythonImpl: async (_inp, opts) => {
        await opts.onProgress!({ phase: 'fit' } as TrainProgressEvent);
        await opts.onProgress!({
          phase: 'eval',
          metric_key: 'val.accuracy',
          metric_value: 0.9123,
        } as TrainProgressEvent);
        return DONE;
      },
    });

    await runner.run(
      input({
        onProgress: async (e) => {
          seen.push(e);
        },
      }),
    );

    // All translated events are logs — Python is authoritative for
    // metric inserts, so we never emit kind:'metric'.
    expect(seen.every((e) => e.kind === 'log')).toBe(true);
    const messages = seen.map((e) => (e.kind === 'log' ? e.message : ''));
    expect(messages).toEqual([
      '[materialize] phase=stream rows_read=5000',
      '[train] phase=fit',
      '[train] phase=eval val.accuracy=0.9123',
    ]);
  });
});


// ──────────────────────────────────────────────────────────────────
// Error propagation
// ──────────────────────────────────────────────────────────────────


describe('PythonRunner — error propagation', () => {
  it('propagates errors from ensureSnapshotReady', async () => {
    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: async () => {
        throw new Error('snapshot boom');
      },
      trainViaPythonImpl: vi.fn(),
    });

    await expect(runner.run(input())).rejects.toThrow('snapshot boom');
  });

  it('propagates errors from trainViaPython and never reaches output translation', async () => {
    const runner = new PythonRunner({
      runnerUrl: 'http://r',
      token: 't',
      ensureSnapshotReadyImpl: async (snap) => snap,
      trainViaPythonImpl: async () => {
        throw new Error('train boom');
      },
    });

    await expect(runner.run(input())).rejects.toThrow('train boom');
  });
});


// ──────────────────────────────────────────────────────────────────
// Internal helpers (smoke-test the formatters directly)
// ──────────────────────────────────────────────────────────────────


describe('PythonRunner — formatters', () => {
  it('formatMaterializeProgress covers stream + upload', () => {
    expect(_testing.formatMaterializeProgress({ phase: 'claim' })).toBe(
      '[materialize] phase=claim',
    );
    expect(
      _testing.formatMaterializeProgress({
        phase: 'stream',
        rows_read: 10_000,
      }),
    ).toBe('[materialize] phase=stream rows_read=10000');
    expect(
      _testing.formatMaterializeProgress({
        phase: 'upload',
        bytes_uploaded: 100,
        bytes_total: 200,
      }),
    ).toBe('[materialize] phase=upload bytes=100/200');
  });

  it('formatTrainProgress covers each phase variant', () => {
    expect(_testing.formatTrainProgress({ phase: 'claim' })).toBe('[train] phase=claim');
    expect(
      _testing.formatTrainProgress({
        phase: 'split',
        n_train: 600,
        n_val: 200,
        n_test: 200,
      }),
    ).toBe('[train] phase=split n_train=600 n_val=200 n_test=200');
    expect(
      _testing.formatTrainProgress({
        phase: 'hpo',
        trial_number: 3,
        total_trials: 10,
      }),
    ).toBe('[train] phase=hpo trial=3/10');
    expect(
      _testing.formatTrainProgress({
        phase: 'upload',
        artifact: 'model',
        bytes_uploaded: 500,
        bytes_total: 1000,
      }),
    ).toBe('[train] phase=upload artifact=model bytes=500/1000');
  });

  it('toRunnerOutput strips artifacts and modelArtifact', () => {
    const out = _testing.toRunnerOutput(DONE);
    expect(out.metrics).toEqual(DONE.metrics);
    expect(out.artifacts).toEqual([]);
    expect(out.modelArtifact).toBeUndefined();
    // Mutating the result must not bleed back into DONE.
    out.metrics['val.accuracy'] = 0;
    expect(DONE.metrics['val.accuracy']).toBe(0.91);
  });
});
