// lib/ml/summary/wizard-capabilities.ts
//
// Renders, as Markdown lines, the exact set of knobs the wizard
// exposes to the user — scoped by purpose, with the CURRENT value
// read out of the run's config blob. The "Recommended Improvements"
// section of the AI summary leans on this so Claude can only suggest
// actions the operator can actually take.
//
// Source of truth for the catalog: lib/ml/contracts/train-v2.ts. When
// a knob is added/renamed there, mirror it here.
//
// Design choices:
//   1. Output is plain prose lines, not JSON. Claude reads prose more
//      reliably than nested JSON in the middle of a Markdown doc.
//   2. The "currently X" suffix on every line is what enables the
//      "from 7200 to 14400" pattern the user values — without it,
//      Claude would have to read two separate sections and join them.
//   3. We also emit an explicit "unavailable" list per purpose so
//      Claude does not suggest knobs that don't exist (e.g. class
//      weights for classification).

import type { Purpose } from '../contracts/train-v2';


export interface DatasetFeatureView {
  name: string;
  /** Normalised type per lib/ml/runner/python/column-types.ts —
   *  integer | number | string | boolean | timestamp. */
  type: string;
  nullable: boolean;
  isTarget: boolean;
  isExcluded: boolean;
}


export interface RawConfigBlob {
  /** Whole config object as persisted on ml_training_runs.config.
   *  Field names mirror the wizard's TrainV2Config — see contracts/
   *  train-v2.ts. Treated as `unknown` because legacy rows may carry
   *  partial / older shapes. */
  [key: string]: unknown;
}


// ──────────────────────────────────────────────────────────────────
// Tabular preset / metric / model catalogs — mirror the Zod enums
// ──────────────────────────────────────────────────────────────────


const TABULAR_PRESETS = [
  'best_quality', 'high_quality', 'good_quality', 'medium_quality',
  'optimize_for_deployment', 'interpretable', 'ignore_text',
] as const;

const TABULAR_MODELS = [
  'GBM', 'CAT', 'XGB', 'RF', 'XT', 'KNN', 'LR',
  'NN_TORCH', 'FASTAI', 'FT_TRANSFORMER',
] as const;

const REGRESSION_METRICS = [
  'mean_squared_error', 'root_mean_squared_error', 'mean_absolute_error',
  'mean_absolute_percentage_error', 'symmetric_mean_absolute_percentage_error',
  'median_absolute_error', 'r2', 'pearsonr', 'spearmanr',
] as const;

const CLASSIFICATION_METRICS = [
  'balanced_accuracy', 'accuracy', 'f1', 'f1_macro', 'f1_micro', 'f1_weighted',
  'log_loss', 'roc_auc', 'roc_auc_ovr_macro', 'precision', 'recall',
  'matthews_corrcoef',
] as const;

const FORECAST_METRICS = [
  'MASE', 'MAPE', 'sMAPE', 'WAPE', 'MSE', 'RMSE', 'RMSSE', 'MQL', 'WQL', 'SQL',
] as const;

const FORECAST_PRESETS = [
  'fast_training', 'medium_quality', 'high_quality', 'best_quality',
] as const;

const FORECAST_MISSING_FILL = [
  'forward_fill', 'backward_fill', 'mean', 'median', 'zero', 'constant',
] as const;

const FORECAST_MODELS = [
  'ADIDA', 'AutoARIMA', 'AutoCES', 'AutoETS', 'Average', 'Chronos',
  'CrostonClassic', 'CrostonOptimized', 'CrostonSBA', 'DeepAR',
  'DirectTabular', 'DLinear', 'DynamicOptimizedTheta', 'ETS', 'IMAPA',
  'Naive', 'NPTS', 'PatchTST', 'RecursiveTabular', 'SeasonalAverage',
  'SeasonalNaive', 'SimpleFeedForward', 'TFT', 'Theta', 'TiDE',
  'WaveNet', 'Zero',
] as const;


// ──────────────────────────────────────────────────────────────────
// Public renderers
// ──────────────────────────────────────────────────────────────────


/** Markdown lines for the "Wizard knobs available" section of the
 *  user prompt. Order: training tab knobs first (the user sees these
 *  daily), advanced tab next, resource config last. */
