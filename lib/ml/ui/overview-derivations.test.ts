// lib/ml/ui/overview-derivations.test.ts
//
// Locks in the pure derivations used by the Overview tab. The cards
// themselves are JSX with no logic; what matters is that these
// helpers extract the right slice from RunDetailResponse for every
// purpose and edge case.

import { describe, expect, it } from 'vitest';
import type { RunDetailResponse } from '@/lib/ml/runs/types-detail';
import {
  deriveBestModel,
  deriveCreatedFrom,
  deriveEngineIdentity,
  deriveHeadlineMetric,
  deriveInferenceConfig,
  deriveModelApi,
  deriveModelFiles,
  formatFileSize,
} from './overview-derivations';

// ─────────────────────────────────────────────────────────────────
// Fixture builder
// ─────────────────────────────────────────────────────────────────

function makeDetail(overrides: Partial<RunDetailResponse> = {}): RunDetailResponse {
  const base: RunDetailResponse = {
    run: {
      id: 'run-1',
      workspace_id: 'ws-1',
      name: 'Test Run',
      description: null,
      dataset_snapshot_id: 'snap-1',
      model_id: null,
      config: {
        purpose: 'regression',
        tabularColumnMapping: { target_col: 'sales', excluded_from_training: [] },
        regressionTrainingConfig: { evaluation_metric: 'r2' },
      },
      purpose: 'regression',
      config_version: 2,
      status: 'succeeded',
      error: null,
      error_code: null,
      bullmq_job_id: 'ml-run-run-1',
      idempotency_key: null,
      started_at: '2026-05-26T18:00:00Z',
      finished_at: '2026-05-26T18:05:00Z',
      duration_ms: 300_000,
      initiated_by: 'user-1',
      created_at: '2026-05-26T18:00:00Z',
      updated_at: '2026-05-26T18:05:00Z',
    },
    snapshot: {
      id: 'snap-1',
      dataset_id: 'ds-1',
      version: 3,
      row_count: 1000,
      schema_hash: 'h',
      columns: [
        { name: 'sales',  type: 'Double',  nullable: false },
        { name: 'units',  type: 'Integer', nullable: false },
        { name: 'region', type: 'String',  nullable: true },
      ],
      storage_uri: 'storage://x',
      storage_format: 'parquet',
      created_at: '2026-05-26T17:00:00Z',
    },
    params: [],
    metrics: [],
    artifacts: [],
  };
  return { ...base, ...overrides };
}

// ─────────────────────────────────────────────────────────────────
// deriveBestModel
// ─────────────────────────────────────────────────────────────────

