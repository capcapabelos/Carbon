// lib/ml/ui/purpose-catalogs.ts
//
// Single source-of-truth for how the UI presents training results
// per purpose (regression / classification / forecast).
//
// Three exports:
//
//   METRICS_BY_PURPOSE — for every purpose, the ordered list of
//                        metric specs to render as cards on the
//                        Experiments → Metrics subtab.
//   PLOTS_BY_PURPOSE   — for every purpose, the ordered list of
//                        plot specs to render on the Experiments →
//                        Plots subtab.
//
// Plus helpers:
//   formatMetric(spec, value)   — number → display string per format
//   parseMetricKey(rawKey)      — "val.score" → { scope, key }
//   groupMetricsByPurpose(...)  — filter raw metric rows to the
//                                 ones the catalog declares for the
//                                 active purpose
//
// No React in this file. Phase 4.4 will pull it into card +
// chart components.
//
// Drift: every metric `key` here also exists as a Pydantic Literal in
// services/ml-runner/app/contracts/train_v2.py
// (RegressionEvaluationMetric / ClassificationEvaluationMetric /
// ForecastEvaluationMetric). If you add or rename here, mirror the
// change there and re-run `npm run check:ml-contracts`. The tests
// below also lock in the per-purpose count + key set so a
// catalog-side-only drift fails CI fast.

import type { Purpose } from '@/lib/ml/contracts/train-v2';

// ─────────────────────────────────────────────────────────────────────
// Metric specs
// ─────────────────────────────────────────────────────────────────────

/** How to render a metric value as a string. */
export type MetricFormat =
  | 'number'      // 4 significant decimals
  | 'percentage'  // value * 100, 2 decimals, trailing '%'
  | 'time_ms'    // millisecond duration with unit suffix
  | 'integer';   // round to nearest int

/** Direction of improvement — drives badge color / arrow in cards. */
export type MetricDirection = 'higher_is_better' | 'lower_is_better';

export interface MetricSpec {
  /** Wire key as emitted by the trainer (matches AutoGluon's metric name). */
  key: string;
  /** Short display label (≤ 24 chars). */
  label: string;
  /** Longer tooltip / hover hint. */
  description: string;
  format: MetricFormat;
  direction: MetricDirection;
  /** Optional inclusive bounds for sanity-checks and card normalisation. */
  range?: [number, number];
}

/**
 * Regression metrics — 9 entries.
 * Mirror of RegressionEvaluationMetric in
 * services/ml-runner/app/contracts/train_v2.py.
 */
const REGRESSION_METRICS: readonly MetricSpec[] = [
  {
    key: 'mean_squared_error',
    label: 'MSE',
    description: 'Mean squared error — average of squared residuals. Penalises large errors.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'root_mean_squared_error',
    label: 'RMSE',
    description: 'Root of MSE; same units as the target.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'mean_absolute_error',
    label: 'MAE',
    description: 'Mean absolute error — average absolute residual.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'mean_absolute_percentage_error',
    label: 'MAPE',
    description: 'Mean absolute percentage error. Undefined when actuals contain zero.',
    format: 'percentage',
    direction: 'lower_is_better',
  },
  {
    key: 'symmetric_mean_absolute_percentage_error',
    label: 'sMAPE',
    description: 'Symmetric MAPE — bounded in [0, 200%]. More stable around zero actuals.',
    format: 'percentage',
    direction: 'lower_is_better',
    range: [0, 2],
  },
  {
    key: 'median_absolute_error',
    label: 'Median AE',
    description: 'Median of absolute residuals. Robust to outliers.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'r2',
    label: 'R²',
    description: 'Coefficient of determination. 1 = perfect, 0 = no better than mean, < 0 = worse.',
    format: 'number',
    direction: 'higher_is_better',
    range: [-Infinity, 1],
  },
  {
    key: 'pearsonr',
    label: 'Pearson r',
    description: 'Linear correlation coefficient between predicted and actual.',
    format: 'number',
    direction: 'higher_is_better',
    range: [-1, 1],
  },
  {
    key: 'spearmanr',
    label: 'Spearman ρ',
    description: 'Rank-based correlation; robust to non-linear monotonic relationships.',
    format: 'number',
    direction: 'higher_is_better',
    range: [-1, 1],
  },
] as const;

/**
 * Classification metrics — 12 entries.
 * Mirror of ClassificationEvaluationMetric in train_v2.py.
 */
