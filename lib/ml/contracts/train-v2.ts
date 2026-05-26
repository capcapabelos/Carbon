// lib/ml/contracts/train-v2.ts
//
// TrainRequest v2 — Node Trainer contract, TypeScript / Zod mirror.
//
// 1:1 with services/ml-runner/app/contracts/train_v2.py. The Python
// module is the source-of-truth at fit time (Pydantic validates what
// the runner ultimately consumes); this Zod schema is the source-of-
// truth at the API boundary (validates the wizard payload before it
// crosses the network).
//
// The drift validator scripts/check-ml-contracts.ts compares the two
// JSON Schemas and fails CI if they diverge.
//
// Catalog literals (metrics, presets, model types, frequency aliases)
// are kept identical to the wizard option lists in
// components/workspace/tabs/studio/mlclassic/TrainingConfigStep.tsx.
// When you add an option there, add it to BOTH this file AND
// train_v2.py — the drift check will remind you if you forget.

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────
// Contract version
// ─────────────────────────────────────────────────────────────────────

export const CONFIG_VERSION = 2 as const;

export const PurposeEnum = z.enum(['forecast', 'regression', 'classification']);
export type Purpose = z.infer<typeof PurposeEnum>;

// ─────────────────────────────────────────────────────────────────────
// Catalogs — closed enums mirroring the wizard option lists
// ─────────────────────────────────────────────────────────────────────

// Forecast (AutoGluon TimeSeries) ────────────────────────────────────
export const ForecastEvaluationMetricEnum = z.enum([
  'MASE', 'MAPE', 'sMAPE', 'WAPE', 'MSE', 'RMSE', 'RMSSE', 'MQL', 'WQL', 'SQL',
]);

export const ForecastTrainingPresetEnum = z.enum([
  'fast_training', 'medium_quality', 'high_quality', 'best_quality',
]);

export const ForecastMissingFillStrategyEnum = z.enum([
  'forward_fill', 'backward_fill', 'mean', 'median', 'zero', 'constant',
]);

// 19 frequency aliases — mirror TS_FREQUENCY_UNITS in the wizard.
export const ForecastFrequencyUnitEnum = z.enum([
  'auto', 'B', 'C', 'D', 'W', 'M', 'MS', 'BM', 'BMS',
  'Q', 'QS', 'BQ', 'BQS', 'Y', 'YS', 'BY', 'BYS', 'H', 'T', 'S',
]);

export const ForecastNumericAggEnum = z.enum(['mean', 'sum', 'median', 'min', 'max', 'first', 'last']);
export const ForecastCategoricalAggEnum = z.enum(['first', 'last', 'mode']);

// 27 AutoGluon TimeSeries model zoo entries — mirror TS_MODEL_TYPES.
export const ForecastModelTypeEnum = z.enum([
  'ADIDA', 'AutoARIMA', 'AutoCES', 'AutoETS', 'Average', 'Chronos',
  'CrostonClassic', 'CrostonOptimized', 'CrostonSBA', 'DeepAR',
  'DirectTabular', 'DLinear', 'DynamicOptimizedTheta', 'ETS', 'IMAPA',
  'Naive', 'NPTS', 'PatchTST', 'RecursiveTabular', 'SeasonalAverage',
  'SeasonalNaive', 'SimpleFeedForward', 'TFT', 'Theta', 'TiDE',
  'WaveNet', 'Zero',
]);

// Tabular (AutoGluon Tabular) — shared between regression + classification.
export const TabularPresetEnum = z.enum([
  'best_quality', 'high_quality', 'good_quality', 'medium_quality',
  'optimize_for_deployment', 'interpretable', 'ignore_text',
]);

export const TabularModelTypeEnum = z.enum([
  'GBM', 'CAT', 'XGB', 'RF', 'XT', 'KNN', 'LR',
  'NN_TORCH', 'FASTAI', 'FT_TRANSFORMER',
]);

