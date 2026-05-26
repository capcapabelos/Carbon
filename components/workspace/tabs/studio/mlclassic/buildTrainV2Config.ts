// components/workspace/tabs/studio/mlclassic/buildTrainV2Config.ts
//
// Adapter: wizard state → TrainV2Config wire shape.
//
// The wizard keeps its internal config objects in camelCase
// (`forecastHorizon`, `evaluationMetric`, ...) because that's the
// idiomatic shape for React state. The contract on the wire (mirror
// of the Pydantic models in services/ml-runner/app/contracts/train_v2.py)
// uses snake_case (`forecast_horizon`, `evaluation_metric`, ...).
//
// This mapper is the single bridge between the two. Every field listed
// in the wizard's *TrainingConfig* shapes maps 1:1 here. Adding a new
// option = three diffs: wizard shape + this mapper + contract Zod/Pydantic.

import type {
  ClassificationTrainingConfig as WizardClassification,
  ForecastTrainingConfig as WizardForecast,
  RegressionTrainingConfig as WizardRegression,
} from './TrainingConfigStep';
import type { ColumnMapping } from './TrainingDatasetCard';
import type { MLPurpose } from './mlPurposes';
import type { ResourceConfig as WizardResource } from './ResourceConfigStep';
import type {
  ClassificationTrainingConfig,
  ForecastColumnMapping,
  ForecastTrainingConfig,
  RegressionTrainingConfig,
  ResourceConfig,
  TabularColumnMapping,
  TrainV2Config,
} from '@/lib/ml/contracts/train-v2';

// ─────────────────────────────────────────────────────────────────
// Inputs — what the wizard currently has in scope at submit time.
// ─────────────────────────────────────────────────────────────────

export interface WizardSubmitState {
  purpose: MLPurpose;
  columnMapping: ColumnMapping;
  forecastConfig: WizardForecast;
  regressionConfig: WizardRegression;
  classificationConfig: WizardClassification;
  resourceConfig: WizardResource;
}

// ─────────────────────────────────────────────────────────────────
// Column mapping translators
// ─────────────────────────────────────────────────────────────────

function toForecastColumnMapping(mapping: ColumnMapping): ForecastColumnMapping {
  return {
    target_col: mapping.targetCol ?? '',
    timestamp_col: mapping.timestampCol ?? '',
    item_id_col: mapping.itemIdCol ?? null,
    known_covariates: mapping.knownCovariates ?? [],
    column_selection_mode: mapping.columnSelectionMode ?? 'include',
    column_selection: mapping.columnSelection ?? [],
  };
}

function toTabularColumnMapping(mapping: ColumnMapping): TabularColumnMapping {
  return {
    target_col: mapping.targetCol ?? '',
    excluded_from_training: mapping.excludedFromTraining ?? [],
    column_selection_mode: mapping.columnSelectionMode ?? 'include',
    column_selection: mapping.columnSelection ?? [],
  };
}

// ─────────────────────────────────────────────────────────────────
// Per-purpose training config translators (camelCase → snake_case)
// ─────────────────────────────────────────────────────────────────

function toForecastTrainingConfig(cfg: WizardForecast): ForecastTrainingConfig {
  return {
    forecast_horizon: cfg.forecastHorizon,
    evaluation_metric: cfg.evaluationMetric as ForecastTrainingConfig['evaluation_metric'],
    time_limit_seconds: cfg.timeLimitSeconds,
    training_preset: cfg.trainingPreset as ForecastTrainingConfig['training_preset'],
    quantile_levels: cfg.quantileLevels,
    resample_enabled: cfg.resampleEnabled,
    resample_config: {
      frequency_value: cfg.resampleConfig.frequencyValue,
      frequency_unit: cfg.resampleConfig.frequencyUnit as ForecastTrainingConfig['resample_config']['frequency_unit'],
      numeric_agg: cfg.resampleConfig.numericAgg as ForecastTrainingConfig['resample_config']['numeric_agg'],
      categorical_agg: cfg.resampleConfig.categoricalAgg as ForecastTrainingConfig['resample_config']['categorical_agg'],
    },
    missing_value_fill_strategy: cfg.missingValueFillStrategy as ForecastTrainingConfig['missing_value_fill_strategy'],
    enable_ensemble: cfg.enableEnsemble,
    excluded_model_types: cfg.excludedModelTypes as ForecastTrainingConfig['excluded_model_types'],
    enable_verbose_logging: cfg.enableVerboseLogging,
    backtesting_validation_windows: cfg.backtestingValidationWindows,
    backtesting_step_size: cfg.backtestingStepSize,
    backtesting_refit_frequency: cfg.backtestingRefitFrequency,
    max_allowed_duplicates_ratio: cfg.maxAllowedDuplicatesRatio,
    hyperparameters: cfg.hyperparameters,
    ensemble_hyperparameters: cfg.ensembleHyperparameters,
  };
}