export function renderWizardKnobs(purpose: Purpose, config: RawConfigBlob): string[] {
  switch (purpose) {
    case 'regression':     return renderTabularKnobs(config, 'regression');
    case 'classification': return renderTabularKnobs(config, 'classification');
    case 'forecast':       return renderForecastKnobs(config);
  }
}


/** Lines listing the operations the wizard explicitly does NOT
 *  support. Tells Claude what to avoid suggesting. */
export function renderWizardUnavailable(purpose: Purpose): string[] {
  const lines: string[] = [];
  // Cross-purpose limits.
  lines.push('- per-feature engineering pipelines (one-hot, embeddings, scaling) — the trainer infers these automatically and does not expose tuning hooks');
  lines.push('- explicit train/val/test split ratios — handled internally by AutoGluon');
  lines.push('- per-column nullability or imputation strategy (tabular) — handled internally');

  if (purpose === 'classification') {
    lines.push('- class balancing weights or `sample_weight`');
    lines.push('- decision threshold tuning (use a probability-aware `evaluation_metric` instead)');
    lines.push('- stratification policy');
  }
  if (purpose === 'regression') {
    lines.push('- target transformations (log, Box-Cox) — emit a derived target column upstream instead');
  }
  if (purpose === 'forecast') {
    lines.push('- per-series weighting');
    lines.push('- per-series independent models — AutoGluon TimeSeries shares across series by design');
  }
  return lines;
}


/** Lines listing the dataset's columns grouped by normalised type.
 *  The target is called out separately; excluded columns are listed
 *  at the bottom so Claude can suggest "stop excluding X" instead of
 *  generic "use X". */
export function renderDatasetSchema(features: DatasetFeatureView[]): string[] {
  if (features.length === 0) return ['(dataset schema unavailable)'];

  const target = features.find((f) => f.isTarget) ?? null;
  const used = features.filter((f) => !f.isTarget && !f.isExcluded);
  const excluded = features.filter((f) => f.isExcluded && !f.isTarget);

  const lines: string[] = [];
  if (target) {
    lines.push(`- **Target column**: ${target.name} (${target.type}${target.nullable ? ', nullable' : ''})`);
  }

  // Group used features by type so Claude can identify clusters
  // ("textual fields", "numeric features", "geo coordinates") without
  // a hard-coded vocabulary.
  const grouped = new Map<string, DatasetFeatureView[]>();
  for (const f of used) {
    const bucket = grouped.get(f.type) ?? [];
    bucket.push(f);
    grouped.set(f.type, bucket);
  }
  for (const [type, cols] of grouped) {
    const names = cols.map((c) => c.name).join(', ');
    lines.push(`- **${type} columns used for training** (${cols.length}): ${names}`);
  }

  if (excluded.length > 0) {
    const names = excluded.map((c) => `${c.name} (${c.type})`).join(', ');
    lines.push(`- **Excluded from training by the user** (${excluded.length}): ${names}`);
  }

  return lines;
}


// ──────────────────────────────────────────────────────────────────
// Internal renderers — one per purpose
// ──────────────────────────────────────────────────────────────────