// 9 regression metrics.
export const RegressionEvaluationMetricEnum = z.enum([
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

// 12 classification metrics.
export const ClassificationEvaluationMetricEnum = z.enum([
  'balanced_accuracy', 'accuracy', 'f1', 'f1_macro', 'f1_micro', 'f1_weighted',
  'log_loss', 'roc_auc', 'roc_auc_ovr_macro', 'precision', 'recall',
  'matthews_corrcoef',
]);

export const ColumnSelectionModeEnum = z.enum(['include', 'exclude']);

// ─────────────────────────────────────────────────────────────────────
// Shared atoms
// ─────────────────────────────────────────────────────────────────────

export const DatasetColumnSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  nullable: z.boolean().default(true),
});
export type DatasetColumn = z.infer<typeof DatasetColumnSchema>;

export const DatasetRefSchema = z.object({
  dataset_id: z.string().uuid(),
  snapshot_id: z.string().uuid(),
  download_url: z.string().min(1),
  schema: z.array(DatasetColumnSchema).min(1),
});
export type DatasetRef = z.infer<typeof DatasetRefSchema>;

// ─────────────────────────────────────────────────────────────────────
// Column mappings
// ─────────────────────────────────────────────────────────────────────

export const ForecastColumnMappingSchema = z.object({
  target_col: z.string().min(1),
  timestamp_col: z.string().min(1),
  item_id_col: z.string().nullable().default(null),
  known_covariates: z.array(z.string()).default([]),
  column_selection_mode: ColumnSelectionModeEnum.default('include'),
  column_selection: z.array(z.string()).default([]),
});
export type ForecastColumnMapping = z.infer<typeof ForecastColumnMappingSchema>;

export const TabularColumnMappingSchema = z.object({
  target_col: z.string().min(1),
  excluded_from_training: z.array(z.string()).default([]),
  column_selection_mode: ColumnSelectionModeEnum.default('include'),
  column_selection: z.array(z.string()).default([]),
});
export type TabularColumnMapping = z.infer<typeof TabularColumnMappingSchema>;

// ─────────────────────────────────────────────────────────────────────
// Resample config (forecast)
// ─────────────────────────────────────────────────────────────────────

export const ResampleConfigSchema = z.object({
  frequency_value: z.number().int().min(1).nullable().default(null),
  frequency_unit: ForecastFrequencyUnitEnum.nullable().default(null),
  numeric_agg: ForecastNumericAggEnum.nullable().default(null),
  categorical_agg: ForecastCategoricalAggEnum.nullable().default(null),
});
export type ResampleConfig = z.infer<typeof ResampleConfigSchema>;

// ─────────────────────────────────────────────────────────────────────
// Training configs
// ─────────────────────────────────────────────────────────────────────

export const ForecastTrainingConfigSchema = z.object({
  // Training tab
  forecast_horizon: z.number().int().min(1),
  evaluation_metric: ForecastEvaluationMetricEnum.default('MASE'),
  time_limit_seconds: z.number().int().min(1).nullable().default(7200),
  training_preset: ForecastTrainingPresetEnum.default('fast_training'),
  quantile_levels: z.array(z.number().gt(0).lt(1)).default([]),
  resample_enabled: z.boolean().default(false),
  resample_config: ResampleConfigSchema.default({
    frequency_value: null,
    frequency_unit: null,
    numeric_agg: null,
    categorical_agg: null,
  }),
  missing_value_fill_strategy: ForecastMissingFillStrategyEnum.nullable().default(null),
  enable_ensemble: z.boolean().default(true),
  excluded_model_types: z.array(ForecastModelTypeEnum).default([]),
  // Advanced tab
  enable_verbose_logging: z.boolean().default(false),
  backtesting_validation_windows: z.number().int().min(1).nullable().default(3),
  backtesting_step_size: z.number().int().min(1).nullable().default(null),
  backtesting_refit_frequency: z.number().int().min(1).nullable().default(null),
  max_allowed_duplicates_ratio: z.number().min(0).max(1).default(0.05),
  hyperparameters: z.string().default(''),
  ensemble_hyperparameters: z.string().default(''),
}).superRefine((cfg, ctx) => {
  if (!cfg.resample_enabled) return;
  const rc = cfg.resample_config;
  const missing: string[] = [];
  if (rc.frequency_value === null) missing.push('frequency_value');
  if (rc.frequency_unit === null) missing.push('frequency_unit');
  if (rc.numeric_agg === null) missing.push('numeric_agg');
  if (rc.categorical_agg === null) missing.push('categorical_agg');
  if (missing.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['resample_config'],
      message: `resample_enabled=true requires resample_config fields: ${missing.join(', ')}`,
    });
  }
});
export type ForecastTrainingConfig = z.infer<typeof ForecastTrainingConfigSchema>;