const CLASSIFICATION_METRICS: readonly MetricSpec[] = [
  {
    key: 'balanced_accuracy',
    label: 'Balanced acc.',
    description: 'Mean of recall across classes — handles imbalance.',
    format: 'percentage',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'accuracy',
    label: 'Accuracy',
    description: 'Fraction of correctly classified samples.',
    format: 'percentage',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'f1',
    label: 'F1',
    description: 'Harmonic mean of precision and recall (binary).',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'f1_macro',
    label: 'F1 (macro)',
    description: 'Unweighted mean of per-class F1 scores.',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'f1_micro',
    label: 'F1 (micro)',
    description: 'F1 computed globally across all samples.',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'f1_weighted',
    label: 'F1 (weighted)',
    description: 'F1 weighted by class support.',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'log_loss',
    label: 'Log loss',
    description: 'Cross-entropy loss between predicted probabilities and true labels.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'roc_auc',
    label: 'ROC AUC',
    description: 'Area under the ROC curve (binary).',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'roc_auc_ovr_macro',
    label: 'ROC AUC (OvR)',
    description: 'One-vs-rest ROC AUC, macro-averaged across classes.',
    format: 'number',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'precision',
    label: 'Precision',
    description: 'True positives / predicted positives (binary).',
    format: 'percentage',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'recall',
    label: 'Recall',
    description: 'True positives / actual positives (binary).',
    format: 'percentage',
    direction: 'higher_is_better',
    range: [0, 1],
  },
  {
    key: 'matthews_corrcoef',
    label: 'Matthews CC',
    description: 'Balanced quality measure — handles imbalance well, range [-1, 1].',
    format: 'number',
    direction: 'higher_is_better',
    range: [-1, 1],
  },
] as const;

/**
 * Forecast metrics — 10 entries.
 * Mirror of ForecastEvaluationMetric in train_v2.py (AutoGluon TimeSeries).
 */
const FORECAST_METRICS: readonly MetricSpec[] = [
  {
    key: 'MASE',
    label: 'MASE',
    description: 'Mean absolute scaled error — scale-free, compares to a naive seasonal forecast.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'MAPE',
    label: 'MAPE',
    description: 'Mean absolute percentage error.',
    format: 'percentage',
    direction: 'lower_is_better',
  },
  {
    key: 'sMAPE',
    label: 'sMAPE',
    description: 'Symmetric MAPE — bounded, well-behaved around zero.',
    format: 'percentage',
    direction: 'lower_is_better',
    range: [0, 2],
  },
  {
    key: 'WAPE',
    label: 'WAPE',
    description: 'Weighted absolute percentage error — sum of errors / sum of actuals.',
    format: 'percentage',
    direction: 'lower_is_better',
  },
  {
    key: 'MSE',
    label: 'MSE',
    description: 'Mean squared error.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'RMSE',
    label: 'RMSE',
    description: 'Root mean squared error.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'RMSSE',
    label: 'RMSSE',
    description: 'Root mean squared scaled error — scale-free analogue of RMSE.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'MQL',
    label: 'MQL',
    description: 'Mean quantile loss — average pinball loss across quantile levels.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'WQL',
    label: 'WQL',
    description: 'Weighted quantile loss.',
    format: 'number',
    direction: 'lower_is_better',
  },
  {
    key: 'SQL',
    label: 'SQL',
    description: 'Scaled quantile loss.',
    format: 'number',
    direction: 'lower_is_better',
  },
] as const;

export const METRICS_BY_PURPOSE: Readonly<Record<Purpose, readonly MetricSpec[]>> = {
  regression: REGRESSION_METRICS,
  classification: CLASSIFICATION_METRICS,
  forecast: FORECAST_METRICS,
} as const;

// ─────────────────────────────────────────────────────────────────────
// Plot specs
// ─────────────────────────────────────────────────────────────────────

/**
 * Stable plot kinds the trainer can emit. Each one maps to a concrete
 * React component in Phase 4.4. Adding a kind = three diffs:
 *   1. add it here
 *   2. teach the trainer to emit it (Python side)
 *   3. add a component in components/.../PlotsSubtab/<Kind>.tsx
 */
export type PlotKind =
  | 'feature_importance'        // bar chart — common across purposes
  | 'model_ensemble'            // weighted ensemble composition
  | 'score_vs_fit_time'         // scatter — leaderboard-derived, all purposes
  | 'score_vs_latency'          // scatter — leaderboard-derived, all purposes
  | 'model_type_distribution'   // bar chart — leaderboard-derived, all purposes
  | 'overfitting_diagnostic'    // scatter — leaderboard-derived, all purposes
  | 'residuals_diagnostics'     // density + Q-Q plot — regression
  | 'predicted_vs_actual'       // scatter — regression
  | 'confusion_matrix'          // heatmap — classification
  | 'roc_curve'                 // line — classification (binary / OvR)
  | 'forecast_vs_actual'        // line — forecast
  | 'quantile_bands';           // shaded band — forecast (when quantile_levels set)

