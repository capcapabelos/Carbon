// lib/ml/runner/python/train-adapter.test.ts

import { describe, expect, it } from 'vitest';
import type { DatasetSnapshot, TrainingRunConfig } from '@/lib/ml/types';
import { TrainConfigInvalidError } from './errors';
import { buildTrainRequest } from './train-adapter';
import type { TrainArtifactUploads } from './types';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

function snapshot(): DatasetSnapshot {
  return {
    id: 'snap-1',
    workspaceId: 'ws-1',
    datasetId: 'ds-1',
    version: 1,
    rowCount: 1000,
    schemaHash: 'hash',
    columns: [
      { name: 'age', type: 'INTEGER', nullable: false },
      { name: 'country', type: 'VARCHAR(2)', nullable: true },
      { name: 'score', type: 'double precision' },
      { name: 'label', type: 'integer' },
    ],
    storageUri: 'https://x',
    storageFormat: 'parquet',
    status: 'ready',
    error: null,
    materializedAt: '2026-01-01',
    partitionCount: 1,
  };
}

function uploads(): TrainArtifactUploads {
  const t = (n: string) => ({
    signed_url: `https://up.example/${n}`,
    object_path: `ws-1/run-1/${n}`,
    public_url: `https://pub.example/${n}`,
  });
  return {
    model: t('model.joblib'),
    metrics: t('metrics.json'),
    feature_importance: t('importance.json'),
  };
}

function baseInput(overrides: Partial<TrainingRunConfig> = {}) {
  return {
    runId: 'run-1',
    snapshot: snapshot(),
    snapshotDownloadUrl: 'https://download.example/snap',
    artifactUploads: uploads(),
    config: {
      algorithm: 'xgboost_classifier',
      ml_task: 'classification' as const,
      target_column: 'label',
      ...overrides,
    } as TrainingRunConfig,
  };
}


// ──────────────────────────────────────────────────────────────────
// Happy path
// ──────────────────────────────────────────────────────────────────

describe('buildTrainRequest — happy path', () => {
  it('produces a wire-shape TrainRequest with normalized columns', () => {
    const req = buildTrainRequest(baseInput());

    expect(req).toEqual({
      run_id: 'run-1',
      workspace_id: 'ws-1',
      dataset_id: 'ds-1',
      snapshot_id: 'snap-1',
      snapshot_download_url: 'https://download.example/snap',
      algorithm: 'xgboost_classifier',
      target: { column: 'label', task: 'binary_classification' },
      feature_columns: [
        { name: 'age', type: 'integer', nullable: false },
        { name: 'country', type: 'string', nullable: true },
        { name: 'score', type: 'number', nullable: true },
      ],
      artifact_uploads: uploads(),
    });
  });

  it('respects explicit feature_columns', () => {
    const req = buildTrainRequest(
      baseInput({ feature_columns: ['age', 'score'] }),
    );

    expect(req.feature_columns.map((c) => c.name)).toEqual(['age', 'score']);
  });

  it('forwards whitelisted hyperparameters and routes unknowns to extra', () => {
    // PR4.5.3: unknown primitives now flow into `extra` so sklearn /
    // KMeans / IsolationForest adapters can receive their config.
    const req = buildTrainRequest(
      baseInput({
        hyperparams: {
          max_depth: 5,
          n_estimators: 80,
          learning_rate: 0.07,
          early_stopping_rounds: 15,
          notes: 'demo',
          owner: 'victor',
        },
      }),
    );

    expect(req.hyperparameters).toEqual({
      max_depth: 5,
      n_estimators: 80,
      learning_rate: 0.07,
      early_stopping_rounds: 15,
      extra: { notes: 'demo', owner: 'victor' },
    });
  });

  it('treats early_stopping_rounds=null as disable', () => {
    const req = buildTrainRequest(
      baseInput({ hyperparams: { early_stopping_rounds: null } }),
    );
    expect(req.hyperparameters?.early_stopping_rounds).toBeNull();
  });

  it('forwards unknown primitive fields as extra (sklearn/KMeans path)', () => {
    const req = buildTrainRequest(
      baseInput({
        hyperparams: {
          n_estimators: 200,         // typed
          n_clusters: 5,             // extra
          C: 0.5,                    // extra
          penalty: 'l2',             // extra
          allow_writing_files: false, // extra (boolean)
        },
      }),
    );

    expect(req.hyperparameters?.n_estimators).toBe(200);
    expect(req.hyperparameters?.extra).toEqual({
      n_clusters: 5,
      C: 0.5,
      penalty: 'l2',
      allow_writing_files: false,
    });
  });

  it('omits hyperparameters when neither typed fields nor extras are present', () => {
    const req = buildTrainRequest(
      baseInput({ hyperparams: { someNullValue: null as unknown as string } }),
    );
    expect(req.hyperparameters).toBeUndefined();
  });

  it('rejects non-primitive extras (no nested objects on the wire)', () => {
    expect(() =>
      buildTrainRequest(
        baseInput({
          hyperparams: { tunables: { foo: 'bar' } as unknown as string },
        }),
      ),
    ).toThrow(/must be a number\/string\/boolean/);
  });

  it('passes through hpo block', () => {
    const req = buildTrainRequest(
      baseInput({
        hpo: { enabled: true, n_trials: 25, timeout_seconds: 120 },
      }),
    );
    expect(req.hpo).toEqual({
      enabled: true,
      n_trials: 25,
      timeout_seconds: 120,
    });
  });

  it('omits hpo when not provided', () => {
    expect(buildTrainRequest(baseInput()).hpo).toBeUndefined();
  });

  it('preserves explicit timeout_seconds=null', () => {
    const req = buildTrainRequest(
      baseInput({ hpo: { enabled: true, timeout_seconds: null } }),
    );
    expect(req.hpo?.timeout_seconds).toBeNull();
  });
});


