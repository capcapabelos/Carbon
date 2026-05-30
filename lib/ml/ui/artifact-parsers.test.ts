// lib/ml/ui/artifact-parsers.test.ts

import { describe, expect, it } from 'vitest';
import {
  findArtifactByKind,
  parseFeatureImportanceArtifact,
  parseForecastPredictionsArtifact,
  parseLeaderboardArtifact,
  parseMetricsArtifact,
} from './artifact-parsers';

// ─────────────────────────────────────────────────────────────────
// parseMetricsArtifact
// ─────────────────────────────────────────────────────────────────

describe('parseMetricsArtifact', () => {
  it('parses a canonical pipeline_v2 payload', () => {
    const out = parseMetricsArtifact({
      val: { score: 0.95, r2: 0.93 },
      test: { score: 0.91, r2: 0.89 },
      n_train: 800,
      n_val: 100,
      n_test: 100,
      n_features: 12,
      best_model: 'WeightedEnsemble_L2',
      engine: 'autogluon-tabular',
      engine_version: '1.4.0',
      purpose: 'regression',
    });
    expect(out).toEqual({
      val: { score: 0.95, r2: 0.93 },
      test: { score: 0.91, r2: 0.89 },
      n_train: 800,
      n_val: 100,
      n_test: 100,
      n_features: 12,
      best_model: 'WeightedEnsemble_L2',
      engine: 'autogluon-tabular',
      engine_version: '1.4.0',
      purpose: 'regression',
    });
  });

  it('returns null for non-object input', () => {
    expect(parseMetricsArtifact(null)).toBeNull();
    expect(parseMetricsArtifact(undefined)).toBeNull();
    expect(parseMetricsArtifact('garbage')).toBeNull();
    expect(parseMetricsArtifact(42)).toBeNull();
  });

  it('drops non-finite metric values from val/test maps', () => {
    const out = parseMetricsArtifact({
      val: { score: 0.9, nan_score: NaN, inf_score: Infinity, str_score: 'oops' },
      test: { score: 0.85 },
    });
    expect(out?.val).toEqual({ score: 0.9 });
    expect(out?.test).toEqual({ score: 0.85 });
  });

  it('falls back to null for missing identity fields', () => {
    const out = parseMetricsArtifact({});
    expect(out?.best_model).toBeNull();
    expect(out?.engine).toBeNull();
    expect(out?.engine_version).toBeNull();
    expect(out?.purpose).toBeNull();
  });

  it('rejects an invalid purpose', () => {
    const out = parseMetricsArtifact({ purpose: 'something_else' });
    expect(out?.purpose).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// parseLeaderboardArtifact
// ─────────────────────────────────────────────────────────────────

describe('parseLeaderboardArtifact', () => {
  it('parses a list of leaderboard rows preserving order', () => {
    const out = parseLeaderboardArtifact([
      { model: 'GBM', score_val: 0.95, score_test: 0.93, fit_time: 1.0, stack_level: 1, can_infer: true },
      { model: 'XGB', score_val: 0.92, score_test: 0.91, fit_time: 2.0, stack_level: 1, can_infer: true },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].model).toBe('GBM');
    expect(out[1].model).toBe('XGB');
  });

  it('returns [] for non-array input', () => {
    expect(parseLeaderboardArtifact(null)).toEqual([]);
    expect(parseLeaderboardArtifact({})).toEqual([]);
    expect(parseLeaderboardArtifact('list')).toEqual([]);
  });

  it('drops entries without a model name', () => {
    const out = parseLeaderboardArtifact([
      { model: 'OK' },
      { model: '' },           // empty string → drop
      { score_val: 0.9 },      // missing model → drop
      'garbage',               // non-object → drop
    ]);
    expect(out.map((r) => r.model)).toEqual(['OK']);
  });

  it('coerces missing numeric fields to null', () => {
    const out = parseLeaderboardArtifact([{ model: 'X' }]);
    expect(out[0]).toEqual({
      model: 'X',
      score_val: null,
      score_test: null,
      pred_time_val: null,
      pred_time_test: null,
      fit_time: null,
      stack_level: null,
      can_infer: true,
      ensemble_weight: null,
    });
  });

  it('parses ensemble_weight when present', () => {
    const out = parseLeaderboardArtifact([
      { model: 'WeightedEnsemble_L2', ensemble_weight: 0.42 },
    ]);
    expect(out[0].ensemble_weight).toBe(0.42);
  });

  it('defaults can_infer to true when the key is missing', () => {
    expect(parseLeaderboardArtifact([{ model: 'X' }])[0].can_infer).toBe(true);
    expect(parseLeaderboardArtifact([{ model: 'X', can_infer: false }])[0].can_infer).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────
// parseFeatureImportanceArtifact
// ─────────────────────────────────────────────────────────────────

describe('parseFeatureImportanceArtifact', () => {
  it('parses a dict into [feature, importance] entries', () => {
    const out = parseFeatureImportanceArtifact({
      hangar_name: 2.5,
      current_occupancy: 0.1,
      base_command: 0.05,
      has_crane: 0.02,
    });
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual({ feature: 'hangar_name', importance: 2.5 });
  });

  it('sorts by absolute importance descending', () => {
    const out = parseFeatureImportanceArtifact({
      small_positive: 0.1,
      large_negative: -1.5,
      medium_positive: 0.8,
    });
    expect(out.map((e) => e.feature)).toEqual([
      'large_negative', 'medium_positive', 'small_positive',
    ]);
  });

  it('caps to `limit` entries', () => {
    const big: Record<string, number> = {};
    for (let i = 0; i < 100; i++) big[`f${i}`] = 100 - i;
    expect(parseFeatureImportanceArtifact(big, 10)).toHaveLength(10);
    expect(parseFeatureImportanceArtifact(big)).toHaveLength(50); // default
  });

  it('drops non-numeric values silently', () => {
    const out = parseFeatureImportanceArtifact({
      good: 0.5,
      bad: 'string',
      nan: NaN,
      inf: Infinity,
    });
    expect(out.map((e) => e.feature)).toEqual(['good']);
  });

  it('returns [] for non-object input', () => {
    expect(parseFeatureImportanceArtifact(null)).toEqual([]);
    expect(parseFeatureImportanceArtifact([])).toEqual([]);
    expect(parseFeatureImportanceArtifact('x')).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────
// findArtifactByKind
// ─────────────────────────────────────────────────────────────────

describe('findArtifactByKind', () => {
  const artifacts = [
    { id: 'a1', artifact_kind: 'model' },
    { id: 'a2', artifact_kind: 'metrics' },
    { id: 'a3', artifact_kind: 'leaderboard' },
    { id: 'a4', artifact_kind: 'feature_importance' },
  ];

  it('returns the matching artifact id', () => {
    expect(findArtifactByKind(artifacts, 'leaderboard')).toBe('a3');
    expect(findArtifactByKind(artifacts, 'feature_importance')).toBe('a4');
  });

  it('returns null when the kind is absent', () => {
    expect(findArtifactByKind(artifacts, 'shap')).toBeNull();
  });

  it('returns the first match on duplicates', () => {
    const dup = [
      { id: 'first', artifact_kind: 'model' },
      { id: 'second', artifact_kind: 'model' },
    ];
    expect(findArtifactByKind(dup, 'model')).toBe('first');
  });
});


// ─────────────────────────────────────────────────────────────────
// parseForecastPredictionsArtifact
// ─────────────────────────────────────────────────────────────────

describe('parseForecastPredictionsArtifact', () => {
  it('parses a single-series payload with quantiles', () => {
    const out = parseForecastPredictionsArtifact({
      task: 'forecast',
      target_col: 'sales',
      timestamp_col: 'date',
      item_id_col: 'store_id',
      quantile_levels: [0.1, 0.5, 0.9],
      series: [{
        item_id: 'store_1',
        timestamps: ['2026-01-01', '2026-01-02'],
        y_true: [10, 12],
        y_pred: [11, 13],
        quantiles: {
          '0.1': [9, 10],
          '0.5': [11, 13],
          '0.9': [13, 16],
        },
      }],
    });
    expect(out).not.toBeNull();
    expect(out!.task).toBe('forecast');
    expect(out!.target_col).toBe('sales');
    expect(out!.series).toHaveLength(1);
    expect(out!.series[0].timestamps).toEqual(['2026-01-01', '2026-01-02']);
    expect(out!.series[0].quantiles['0.5']).toEqual([11, 13]);
  });

  it('rejects non-forecast task', () => {
    expect(parseForecastPredictionsArtifact({
      task: 'regression', target_col: 'x', series: [],
    })).toBeNull();
  });

  it('coerces missing numeric values to null inside arrays', () => {
    const out = parseForecastPredictionsArtifact({
      task: 'forecast',
      target_col: 'y',
      series: [{
        item_id: 's1',
        timestamps: ['t0', 't1', 't2'],
        y_true: [1, null, 3],
        y_pred: [1.1, 'bad', 2.9],
      }],
    });
    expect(out).not.toBeNull();
    expect(out!.series[0].y_true).toEqual([1, null, 3]);
    expect(out!.series[0].y_pred).toEqual([1.1, null, 2.9]);
  });

  it('skips series with empty timestamps', () => {
    const out = parseForecastPredictionsArtifact({
      task: 'forecast',
      target_col: 'y',
      series: [
        { item_id: 'a', timestamps: [], y_true: [], y_pred: [] },
        { item_id: 'b', timestamps: ['t0'], y_true: [1], y_pred: [1] },
      ],
    });
    expect(out!.series).toHaveLength(1);
    expect(out!.series[0].item_id).toBe('b');
  });

  it('handles missing quantile_levels gracefully', () => {
    const out = parseForecastPredictionsArtifact({
      task: 'forecast',
      target_col: 'y',
      series: [{
        item_id: 's1', timestamps: ['t0'], y_true: [1], y_pred: [1], quantiles: {},
      }],
    });
    expect(out!.quantile_levels).toBeNull();
    expect(out!.series[0].quantiles).toEqual({});
  });
});
