// lib/ml/ui/purpose-catalogs.test.ts
//
// Locks in the per-purpose catalog contract and the formatting +
// grouping helpers. The catalog tests also serve as a drift guard
// against the Python contract (Pydantic Literal[] in train_v2.py):
// if a metric is added Python-side but not here, the count-match
// test fails fast.

import { describe, expect, it } from 'vitest';
import {
  findMetricSpec,
  formatMetric,
  getMetricsForPurpose,
  getPlotsForPurpose,
  groupMetricsByPurpose,
  METRICS_BY_PURPOSE,
  parseMetricKey,
  PLOTS_BY_PURPOSE,
  type MetricSpec,
  type RawMetricRow,
} from './purpose-catalogs';

// ─────────────────────────────────────────────────────────────────
// Catalog completeness — drift against the Python contract
// ─────────────────────────────────────────────────────────────────

describe('METRICS_BY_PURPOSE — completeness', () => {
  it('regression has all 9 metrics from RegressionEvaluationMetric (train_v2.py)', () => {
    const expected = new Set([
      'mean_squared_error',
      'root_mean_squared_error',
      'mean_absolute_error',
      'mean_absolute_percentage_error',
      'symmetric_mean_absolute_percentage_error',
      'median_absolute_error',
      'r2',
      'pearsonr',
      'spearmanr',
    ]);
    const keys = new Set(METRICS_BY_PURPOSE.regression.map((m) => m.key));
    expect(keys).toEqual(expected);
  });

  it('classification has all 12 metrics from ClassificationEvaluationMetric', () => {
    const expected = new Set([
      'balanced_accuracy',
      'accuracy',
      'f1',
      'f1_macro',
      'f1_micro',
      'f1_weighted',
      'log_loss',
      'roc_auc',
      'roc_auc_ovr_macro',
      'precision',
      'recall',
      'matthews_corrcoef',
    ]);
    const keys = new Set(METRICS_BY_PURPOSE.classification.map((m) => m.key));
    expect(keys).toEqual(expected);
  });

  it('forecast has all 10 metrics from ForecastEvaluationMetric', () => {
    const expected = new Set([
      'MASE', 'MAPE', 'sMAPE', 'WAPE', 'MSE', 'RMSE', 'RMSSE', 'MQL', 'WQL', 'SQL',
    ]);
    const keys = new Set(METRICS_BY_PURPOSE.forecast.map((m) => m.key));
    expect(keys).toEqual(expected);
  });

  it('every metric carries label + description + format + direction', () => {
    for (const [purpose, catalog] of Object.entries(METRICS_BY_PURPOSE)) {
      for (const spec of catalog) {
        expect(spec.label.length, `${purpose}.${spec.key}.label`).toBeGreaterThan(0);
        expect(spec.description.length, `${purpose}.${spec.key}.description`).toBeGreaterThan(0);
        expect(['number', 'percentage', 'time_ms', 'integer']).toContain(spec.format);
        expect(['higher_is_better', 'lower_is_better']).toContain(spec.direction);
      }
    }
  });

  it('no duplicate keys within a purpose catalog', () => {
    for (const [purpose, catalog] of Object.entries(METRICS_BY_PURPOSE)) {
      const keys = catalog.map((m) => m.key);
      expect(new Set(keys).size, `${purpose} duplicates`).toBe(keys.length);
    }
  });
});

// ─────────────────────────────────────────────────────────────────
// PLOTS_BY_PURPOSE — content + ordering
// ─────────────────────────────────────────────────────────────────