function toRegressionTrainingConfig(cfg: WizardRegression): RegressionTrainingConfig {
  return {
    evaluation_metric: cfg.evaluationMetric as RegressionTrainingConfig['evaluation_metric'],
    training_preset: cfg.trainingPreset as RegressionTrainingConfig['training_preset'],
    training_time_limit_seconds: cfg.trainingTimeLimitSeconds,
    inference_time_limit_seconds: cfg.inferenceTimeLimitSeconds,
    excluded_model_types: cfg.excludedModelTypes as RegressionTrainingConfig['excluded_model_types'],
    prediction_column_name: cfg.predictionColumnName,
    refit_on_full_data: cfg.refitOnFullData,
    enable_verbose_logging: cfg.enableVerboseLogging,
    fit_weighted_ensemble: cfg.fitWeightedEnsemble,
    fit_last_ensemble_with_all_models: cfg.fitLastEnsembleWithAllModels,
    fit_additional_ensemble: cfg.fitAdditionalEnsemble,
    shap_explanations: cfg.shapExplanations,
    hyperparameters: cfg.hyperparameters,
  };
}

function toClassificationTrainingConfig(cfg: WizardClassification): ClassificationTrainingConfig {
  return {
    evaluation_metric: cfg.evaluationMetric as ClassificationTrainingConfig['evaluation_metric'],
    training_preset: cfg.trainingPreset as ClassificationTrainingConfig['training_preset'],
    training_time_limit_seconds: cfg.trainingTimeLimitSeconds,
    inference_time_limit_seconds: cfg.inferenceTimeLimitSeconds,
    excluded_model_types: cfg.excludedModelTypes as ClassificationTrainingConfig['excluded_model_types'],
    prediction_column_name: cfg.predictionColumnName,
    refit_on_full_data: cfg.refitOnFullData,
    predict_probabilities: cfg.predictProbabilities,
    enable_verbose_logging: cfg.enableVerboseLogging,
    fit_weighted_ensemble: cfg.fitWeightedEnsemble,
    fit_last_ensemble_with_all_models: cfg.fitLastEnsembleWithAllModels,
    fit_additional_ensemble: cfg.fitAdditionalEnsemble,
    shap_explanations: cfg.shapExplanations,
    hyperparameters: cfg.hyperparameters,
  };
}

function toResourceConfig(cfg: WizardResource): ResourceConfig {
  return {
    vcpu_cores: cfg.vcpuCores,
    memory_gb: cfg.memoryGb,
    enable_gpu: cfg.enableGpu,
  };
}

// ─────────────────────────────────────────────────────────────────
// Main mapper
// ─────────────────────────────────────────────────────────────────

/**
 * Build the wire-shape TrainV2Config from the wizard's current state.
 *
 * Purpose drives which mapping/training pair is populated; the
 * other two purpose-specific slots get `null` so Zod's
 * `_exactly_one_purpose_block` invariant holds on the receiving end.
 */
export function buildTrainV2Config(state: WizardSubmitState): TrainV2Config {
  const { purpose, columnMapping, resourceConfig } = state;

  if (purpose === 'forecast') {
    return {
      purpose: 'forecast',
      forecastColumnMapping: toForecastColumnMapping(columnMapping),
      tabularColumnMapping: null,
      forecastTrainingConfig: toForecastTrainingConfig(state.forecastConfig),
      regressionTrainingConfig: null,
      classificationTrainingConfig: null,
      resourceConfig: toResourceConfig(resourceConfig),
    };
  }
  if (purpose === 'regression') {
    return {
      purpose: 'regression',
      forecastColumnMapping: null,
      tabularColumnMapping: toTabularColumnMapping(columnMapping),
      forecastTrainingConfig: null,
      regressionTrainingConfig: toRegressionTrainingConfig(state.regressionConfig),
      classificationTrainingConfig: null,
      resourceConfig: toResourceConfig(resourceConfig),
    };
  }
  if (purpose === 'classification') {
    return {
      purpose: 'classification',
      forecastColumnMapping: null,
      tabularColumnMapping: toTabularColumnMapping(columnMapping),
      forecastTrainingConfig: null,
      regressionTrainingConfig: null,
      classificationTrainingConfig: toClassificationTrainingConfig(state.classificationConfig),
      resourceConfig: toResourceConfig(resourceConfig),
    };
  }
  // exhaustiveness guard
  const _exhaustive: never = purpose;
  throw new Error(`unsupported purpose: ${_exhaustive}`);
}