export const RegressionTrainingConfigSchema = z.object({
  // Training tab
  evaluation_metric: RegressionEvaluationMetricEnum.default('mean_squared_error'),
  training_preset: TabularPresetEnum.default('medium_quality'),
  training_time_limit_seconds: z.number().int().min(1).nullable().default(7200),
  inference_time_limit_seconds: z.number().int().min(1).nullable().default(null),
  excluded_model_types: z.array(TabularModelTypeEnum).default([]),
  prediction_column_name: z.string().default(''),
  refit_on_full_data: z.boolean().default(false),
  // Advanced tab
  enable_verbose_logging: z.boolean().default(false),
  fit_weighted_ensemble: z.boolean().default(true),
  fit_last_ensemble_with_all_models: z.boolean().default(true),
  fit_additional_ensemble: z.boolean().default(false),
  shap_explanations: z.boolean().default(false),
  hyperparameters: z.string().default(''),
});
export type RegressionTrainingConfig = z.infer<typeof RegressionTrainingConfigSchema>;

export const ClassificationTrainingConfigSchema = z.object({
  // Training tab
  evaluation_metric: ClassificationEvaluationMetricEnum.default('balanced_accuracy'),
  training_preset: TabularPresetEnum.default('medium_quality'),
  training_time_limit_seconds: z.number().int().min(1).nullable().default(7200),
  inference_time_limit_seconds: z.number().int().min(1).nullable().default(null),
  excluded_model_types: z.array(TabularModelTypeEnum).default([]),
  prediction_column_name: z.string().default(''),
  refit_on_full_data: z.boolean().default(false),
  predict_probabilities: z.boolean().default(false),
  // Advanced tab
  enable_verbose_logging: z.boolean().default(false),
  fit_weighted_ensemble: z.boolean().default(true),
  fit_last_ensemble_with_all_models: z.boolean().default(true),
  fit_additional_ensemble: z.boolean().default(false),
  shap_explanations: z.boolean().default(false),
  hyperparameters: z.string().default(''),
});
export type ClassificationTrainingConfig = z.infer<typeof ClassificationTrainingConfigSchema>;

// ─────────────────────────────────────────────────────────────────────
// Resources + artifact uploads
// ─────────────────────────────────────────────────────────────────────

export const ResourceConfigSchema = z.object({
  vcpu_cores: z.number().int().min(1).max(64).default(1),
  memory_gb: z.number().int().min(1).max(256).default(8),
  enable_gpu: z.boolean().default(false),
});
export type ResourceConfig = z.infer<typeof ResourceConfigSchema>;

export const ArtifactTargetSchema = z.object({
  signed_url: z.string().min(1),
  object_path: z.string().min(1),
  public_url: z.string().min(1),
});
export type ArtifactTarget = z.infer<typeof ArtifactTargetSchema>;

export const ArtifactUploadsV2Schema = z.object({
  model: ArtifactTargetSchema,
  metrics: ArtifactTargetSchema,
  leaderboard: ArtifactTargetSchema,
  feature_importance: ArtifactTargetSchema,
  shap: ArtifactTargetSchema.nullable().default(null),
  predictions: ArtifactTargetSchema.nullable().default(null),
});
export type ArtifactUploadsV2 = z.infer<typeof ArtifactUploadsV2Schema>;

// ─────────────────────────────────────────────────────────────────────
// Root — TrainRequestV2 with cross-field invariants
// ─────────────────────────────────────────────────────────────────────