function renderTabularKnobs(
  config: RawConfigBlob,
  variant: 'regression' | 'classification',
): string[] {
  const block = readBlock(config, `${variant}TrainingConfig`);
  const mapping = readBlock(config, 'tabularColumnMapping');
  const resources = readBlock(config, 'resourceConfig');

  const metricOptions = variant === 'regression'
    ? REGRESSION_METRICS
    : CLASSIFICATION_METRICS;

  const lines: string[] = [];

  // Training tab
  lines.push(numericLine(
    'training_time_limit_seconds',
    block.training_time_limit_seconds,
    'wall-clock budget for AutoGluon — increasing it lets the search explore more configurations',
    'integer ≥ 1, or null to disable',
  ));
  lines.push(numericLine(
    'inference_time_limit_seconds',
    block.inference_time_limit_seconds,
    'soft cap on per-row predict latency at fit time — used to filter slow learners',
    'integer ≥ 1, or null for no cap',
  ));
  lines.push(enumLine(
    'training_preset',
    block.training_preset,
    TABULAR_PRESETS,
    'quality vs speed tradeoff — higher quality presets train longer for the same time_limit',
  ));
  lines.push(enumLine(
    'evaluation_metric',
    block.evaluation_metric,
    metricOptions,
    'primary metric optimised during fit — different metrics emphasise different error shapes',
  ));
  lines.push(listLine(
    'excluded_model_types',
    block.excluded_model_types,
    TABULAR_MODELS,
    'model families the user opted out of — removing items here re-admits them to the search',
  ));
  lines.push(boolLine(
    'refit_on_full_data',
    block.refit_on_full_data,
    'whether to refit the chosen model on train+val+test before saving',
  ));

  if (variant === 'classification') {
    lines.push(boolLine(
      'predict_probabilities',
      block.predict_probabilities,
      'whether the serving endpoint emits per-class probabilities alongside the predicted label',
    ));
  }

  // Advanced tab
  lines.push(boolLine(
    'fit_weighted_ensemble',
    block.fit_weighted_ensemble,
    'whether to fit the WeightedEnsemble L2 layer on top of base learners',
  ));
  lines.push(boolLine(
    'fit_last_ensemble_with_all_models',
    block.fit_last_ensemble_with_all_models,
    'whether the final ensemble pass includes every base learner instead of pruning',
  ));
  lines.push(boolLine(
    'fit_additional_ensemble',
    block.fit_additional_ensemble,
    'whether to fit a second ensemble pass that explores different model weights',
  ));
  lines.push(boolLine(
    'shap_explanations',
    block.shap_explanations,
    'emit a SHAP artifact so per-feature contributions can be inspected after the run',
  ));
  lines.push(textLine(
    'hyperparameters',
    block.hyperparameters,
    'raw AutoGluon hyperparameter override blob (JSON string) — power-user knob, default empty',
  ));

  // Column mapping
  lines.push(listLine(
    'tabularColumnMapping.excluded_from_training',
    mapping.excluded_from_training,
    null,
    'columns dropped from training entirely — removing one here re-admits it to the feature set',
  ));
  lines.push(enumLine(
    'tabularColumnMapping.column_selection_mode',
    mapping.column_selection_mode,
    ['include', 'exclude'] as const,
    'switches the column_selection list semantics between allow-list and deny-list',
  ));
  lines.push(listLine(
    'tabularColumnMapping.column_selection',
    mapping.column_selection,
    null,
    'columns covered by the column_selection_mode policy (allow-list when mode=include)',
  ));

  // Resources
  lines.push(numericLine(
    'resourceConfig.vcpu_cores',
    resources.vcpu_cores,
    'parallelism for fit — higher core counts speed up search but do not change final model quality',
    'integer 1-64',
  ));
  lines.push(numericLine(
    'resourceConfig.memory_gb',
    resources.memory_gb,
    'memory ceiling — raising it lets bigger ensembles fit without OOM',
    'integer 1-256',
  ));
  lines.push(boolLine(
    'resourceConfig.enable_gpu',
    resources.enable_gpu,
    'GPU toggle — only effective for NN_TORCH / FASTAI / FT_TRANSFORMER learners',
  ));

  return lines;
}