export interface PlotSpec {
  kind: PlotKind;
  /** Short display label for the plot card heading. */
  label: string;
  /** Longer tooltip / hover hint. */
  description: string;
  /**
   * Whether the trainer always produces this plot when the purpose
   * matches, or only under specific conditions. Phase 4.4 uses this
   * to decide whether to show a skeleton / hide the slot when the
   * artifact is missing.
   */
  availability: 'always' | 'optional';
}

const COMMON_PLOTS: readonly PlotSpec[] = [
  {
    kind: 'feature_importance',
    label: 'Feature importance',
    description: 'Average impact of each feature on model predictions.',
    availability: 'always',
  },
  {
    kind: 'model_ensemble',
    label: 'Model ensemble',
    description: 'Weights of constituent models in the final ensemble.',
    availability: 'optional',
  },
  {
    kind: 'score_vs_fit_time',
    label: 'Score vs fit time',
    description: 'Test score vs training time per model — identifies the Pareto frontier.',
    availability: 'always',
  },
  {
    kind: 'score_vs_latency',
    label: 'Score vs latency',
    description: 'Test score vs prediction latency — speed/accuracy tradeoff per model.',
    availability: 'always',
  },
  {
    kind: 'model_type_distribution',
    label: 'Model type distribution',
    description: 'Count of each model type trained (GBM, XGBoost, Neural Net, etc.).',
    availability: 'always',
  },
  {
    kind: 'overfitting_diagnostic',
    label: 'Overfitting diagnostic',
    description: 'Validation vs test score — points below the diagonal indicate overfitting.',
    availability: 'always',
  },
] as const;

const REGRESSION_PLOTS: readonly PlotSpec[] = [
  ...COMMON_PLOTS,
  {
    kind: 'residuals_diagnostics',
    label: 'Residuals diagnostics',
    description: 'Density and Q-Q plot of the residuals on the hold-out set.',
    availability: 'always',
  },
  {
    kind: 'predicted_vs_actual',
    label: 'Predicted vs actual',
    description: 'Scatter of predictions against true values.',
    availability: 'always',
  },
] as const;

const CLASSIFICATION_PLOTS: readonly PlotSpec[] = [
  ...COMMON_PLOTS,
  {
    kind: 'confusion_matrix',
    label: 'Confusion matrix',
    description: 'Predicted vs actual class counts.',
    availability: 'always',
  },
  {
    kind: 'roc_curve',
    label: 'ROC curve',
    description: 'True-positive vs false-positive rate. Binary or one-vs-rest.',
    availability: 'always',
  },
] as const;

const FORECAST_PLOTS: readonly PlotSpec[] = [
  ...COMMON_PLOTS,
  {
    kind: 'forecast_vs_actual',
    label: 'Forecast vs actual',
    description: 'Predicted series overlaid on actuals for the hold-out window.',
    availability: 'always',
  },
  {
    kind: 'quantile_bands',
    label: 'Quantile bands',
    description: 'Shaded prediction intervals at the configured quantile levels.',
    availability: 'optional',
  },
] as const;

export const PLOTS_BY_PURPOSE: Readonly<Record<Purpose, readonly PlotSpec[]>> = {
  regression: REGRESSION_PLOTS,
  classification: CLASSIFICATION_PLOTS,
  forecast: FORECAST_PLOTS,
} as const;

// ─────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────

/**
 * Format a numeric metric value for display.
 *
 * - `number`     → up to 4 significant decimals (`0.6276`)
 * - `percentage` → value × 100 with 2 decimals + '%' (`62.76%`)
 * - `time_ms`    → milliseconds + ' ms' (`10152 ms`); switches to
 *                  seconds with 2 decimals over 1000 ms (`10.15 s`)
 * - `integer`    → rounded (`12`)
 *
 * Nullish or non-finite values → `'—'` (em dash), the universal
 * "no data" placeholder used throughout the wizard UI.
 */