export const TrainRequestV2Schema = z.object({
  config_version: z.literal(CONFIG_VERSION).default(CONFIG_VERSION),
  run_id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  purpose: PurposeEnum,
  dataset: DatasetRefSchema,
  forecast_column_mapping: ForecastColumnMappingSchema.nullable().default(null),
  tabular_column_mapping: TabularColumnMappingSchema.nullable().default(null),
  forecast_training_config: ForecastTrainingConfigSchema.nullable().default(null),
  regression_training_config: RegressionTrainingConfigSchema.nullable().default(null),
  classification_training_config: ClassificationTrainingConfigSchema.nullable().default(null),
  resource_config: ResourceConfigSchema.default({
    vcpu_cores: 1,
    memory_gb: 8,
    enable_gpu: false,
  }),
  artifact_uploads: ArtifactUploadsV2Schema,
  // (cross-field invariants below)
}).superRefine((req, ctx) => {
  // ── Invariant 1: purpose ↔ block consistency ──
  if (req.purpose === 'forecast') {
    if (!req.forecast_column_mapping || !req.forecast_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='forecast' requires forecast_column_mapping and forecast_training_config",
      });
    }
    if (req.tabular_column_mapping || req.regression_training_config || req.classification_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='forecast' must not carry tabular_column_mapping or regression/classification training configs",
      });
    }
  } else if (req.purpose === 'regression') {
    if (!req.tabular_column_mapping || !req.regression_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='regression' requires tabular_column_mapping and regression_training_config",
      });
    }
    if (req.forecast_column_mapping || req.forecast_training_config || req.classification_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='regression' must not carry forecast_* configs or classification_training_config",
      });
    }
  } else if (req.purpose === 'classification') {
    if (!req.tabular_column_mapping || !req.classification_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='classification' requires tabular_column_mapping and classification_training_config",
      });
    }
    if (req.forecast_column_mapping || req.forecast_training_config || req.regression_training_config) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='classification' must not carry forecast_* configs or regression_training_config",
      });
    }
  }

  // ── Invariant 2: target not in excluded / not duplicated as role ──
  if (req.tabular_column_mapping) {
    const tcm = req.tabular_column_mapping;
    if (tcm.excluded_from_training.includes(tcm.target_col)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tabular_column_mapping', 'excluded_from_training'],
        message: `target_col '${tcm.target_col}' cannot be in excluded_from_training`,
      });
    }
  }
  if (req.forecast_column_mapping) {
    const fcm = req.forecast_column_mapping;
    if (fcm.target_col === fcm.timestamp_col) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forecast_column_mapping', 'timestamp_col'],
        message: 'target_col and timestamp_col must be different columns',
      });
    }
    if (fcm.known_covariates.includes(fcm.target_col)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forecast_column_mapping', 'known_covariates'],
        message: `target_col '${fcm.target_col}' cannot be a known_covariate`,
      });
    }
  }

  // ── Invariant 3: SHAP upload required when shap_explanations=true ──
  const wantsShap =
    (req.regression_training_config?.shap_explanations ?? false) ||
    (req.classification_training_config?.shap_explanations ?? false);
  if (wantsShap && !req.artifact_uploads.shap) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['artifact_uploads', 'shap'],
      message: 'shap_explanations=true requires artifact_uploads.shap to be set',
    });
  }
});
export type TrainRequestV2 = z.infer<typeof TrainRequestV2Schema>;

// ─────────────────────────────────────────────────────────────────────
// TrainV2Config — wizard-facing subset of TrainRequestV2.
// Drops the 4 fields the orchestrator owns (run_id, workspace_id,
// dataset, artifact_uploads). The wizard ships this shape; the API
// + runner inflate it to a full TrainRequestV2.
// ─────────────────────────────────────────────────────────────────────

export const TrainV2ConfigSchema = z.object({
  purpose: PurposeEnum,
  forecastColumnMapping: ForecastColumnMappingSchema.nullable().default(null),
  tabularColumnMapping: TabularColumnMappingSchema.nullable().default(null),
  forecastTrainingConfig: ForecastTrainingConfigSchema.nullable().default(null),
  regressionTrainingConfig: RegressionTrainingConfigSchema.nullable().default(null),
  classificationTrainingConfig: ClassificationTrainingConfigSchema.nullable().default(null),
  resourceConfig: ResourceConfigSchema.default({
    vcpu_cores: 1,
    memory_gb: 8,
    enable_gpu: false,
  }),
}).superRefine((cfg, ctx) => {
  // Same one-of-three invariant as TrainRequestV2 — duplicated here
  // because the API receives TrainV2Config from the wizard before
  // the full TrainRequestV2 is assembled.
  if (cfg.purpose === 'forecast') {
    if (!cfg.forecastColumnMapping || !cfg.forecastTrainingConfig) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='forecast' requires forecastColumnMapping and forecastTrainingConfig",
      });
    }
  } else if (cfg.purpose === 'regression') {
    if (!cfg.tabularColumnMapping || !cfg.regressionTrainingConfig) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='regression' requires tabularColumnMapping and regressionTrainingConfig",
      });
    }
  } else if (cfg.purpose === 'classification') {
    if (!cfg.tabularColumnMapping || !cfg.classificationTrainingConfig) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "purpose='classification' requires tabularColumnMapping and classificationTrainingConfig",
      });
    }
  }
});
export type TrainV2Config = z.infer<typeof TrainV2ConfigSchema>;