function renderForecastKnobs(config: RawConfigBlob): string[] {
  const block = readBlock(config, 'forecastTrainingConfig');
  const mapping = readBlock(config, 'forecastColumnMapping');
  const resources = readBlock(config, 'resourceConfig');

  const lines: string[] = [];

  // Training tab
  lines.push(numericLine(
    'forecast_horizon',
    block.forecast_horizon,
    'number of future steps to predict — driven by the business question, not by data',
    'integer ≥ 1',
  ));
  lines.push(enumLine(
    'evaluation_metric',
    block.evaluation_metric,
    FORECAST_METRICS,
    'primary forecast metric — scale-free options (MASE, sMAPE, WAPE) compare across series',
  ));
  lines.push(numericLine(
    'time_limit_seconds',
    block.time_limit_seconds,
    'wall-clock budget for AutoGluon TimeSeries — increasing it lets more model families train',
    'integer ≥ 1, or null to disable',
  ));
  lines.push(enumLine(
    'training_preset',
    block.training_preset,
    FORECAST_PRESETS,
    'quality vs speed tradeoff — higher quality presets unlock heavier learners (DeepAR, TFT)',
  ));
  lines.push(listLine(
    'quantile_levels',
    block.quantile_levels,
    null,
    'percentiles to emit as prediction intervals — empty means point forecast only',
  ));
  lines.push(boolLine(
    'resample_enabled',
    block.resample_enabled,
    'whether to regularise the time grid before fit (requires frequency_value + frequency_unit + agg)',
  ));
  lines.push(enumLine(
    'missing_value_fill_strategy',
    block.missing_value_fill_strategy,
    FORECAST_MISSING_FILL,
    'how to fill gaps inside each series',
  ));
  lines.push(boolLine(
    'enable_ensemble',
    block.enable_ensemble,
    'whether to fit the cross-model ensemble on top of base forecasters',
  ));
  lines.push(listLine(
    'excluded_model_types',
    block.excluded_model_types,
    FORECAST_MODELS,
    'model families the user opted out of — removing items here re-admits them to the search',
  ));

  // Advanced tab
  lines.push(numericLine(
    'backtesting_validation_windows',
    block.backtesting_validation_windows,
    'number of rolling-origin validation windows — more windows means more robust scoring at fit cost',
    'integer ≥ 1, or null for default',
  ));
  lines.push(numericLine(
    'backtesting_step_size',
    block.backtesting_step_size,
    'step between validation windows — null defaults to the forecast horizon',
    'integer ≥ 1, or null',
  ));
  lines.push(numericLine(
    'backtesting_refit_frequency',
    block.backtesting_refit_frequency,
    'how often the model refits across rolling windows',
    'integer ≥ 1, or null',
  ));

  // Column mapping
  lines.push(textLine(
    'forecastColumnMapping.timestamp_col',
    mapping.timestamp_col,
    'name of the timestamp column — fixed once the dataset is chosen',
  ));
  lines.push(textLine(
    'forecastColumnMapping.item_id_col',
    mapping.item_id_col,
    'column identifying each time series — null means a single series',
  ));
  lines.push(listLine(
    'forecastColumnMapping.known_covariates',
    mapping.known_covariates,
    null,
    'columns whose future values are known at predict time (holidays, scheduled price changes)',
  ));

  // Resources
  lines.push(numericLine(
    'resourceConfig.vcpu_cores',
    resources.vcpu_cores,
    'parallelism for fit',
    'integer 1-64',
  ));
  lines.push(numericLine(
    'resourceConfig.memory_gb',
    resources.memory_gb,
    'memory ceiling',
    'integer 1-256',
  ));
  lines.push(boolLine(
    'resourceConfig.enable_gpu',
    resources.enable_gpu,
    'GPU toggle — only effective for DeepAR / TFT / Chronos / WaveNet',
  ));

  return lines;
}


// ──────────────────────────────────────────────────────────────────
// Line builders — keep the rendered output uniform so Claude can
// parse "currently X" the same way for every knob.
// ──────────────────────────────────────────────────────────────────


function numericLine(
  name: string,
  value: unknown,
  description: string,
  domain: string,
): string {
  return `- **${name}** (${domain}, currently ${formatValue(value)}): ${description}`;
}


function enumLine(
  name: string,
  value: unknown,
  options: readonly string[],
  description: string,
): string {
  return `- **${name}** (one of: ${options.join(', ')}, currently ${formatValue(value)}): ${description}`;
}


function listLine(
  name: string,
  value: unknown,
  options: readonly string[] | null,
  description: string,
): string {
  const domain = options
    ? `subset of: ${options.join(', ')}`
    : 'list of strings';
  return `- **${name}** (${domain}, currently ${formatValue(value)}): ${description}`;
}


function boolLine(name: string, value: unknown, description: string): string {
  return `- **${name}** (boolean, currently ${formatValue(value)}): ${description}`;
}


function textLine(name: string, value: unknown, description: string): string {
  return `- **${name}** (currently ${formatValue(value)}): ${description}`;
}


function readBlock(config: RawConfigBlob, key: string): Record<string, unknown> {
  const v = config[key];
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}


function formatValue(value: unknown): string {
  if (value == null) return '(unset)';
  if (typeof value === 'string') {
    return value.length === 0 ? '(empty)' : value;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.length === 0 ? '[]' : `[${value.map(String).join(', ')}]`;
  }
  return JSON.stringify(value);
}