// ──────────────────────────────────────────────────────────────────
// Algorithm + task validation
// ──────────────────────────────────────────────────────────────────

describe('buildTrainRequest — algorithm/task validation', () => {
  it('rejects unknown algorithm', () => {
    expect(() =>
      buildTrainRequest(baseInput({ algorithm: 'random_forest' })),
    ).toThrow(TrainConfigInvalidError);
  });

  it('rejects unsupported ml_task', () => {
    expect(() =>
      buildTrainRequest(baseInput({ ml_task: 'regression' })),
    ).toThrow(/ml_task/);
  });

  it('rejects forecasting / clustering / anomaly-detection v1', () => {
    for (const task of ['forecasting', 'clustering', 'anomaly-detection'] as const) {
      expect(() => buildTrainRequest(baseInput({ ml_task: task }))).toThrow(
        TrainConfigInvalidError,
      );
    }
  });
});


// ──────────────────────────────────────────────────────────────────
// Target validation
// ──────────────────────────────────────────────────────────────────

describe('buildTrainRequest — target validation', () => {
  it('rejects missing target_column', () => {
    expect(() =>
      buildTrainRequest(baseInput({ target_column: undefined })),
    ).toThrow(/target_column is required/);
  });

  it('rejects empty/whitespace target_column', () => {
    expect(() =>
      buildTrainRequest(baseInput({ target_column: '   ' })),
    ).toThrow(/target_column is required/);
  });

  it('rejects target_column not in snapshot', () => {
    expect(() =>
      buildTrainRequest(baseInput({ target_column: 'ghost' })),
    ).toThrow(/not in snapshot/);
  });
});


// ──────────────────────────────────────────────────────────────────
// Feature column validation
// ──────────────────────────────────────────────────────────────────

describe('buildTrainRequest — feature columns', () => {
  it('rejects when explicit feature_columns reference unknown names', () => {
    expect(() =>
      buildTrainRequest(
        baseInput({ feature_columns: ['age', 'bogus'] }),
      ),
    ).toThrow(/unknown columns/);
  });

  it('rejects when no feature columns are left', () => {
    // Explicit list contains only the target → no features remain.
    expect(() =>
      buildTrainRequest(
        baseInput({ feature_columns: ['label'] }),
      ),
    ).toThrow(/no feature columns/);
  });

  it('handles snapshot with only the target column', () => {
    const input = baseInput();
    input.snapshot = {
      ...input.snapshot,
      columns: [{ name: 'label', type: 'integer' }],
    };
    expect(() => buildTrainRequest(input)).toThrow(/no feature columns/);
  });
});


// ──────────────────────────────────────────────────────────────────
// Hyperparameter validation
// ──────────────────────────────────────────────────────────────────

describe('buildTrainRequest — hyperparameter validation', () => {
  it('rejects non-finite numeric hyperparams', () => {
    expect(() =>
      buildTrainRequest(
        baseInput({ hyperparams: { learning_rate: NaN } }),
      ),
    ).toThrow(TrainConfigInvalidError);
  });

  it('rejects non-numeric hyperparams', () => {
    expect(() =>
      buildTrainRequest(
        baseInput({ hyperparams: { max_depth: 'deep' as any } }),
      ),
    ).toThrow(TrainConfigInvalidError);
  });

  it('rejects negative or zero n_trials in hpo', () => {
    expect(() =>
      buildTrainRequest(baseInput({ hpo: { enabled: true, n_trials: 0 } })),
    ).toThrow(/n_trials/);
    expect(() =>
      buildTrainRequest(baseInput({ hpo: { enabled: true, n_trials: -3 } })),
    ).toThrow(/n_trials/);
  });

  it('rejects non-integer timeout_seconds', () => {
    expect(() =>
      buildTrainRequest(
        baseInput({ hpo: { enabled: true, timeout_seconds: 1.5 as number } }),
      ),
    ).toThrow(/timeout_seconds/);
  });
});