describe('deriveBestModel', () => {
  it('returns the params value when present', () => {
    const detail = makeDetail({
      params: [{ key: 'best_model', value: 'WeightedEnsemble_L2', created_at: '' }],
    });
    expect(deriveBestModel(detail)).toBe('WeightedEnsemble_L2');
  });

  it('returns null when the param is absent', () => {
    expect(deriveBestModel(makeDetail())).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveEngineIdentity
// ─────────────────────────────────────────────────────────────────

describe('deriveEngineIdentity', () => {
  it('picks engine + engine_version from params when present', () => {
    const detail = makeDetail({
      params: [
        { key: 'engine', value: 'autogluon-tabular', created_at: '' },
        { key: 'engine_version', value: '1.4.0', created_at: '' },
      ],
    });
    expect(deriveEngineIdentity(detail)).toEqual({
      engine: 'autogluon-tabular',
      engineVersion: '1.4.0',
      configVersion: 2,
    });
  });

  it('falls back to a purpose-derived engine name when params are missing', () => {
    expect(deriveEngineIdentity(makeDetail()).engine).toBe('autogluon-tabular');
    expect(deriveEngineIdentity(makeDetail({
      run: { ...makeDetail().run, purpose: 'forecast' },
    })).engine).toBe('autogluon-timeseries');
  });

  it('reports null engineVersion when the param is missing', () => {
    expect(deriveEngineIdentity(makeDetail()).engineVersion).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveHeadlineMetric — preference order
// ─────────────────────────────────────────────────────────────────

describe('deriveHeadlineMetric', () => {
  it('returns null when there are no metric rows', () => {
    expect(deriveHeadlineMetric(makeDetail(), 'regression')).toBeNull();
  });

  it('prefers the user-chosen evaluation_metric (test scope first)', () => {
    const detail = makeDetail({
      metrics: [
        { key: 'val.mean_squared_error', step: 0, value: 0.5, timestamp_ms: 0 },
        { key: 'test.mean_squared_error', step: 0, value: 0.6, timestamp_ms: 0 },
        { key: 'test.r2', step: 0, value: 0.91, timestamp_ms: 0 },
        { key: 'val.r2', step: 0, value: 0.93, timestamp_ms: 0 },
      ],
    });
    const headline = deriveHeadlineMetric(detail, 'regression');
    expect(headline?.spec.key).toBe('r2');
    expect(headline?.scope).toBe('test');
    expect(headline?.value).toBe(0.91);
  });

  it('falls back to catalog order when the chosen metric is missing', () => {
    // Config wants r2, but the trainer only emitted MSE.
    const detail = makeDetail({
      metrics: [
        { key: 'test.mean_squared_error', step: 0, value: 0.6, timestamp_ms: 0 },
      ],
    });
    const headline = deriveHeadlineMetric(detail, 'regression');
    expect(headline?.spec.key).toBe('mean_squared_error');
    expect(headline?.scope).toBe('test');
  });

  it('prefers test over val for the same metric', () => {
    const detail = makeDetail({
      metrics: [
        { key: 'val.r2', step: 0, value: 0.95, timestamp_ms: 0 },
        { key: 'test.r2', step: 0, value: 0.85, timestamp_ms: 0 },
      ],
    });
    const headline = deriveHeadlineMetric(detail, 'regression');
    expect(headline?.scope).toBe('test');
    expect(headline?.value).toBe(0.85);
  });

  it('falls through to val when only val is present', () => {
    const detail = makeDetail({
      metrics: [{ key: 'val.r2', step: 0, value: 0.93, timestamp_ms: 0 }],
    });
    const headline = deriveHeadlineMetric(detail, 'regression');
    expect(headline?.scope).toBe('val');
    expect(headline?.value).toBe(0.93);
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveModelFiles
// ─────────────────────────────────────────────────────────────────

describe('deriveModelFiles', () => {
  const makeArtifact = (kind: any, name: string, sizeBytes: number | null = 1024) => ({
    id: `a-${name}`,
    name,
    uri: `https://test/${name}`,
    hash: null,
    size_bytes: sizeBytes,
    content_type: kind === 'model' ? 'application/octet-stream' : 'application/json',
    artifact_kind: kind,
    created_at: '2026-05-26T18:05:00Z',
  });

  it('keeps only file-bearing artifact kinds (drops logs / plots)', () => {
    const detail = makeDetail({
      artifacts: [
        makeArtifact('model',              'model.bin'),
        makeArtifact('metrics',            'metrics.json'),
        makeArtifact('leaderboard',        'leaderboard.json'),
        makeArtifact('feature_importance', 'feature_importance.json'),
        makeArtifact('log',                'training.log'),     // dropped
        makeArtifact('plot',               'roc.png'),          // dropped
        makeArtifact('other',              'misc.bin'),         // dropped
      ],
    });
    const files = deriveModelFiles(detail);
    const names = files.map((f) => f.name);
    expect(names).toEqual([
      'model.bin',
      'metrics.json',
      'leaderboard.json',
      'feature_importance.json',
    ]);
  });

  it('orders files: model first, JSON sidecars in canonical order', () => {
    const detail = makeDetail({
      artifacts: [
        // Insertion order shuffled to verify sort works.
        makeArtifact('feature_importance', 'fi.json'),
        makeArtifact('leaderboard', 'lb.json'),
        makeArtifact('model', 'model.bin'),
        makeArtifact('metrics', 'metrics.json'),
      ],
    });
    const kinds = deriveModelFiles(detail).map((f) => f.kind);
    expect(kinds).toEqual(['model', 'metrics', 'leaderboard', 'feature_importance']);
  });

  it('returns an empty list when no qualifying artifacts exist yet', () => {
    expect(deriveModelFiles(makeDetail())).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────
// formatFileSize
// ─────────────────────────────────────────────────────────────────

describe('formatFileSize', () => {
  it.each([
    [null, '—'],
    [undefined, '—'],
    [NaN, '—'],
    [0, '0 B'],
    [512, '512 B'],
    [1024, '1.0 KB'],
    [268 * 1024, '268.0 KB'],
    [3.6 * 1024, '3.6 KB'],
    [5 * 1024 * 1024, '5.0 MB'],
    [2 * 1024 * 1024 * 1024, '2.00 GB'],
  ])('formatFileSize(%s) === %s', (input, expected) => {
    expect(formatFileSize(input as number | null | undefined)).toBe(expected);
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveModelApi
// ─────────────────────────────────────────────────────────────────

describe('deriveModelApi', () => {
  it('partitions columns into inputs (everything except target) and outputs (target → prediction)', () => {
    const api = deriveModelApi(makeDetail());
    expect(api).not.toBeNull();
    expect(api!.targetColumn).toBe('sales');
    expect(api!.inputs.map((c) => c.name)).toEqual(['units', 'region']);
    expect(api!.outputs.map((c) => c.name)).toEqual(['sales_prediction']);
    expect(api!.outputs[0].type).toBe('Double');
  });

  it('handles forecast purpose (reads forecastColumnMapping.target_col)', () => {
    const detail = makeDetail({
      run: {
        ...makeDetail().run,
        purpose: 'forecast',
        config: {
          purpose: 'forecast',
          forecastColumnMapping: { target_col: 'sales', timestamp_col: 'date' },
          forecastTrainingConfig: {},
        },
      },
      snapshot: {
        ...makeDetail().snapshot!,
        columns: [
          { name: 'date',  type: 'Timestamp', nullable: false },
          { name: 'sales', type: 'Double',    nullable: false },
        ],
      },
    });
    const api = deriveModelApi(detail);
    expect(api?.targetColumn).toBe('sales');
    expect(api?.inputs.map((c) => c.name)).toEqual(['date']);
  });

  it('falls back to a generic "prediction" output when target is missing from snapshot', () => {
    const detail = makeDetail({
      run: { ...makeDetail().run, config: { purpose: 'regression', tabularColumnMapping: {} } as any },
    });
    const api = deriveModelApi(detail);
    expect(api?.outputs[0].name).toBe('prediction');
    expect(api?.outputs[0].type).toBe('Double');
  });

  it('returns null when there is no snapshot', () => {
    const detail = makeDetail({ snapshot: null });
    expect(deriveModelApi(detail)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveCreatedFrom
// ─────────────────────────────────────────────────────────────────

describe('deriveCreatedFrom', () => {
  it('reports Model Studio + the snapshot dataset id when available', () => {
    const info = deriveCreatedFrom(makeDetail());
    expect(info.source.source).toBe('model_studio');
    expect(info.source.label).toBe('Model Studio');
    expect(info.inputDatasets).toEqual([
      { datasetId: 'ds-1', datasetName: null, datasetFileId: null, snapshotVersion: 3 },
    ]);
  });

  it('returns empty inputDatasets when snapshot is missing', () => {
    const info = deriveCreatedFrom(makeDetail({ snapshot: null }));
    expect(info.inputDatasets).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────
// deriveInferenceConfig
// ─────────────────────────────────────────────────────────────────

describe('deriveInferenceConfig', () => {
  it('uses TabularTrainer for regression + classification purposes', () => {
    expect(deriveInferenceConfig(makeDetail()).adapterClass).toBe('TabularTrainer');
    expect(deriveInferenceConfig(
      makeDetail({ run: { ...makeDetail().run, purpose: 'classification' } }),
    ).adapterClass).toBe('TabularTrainer');
  });

  it('uses TimeSeriesTrainer for forecast purpose', () => {
    const cfg = deriveInferenceConfig(
      makeDetail({ run: { ...makeDetail().run, purpose: 'forecast' } }),
    );
    expect(cfg.adapterClass).toBe('TimeSeriesTrainer');
  });

  it('surfaces engine_version from params when present', () => {
    const cfg = deriveInferenceConfig(makeDetail({
      params: [{ key: 'engine_version', value: '1.4.0', created_at: '' }],
    }));
    expect(cfg.adapterVersion).toBe('1.4.0');
  });

  it('falls back to em-dash when engine_version is missing', () => {
    expect(deriveInferenceConfig(makeDetail()).adapterVersion).toBe('—');
  });
});