// ─────────────────────────────────────────────────────────────────────
// SSE event payloads — /train/v2 streaming protocol
// Mirror of services/ml-runner/app/contracts/train_v2.py SSE schemas.
// Drift validator: scripts/check-ml-contracts.ts enforces parity.
// ─────────────────────────────────────────────────────────────────────

export const TrainV2PhaseEnum = z.enum([
  'claim', 'download', 'load', 'fit', 'leaderboard',
  'eval', 'shap', 'persist', 'upload',
]);
export type TrainV2Phase = z.infer<typeof TrainV2PhaseEnum>;

export const TrainV2ArtifactKindEnum = z.enum([
  'model', 'metrics', 'leaderboard',
  'feature_importance', 'shap', 'predictions',
]);
export type TrainV2ArtifactKind = z.infer<typeof TrainV2ArtifactKindEnum>;

export const TrainV2ProgressEventSchema = z.object({
  phase: TrainV2PhaseEnum,
  bytes_downloaded: z.number().int().min(0).nullable().default(null),
  bytes_total: z.number().int().min(0).nullable().default(null),
  rows_loaded: z.number().int().min(0).nullable().default(null),
  fit_stage: z.string().nullable().default(null),
  models_fitted: z.number().int().min(0).nullable().default(null),
  leaderboard_size: z.number().int().min(0).nullable().default(null),
  metric_scope: z.enum(['val', 'test']).nullable().default(null),
  metric_key: z.string().nullable().default(null),
  metric_value: z.number().nullable().default(null),
  artifact: TrainV2ArtifactKindEnum.nullable().default(null),
  bytes_uploaded: z.number().int().min(0).nullable().default(null),
  engine: z.string().nullable().default(null),
  engine_version: z.string().nullable().default(null),
});
export type TrainV2ProgressEvent = z.infer<typeof TrainV2ProgressEventSchema>;

export const TrainV2LeaderboardRowSchema = z.object({
  model: z.string(),
  score_val: z.number().nullable().default(null),
  score_test: z.number().nullable().default(null),
  pred_time_val: z.number().nullable().default(null),
  pred_time_test: z.number().nullable().default(null),
  fit_time: z.number().nullable().default(null),
  stack_level: z.number().int().nullable().default(null),
  can_infer: z.boolean().default(true),
});
export type TrainV2LeaderboardRow = z.infer<typeof TrainV2LeaderboardRowSchema>;

export const TrainV2DoneEventSchema = z.object({
  run_id: z.string().uuid(),
  purpose: PurposeEnum,
  engine: z.string(),
  engine_version: z.string(),
  best_model: z.string().nullable().default(null),
  model_uri: z.string(),
  metrics_uri: z.string(),
  leaderboard_uri: z.string(),
  feature_importance_uri: z.string().nullable().default(null),
  shap_uri: z.string().nullable().default(null),
  predictions_uri: z.string().nullable().default(null),
  metrics: z.record(z.string(), z.number()).default({}),
  leaderboard: z.array(TrainV2LeaderboardRowSchema).default([]),
  n_train: z.number().int().min(0).default(0),
  n_val: z.number().int().min(0).default(0),
  n_test: z.number().int().min(0).default(0),
  n_features: z.number().int().min(0).default(0),
  duration_ms: z.number().int().min(0).default(0),
});
export type TrainV2DoneEvent = z.infer<typeof TrainV2DoneEventSchema>;

export const TrainV2ErrorEventSchema = z.object({
  code: z.string(),
  message: z.string(),
});
export type TrainV2ErrorEvent = z.infer<typeof TrainV2ErrorEventSchema>;