export function formatMetric(
  spec: Pick<MetricSpec, 'format'>,
  value: number | null | undefined,
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  switch (spec.format) {
    case 'integer':
      return String(Math.round(value));
    case 'percentage':
      return `${(value * 100).toFixed(2)}%`;
    case 'time_ms':
      return value >= 1000
        ? `${(value / 1000).toFixed(2)} s`
        : `${Math.round(value)} ms`;
    case 'number':
    default:
      // 4 significant figures, but cap trailing zeros.
      // 0.62761 → '0.6276'; 1234.5 → '1235'; 0.000012 → '0.0000'.
      return value.toFixed(4).replace(/\.?0+$/, '') || '0';
  }
}

export interface ParsedMetricKey {
  /** The split scope tag, if any. `null` for un-scoped keys. */
  scope: 'val' | 'test' | 'backtest' | null;
  /** The bare metric name (e.g. `r2`, `mean_squared_error`). */
  key: string;
}

/**
 * Split a `"val.score"` / `"test.mean_squared_error"` / un-scoped
 * `"r2"` key into its scope + bare metric.
 *
 * Recognised scopes: `val`, `test`, `backtest`. Anything else falls
 * through as the bare key with `scope=null`.
 */
export function parseMetricKey(rawKey: string): ParsedMetricKey {
  const dot = rawKey.indexOf('.');
  if (dot < 0) return { scope: null, key: rawKey };
  const head = rawKey.slice(0, dot);
  const tail = rawKey.slice(dot + 1);
  if (head === 'val' || head === 'test' || head === 'backtest') {
    return { scope: head, key: tail };
  }
  return { scope: null, key: rawKey };
}

/**
 * Get the catalog for a purpose. Convenience wrapper used by Phase 4.4
 * components that want the ordered list without indexing
 * METRICS_BY_PURPOSE directly.
 */
export function getMetricsForPurpose(purpose: Purpose): readonly MetricSpec[] {
  return METRICS_BY_PURPOSE[purpose];
}

export function getPlotsForPurpose(purpose: Purpose): readonly PlotSpec[] {
  return PLOTS_BY_PURPOSE[purpose];
}

/**
 * Find a metric spec by raw key (catalog lookup, no fallback).
 * Returns `null` when the key isn't declared for the purpose.
 */
export function findMetricSpec(
  purpose: Purpose,
  key: string,
): MetricSpec | null {
  return METRICS_BY_PURPOSE[purpose].find((m) => m.key === key) ?? null;
}

/**
 * Raw metric row as returned by GET /api/ml/runs/:runId. We re-export
 * a permissive shape here so this file stays decoupled from the
 * detail-types module (no cyclic imports).
 */
export interface RawMetricRow {
  key: string;
  value: number;
  step?: number;
  timestamp_ms?: number;
}

export interface GroupedMetric {
  /** The catalog spec — guaranteed to be declared for the purpose. */
  spec: MetricSpec;
  /** Score on the validation split (AutoGluon's internal val). */
  val: number | null;
  /** Score on the hold-out test split (when present). */
  test: number | null;
}

/**
 * Group raw `ml_run_metrics` rows by the catalog declared for the
 * active purpose. Drops any rows whose bare key isn't in the
 * catalog — Phase 4.4 cards iterate over the catalog order, not the
 * raw rows, so unknown keys would be invisible anyway.
 *
 * The returned list preserves catalog order so the cards always
 * render in the same sequence run-to-run.
 */
export function groupMetricsByPurpose(
  purpose: Purpose,
  rawMetrics: readonly RawMetricRow[],
): GroupedMetric[] {
  // Bucket the raw rows by (scope, bare_key) → latest value.
  // We keep the row with the highest `step` (or the latest by index
  // when step is missing), matching MLflow semantics.
  const buckets = new Map<string, RawMetricRow>();
  for (const row of rawMetrics) {
    const parsed = parseMetricKey(row.key);
    if (parsed.scope === 'val' || parsed.scope === 'test') {
      const bucketKey = `${parsed.scope}::${parsed.key}`;
      const incumbent = buckets.get(bucketKey);
      if (!incumbent || (row.step ?? 0) >= (incumbent.step ?? 0)) {
        buckets.set(bucketKey, row);
      }
    } else if (parsed.scope === null) {
      // Un-scoped metrics (legacy / MockRunner): treat as val
      const bucketKey = `val::${parsed.key}`;
      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, row);
      }
    }
  }

  const catalog = METRICS_BY_PURPOSE[purpose];
  const out: GroupedMetric[] = [];
  for (const spec of catalog) {
    const val = buckets.get(`val::${spec.key}`)?.value ?? null;
    const test = buckets.get(`test::${spec.key}`)?.value ?? null;
    if (val === null && test === null) continue;
    out.push({ spec, val, test });
  }
  return out;
}