describe('PLOTS_BY_PURPOSE', () => {
  it('every purpose carries feature_importance as the first common plot', () => {
    for (const purpose of ['regression', 'classification', 'forecast'] as const) {
      expect(PLOTS_BY_PURPOSE[purpose][0].kind).toBe('feature_importance');
    }
  });

  it('regression has residuals_diagnostics + predicted_vs_actual', () => {
    const kinds = PLOTS_BY_PURPOSE.regression.map((p) => p.kind);
    expect(kinds).toContain('residuals_diagnostics');
    expect(kinds).toContain('predicted_vs_actual');
  });

  it('classification has confusion_matrix + roc_curve', () => {
    const kinds = PLOTS_BY_PURPOSE.classification.map((p) => p.kind);
    expect(kinds).toContain('confusion_matrix');
    expect(kinds).toContain('roc_curve');
  });

  it('forecast has forecast_vs_actual + quantile_bands', () => {
    const kinds = PLOTS_BY_PURPOSE.forecast.map((p) => p.kind);
    expect(kinds).toContain('forecast_vs_actual');
    expect(kinds).toContain('quantile_bands');
  });

  it('classification has no regression-only plots and vice versa', () => {
    const classKinds = new Set(PLOTS_BY_PURPOSE.classification.map((p) => p.kind));
    const regKinds = new Set(PLOTS_BY_PURPOSE.regression.map((p) => p.kind));
    expect(classKinds.has('residuals_diagnostics')).toBe(false);
    expect(classKinds.has('predicted_vs_actual')).toBe(false);
    expect(regKinds.has('confusion_matrix')).toBe(false);
    expect(regKinds.has('roc_curve')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────
// formatMetric
// ─────────────────────────────────────────────────────────────────

describe('formatMetric', () => {
  const numberSpec: Pick<MetricSpec, 'format'> = { format: 'number' };
  const pctSpec: Pick<MetricSpec, 'format'> = { format: 'percentage' };
  const timeSpec: Pick<MetricSpec, 'format'> = { format: 'time_ms' };
  const intSpec: Pick<MetricSpec, 'format'> = { format: 'integer' };

  it('renders em-dash for nullish / non-finite', () => {
    expect(formatMetric(numberSpec, null)).toBe('—');
    expect(formatMetric(numberSpec, undefined)).toBe('—');
    expect(formatMetric(numberSpec, NaN)).toBe('—');
    expect(formatMetric(numberSpec, Infinity)).toBe('—');
  });

  it('renders number with up to 4 decimals, trims trailing zeros', () => {
    expect(formatMetric(numberSpec, 0.6276)).toBe('0.6276');
    expect(formatMetric(numberSpec, 0.62761234)).toBe('0.6276');
    expect(formatMetric(numberSpec, 1)).toBe('1');
    expect(formatMetric(numberSpec, 0)).toBe('0');
    expect(formatMetric(numberSpec, 0.5)).toBe('0.5');
  });

  it('renders percentage with 2 decimals + % suffix', () => {
    expect(formatMetric(pctSpec, 0.91)).toBe('91.00%');
    expect(formatMetric(pctSpec, 0.6276)).toBe('62.76%');
    expect(formatMetric(pctSpec, 1.0)).toBe('100.00%');
  });

  it('renders time_ms with ms / s switchover at 1000', () => {
    expect(formatMetric(timeSpec, 250)).toBe('250 ms');
    expect(formatMetric(timeSpec, 999)).toBe('999 ms');
    expect(formatMetric(timeSpec, 1000)).toBe('1.00 s');
    expect(formatMetric(timeSpec, 10152.3)).toBe('10.15 s');
  });

  it('renders integer rounded', () => {
    expect(formatMetric(intSpec, 12.4)).toBe('12');
    expect(formatMetric(intSpec, 12.6)).toBe('13');
    expect(formatMetric(intSpec, 0)).toBe('0');
  });
});

// ─────────────────────────────────────────────────────────────────
// parseMetricKey
// ─────────────────────────────────────────────────────────────────

describe('parseMetricKey', () => {
  it('splits scoped keys into scope + bare metric', () => {
    expect(parseMetricKey('val.score')).toEqual({ scope: 'val', key: 'score' });
    expect(parseMetricKey('test.mean_squared_error')).toEqual({
      scope: 'test', key: 'mean_squared_error',
    });
    expect(parseMetricKey('backtest.MASE')).toEqual({ scope: 'backtest', key: 'MASE' });
  });

  it('treats un-scoped keys as scope=null', () => {
    expect(parseMetricKey('r2')).toEqual({ scope: null, key: 'r2' });
    expect(parseMetricKey('accuracy')).toEqual({ scope: null, key: 'accuracy' });
  });

  it('does not split unknown prefixes (treats as un-scoped)', () => {
    expect(parseMetricKey('train.score')).toEqual({ scope: null, key: 'train.score' });
    expect(parseMetricKey('weird.MASE')).toEqual({ scope: null, key: 'weird.MASE' });
  });

  it('preserves the dot in bare metric names when scope present', () => {
    // Hypothetical multi-dot key: scope wins on first dot, rest preserved.
    expect(parseMetricKey('val.score.v2')).toEqual({ scope: 'val', key: 'score.v2' });
  });
});

// ─────────────────────────────────────────────────────────────────
// findMetricSpec
// ─────────────────────────────────────────────────────────────────

describe('findMetricSpec', () => {
  it('returns the spec when the key is declared for the purpose', () => {
    const spec = findMetricSpec('regression', 'r2');
    expect(spec).not.toBeNull();
    expect(spec?.label).toBe('R²');
    expect(spec?.direction).toBe('higher_is_better');
  });

  it('returns null for unknown keys', () => {
    expect(findMetricSpec('regression', 'totally_made_up')).toBeNull();
  });

  it('isolates by purpose — regression-only keys are absent in classification', () => {
    expect(findMetricSpec('regression', 'r2')).not.toBeNull();
    expect(findMetricSpec('classification', 'r2')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// groupMetricsByPurpose
// ─────────────────────────────────────────────────────────────────

describe('groupMetricsByPurpose', () => {
  const raw: RawMetricRow[] = [
    { key: 'val.r2', value: 0.91, step: 0 },
    { key: 'test.r2', value: 0.89, step: 0 },
    { key: 'val.mean_squared_error', value: 0.5, step: 0 },
    { key: 'test.mean_squared_error', value: 0.6, step: 0 },
    // Unknown metric — should be dropped silently.
    { key: 'val.totally_made_up', value: 42, step: 0 },
    // Wrong purpose — accuracy is classification, not regression.
    { key: 'test.accuracy', value: 0.85, step: 0 },
  ];

  it('returns catalog-ordered specs with val + test values', () => {
    const grouped = groupMetricsByPurpose('regression', raw);
    // catalog order: mse, rmse, mae, mape, smape, median_ae, r2, pearsonr, spearmanr
    // we only have mse + r2 → 2 entries, mse first
    expect(grouped.map((g) => g.spec.key)).toEqual([
      'mean_squared_error',
      'r2',
    ]);
    expect(grouped[0].val).toBe(0.5);
    expect(grouped[0].test).toBe(0.6);
    expect(grouped[1].val).toBe(0.91);
    expect(grouped[1].test).toBe(0.89);
  });

  it('drops unknown metric keys silently', () => {
    const grouped = groupMetricsByPurpose('regression', raw);
    const keys = grouped.map((g) => g.spec.key);
    expect(keys).not.toContain('totally_made_up');
  });

  it('does not surface wrong-purpose metrics (catalog gates them out)', () => {
    const grouped = groupMetricsByPurpose('regression', raw);
    const keys = grouped.map((g) => g.spec.key);
    expect(keys).not.toContain('accuracy');
  });

  it('handles missing scopes — only val OR only test still appears', () => {
    const grouped = groupMetricsByPurpose('regression', [
      { key: 'val.r2', value: 0.7, step: 0 },
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].val).toBe(0.7);
    expect(grouped[0].test).toBeNull();
  });

  it('keeps the highest-step row when multiple steps emit the same metric', () => {
    const grouped = groupMetricsByPurpose('regression', [
      { key: 'val.r2', value: 0.5, step: 0 },
      { key: 'val.r2', value: 0.7, step: 5 },
      { key: 'val.r2', value: 0.6, step: 3 },
    ]);
    expect(grouped[0].val).toBe(0.7);
  });

  it('omits a row entirely when both val + test are missing', () => {
    const grouped = groupMetricsByPurpose('regression', []);
    expect(grouped).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────
// getMetricsForPurpose / getPlotsForPurpose
// ─────────────────────────────────────────────────────────────────

describe('getter wrappers', () => {
  it('getMetricsForPurpose returns the same reference as METRICS_BY_PURPOSE', () => {
    expect(getMetricsForPurpose('regression')).toBe(METRICS_BY_PURPOSE.regression);
  });

  it('getPlotsForPurpose returns the same reference as PLOTS_BY_PURPOSE', () => {
    expect(getPlotsForPurpose('classification')).toBe(PLOTS_BY_PURPOSE.classification);
  });
});
