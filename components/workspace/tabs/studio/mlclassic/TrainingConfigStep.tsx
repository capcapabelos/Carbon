'use client';

import React, { useState } from 'react';
import type { MLPurpose } from './mlPurposes';
import { getPurpose } from './mlPurposes';
import {
  NumberInput,
  SingleSelect,
  MultiTagInput,
  MultiSelectChips,
  Checkbox,
  Toggle,
  TextInput,
  JsonEditor,
} from './wizardControls';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import s from './mlModelWizard.module.css';

// ═════════════════════════════════════════════════════════════════════
// AutoGluon TimeSeries — option catalogs (forecast purpose)
// Values match AutoGluon's accepted strings so the config maps 1:1 to
// `TimeSeriesPredictor.fit(...)` kwargs at the worker layer.
// ═════════════════════════════════════════════════════════════════════

const TS_EVALUATION_METRICS = [
  'MASE', 'MAPE', 'sMAPE', 'WAPE', 'MSE', 'RMSE', 'RMSSE', 'MQL', 'WQL', 'SQL',
];

const TS_TRAINING_PRESETS = [
  'fast_training', 'medium_quality', 'high_quality', 'best_quality',
];

const TS_NUMERIC_AGG_METHODS = ['mean', 'sum', 'median', 'min', 'max', 'first', 'last'];
const TS_CATEGORICAL_AGG_METHODS = ['first', 'last', 'mode'];

const TS_MISSING_FILL_STRATEGIES = [
  'forward_fill', 'backward_fill', 'mean', 'median', 'zero', 'constant',
];

// Pandas / AutoGluon frequency aliases for TimeSeries resampling.
const TS_FREQUENCY_UNITS: Array<{ value: string; label: string; description: string }> = [
  { value: 'auto', label: 'auto', description: 'Infer from data' },
  { value: 'B',    label: 'B',    description: 'Business day' },
  { value: 'C',    label: 'C',    description: 'Custom business day' },
  { value: 'D',    label: 'D',    description: 'Calendar day' },
  { value: 'W',    label: 'W',    description: 'Weekly' },
  { value: 'M',    label: 'M',    description: 'Month end' },
  { value: 'MS',   label: 'MS',   description: 'Month start' },
  { value: 'BM',   label: 'BM',   description: 'Business month end' },
  { value: 'BMS',  label: 'BMS',  description: 'Business month start' },
  { value: 'Q',    label: 'Q',    description: 'Quarter end' },
  { value: 'QS',   label: 'QS',   description: 'Quarter start' },
  { value: 'BQ',   label: 'BQ',   description: 'Business quarter end' },
  { value: 'BQS',  label: 'BQS',  description: 'Business quarter start' },
  { value: 'Y',    label: 'Y',    description: 'Year end' },
  { value: 'YS',   label: 'YS',   description: 'Year start' },
  { value: 'BY',   label: 'BY',   description: 'Business year end' },
  { value: 'BYS',  label: 'BYS',  description: 'Business year start' },
  { value: 'H',    label: 'H',    description: 'Hourly' },
  { value: 'T',    label: 'T',    description: 'Minute' },
  { value: 'S',    label: 'S',    description: 'Second' },
];

// AutoGluon TimeSeries model zoo
const TS_MODEL_TYPES = [
  'ADIDA', 'AutoARIMA', 'AutoCES', 'AutoETS', 'Average', 'Chronos',
  'CrostonClassic', 'CrostonOptimized', 'CrostonSBA', 'DeepAR',
  'DirectTabular', 'DLinear', 'DynamicOptimizedTheta', 'ETS', 'IMAPA',
  'Naive', 'NPTS', 'PatchTST', 'RecursiveTabular', 'SeasonalAverage',
  'SeasonalNaive', 'SimpleFeedForward', 'TFT', 'Theta', 'TiDE',
  'WaveNet', 'Zero',
];

// ═════════════════════════════════════════════════════════════════════
// AutoGluon Tabular — option catalogs (regression + classification)
// ═════════════════════════════════════════════════════════════════════

// Regression metrics — human label maps to AutoGluon's metric identifier.
// (Classification will get its own list when we wire that purpose.)
const TABULAR_REGRESSION_EVAL_METRICS: Array<{ value: string; label: string; description?: string }> = [
  { value: 'mean_squared_error',                      label: 'Mean squared error',                       description: 'MSE — average squared error' },
  { value: 'root_mean_squared_error',                 label: 'Root mean squared error',                  description: 'RMSE — sqrt(MSE), same units as target' },
  { value: 'mean_absolute_error',                     label: 'Mean absolute error',                      description: 'MAE — average absolute error' },
  { value: 'mean_absolute_percentage_error',          label: 'Mean absolute percentage error',           description: 'MAPE — percentage error' },
  { value: 'symmetric_mean_absolute_percentage_error', label: 'Symmetric mean absolute percentage error', description: 'sMAPE — symmetric MAPE' },
  { value: 'median_absolute_error',                   label: 'Median absolute error',                    description: 'Robust to outliers' },
  { value: 'r2',                                      label: 'R²',                                       description: 'Coefficient of determination' },
  { value: 'pearsonr',                                label: 'Pearson correlation',                      description: 'Linear correlation coefficient' },
  { value: 'spearmanr',                               label: 'Spearman correlation',                     description: 'Rank correlation coefficient' },
];

const TABULAR_PRESETS = [
  'best_quality',
  'high_quality',
  'good_quality',
  'medium_quality',
  'optimize_for_deployment',
  'interpretable',
  'ignore_text',
];

// Classification metrics — categorical (no MSE/MAE). Label maps to AutoGluon's
// metric identifier. Default `balanced_accuracy` mirrors Foundry's wizard.
const TABULAR_CLASSIFICATION_EVAL_METRICS: Array<{ value: string; label: string; description?: string }> = [
  { value: 'balanced_accuracy',  label: 'Balanced accuracy',                description: 'Mean recall across classes (handles imbalance)' },
  { value: 'accuracy',           label: 'Accuracy',                         description: 'Fraction of correct predictions' },
  { value: 'f1',                 label: 'F1',                               description: 'Harmonic mean of precision and recall (binary)' },
  { value: 'f1_macro',           label: 'F1 macro',                         description: 'Unweighted mean F1 across classes' },
  { value: 'f1_micro',           label: 'F1 micro',                         description: 'F1 computed globally over all samples' },
  { value: 'f1_weighted',        label: 'F1 weighted',                      description: 'F1 weighted by class support' },
  { value: 'log_loss',           label: 'Log loss',                         description: 'Cross-entropy loss (lower is better)' },
  { value: 'roc_auc',            label: 'ROC AUC',                          description: 'Area under ROC curve (binary)' },
  { value: 'roc_auc_ovr_macro',  label: 'ROC AUC (OvR macro)',              description: 'One-vs-rest, macro-averaged' },
  { value: 'precision',          label: 'Precision',                        description: 'True positives / predicted positives (binary)' },
  { value: 'recall',             label: 'Recall',                           description: 'True positives / actual positives (binary)' },
  { value: 'matthews_corrcoef',  label: 'Matthews correlation coefficient', description: 'Balanced quality (handles class imbalance)' },
];

// AutoGluon Tabular model identifiers — common subset.
const TABULAR_MODEL_TYPES = [
  'GBM',            // LightGBM
  'CAT',            // CatBoost
  'XGB',            // XGBoost
  'RF',             // Random Forest
  'XT',             // Extra Trees
  'KNN',            // K-Nearest Neighbors
  'LR',             // Linear / Logistic Regression
  'NN_TORCH',       // Neural Network (PyTorch)
  'FASTAI',         // Neural Network (FastAI)
  'FT_TRANSFORMER', // Tabular Transformer
];

// ═════════════════════════════════════════════════════════════════════
// State shapes
// ═════════════════════════════════════════════════════════════════════

export interface ResampleConfig {
  frequencyValue: number | null;
  frequencyUnit: string | null;
  numericAgg: string | null;
  categoricalAgg: string | null;
}

// ── Forecast ──
export interface ForecastTrainingConfig {
  // Training configuration tab
  forecastHorizon: number;
  evaluationMetric: string;
  timeLimitSeconds: number | null;
  trainingPreset: string;
  quantileLevels: number[];
  resampleEnabled: boolean;
  resampleConfig: ResampleConfig;
  missingValueFillStrategy: string | null;
  enableEnsemble: boolean;
  excludedModelTypes: string[];
  // Advanced settings tab
  enableVerboseLogging: boolean;
  backtestingValidationWindows: number | null;
  backtestingStepSize: number | null;
  backtestingRefitFrequency: number | null;
  maxAllowedDuplicatesRatio: number;
  hyperparameters: string;
  ensembleHyperparameters: string;
}

export const DEFAULT_FORECAST_CONFIG: ForecastTrainingConfig = {
  forecastHorizon: 5,
  evaluationMetric: 'MASE',
  timeLimitSeconds: 7200,
  trainingPreset: 'fast_training',
  quantileLevels: [],
  resampleEnabled: false,
  resampleConfig: { frequencyValue: null, frequencyUnit: null, numericAgg: null, categoricalAgg: null },
  missingValueFillStrategy: null,
  enableEnsemble: true,
  excludedModelTypes: [],
  enableVerboseLogging: false,
  backtestingValidationWindows: 3,
  backtestingStepSize: null,
  backtestingRefitFrequency: null,
  maxAllowedDuplicatesRatio: 0.05,
  hyperparameters: '',
  ensembleHyperparameters: '',
};

// ── Regression ──
export interface RegressionTrainingConfig {
  // Training configuration tab
  evaluationMetric: string;
  trainingPreset: string;
  trainingTimeLimitSeconds: number | null;
  inferenceTimeLimitSeconds: number | null;
  excludedModelTypes: string[];
  predictionColumnName: string;
  refitOnFullData: boolean;
  // Advanced settings tab
  enableVerboseLogging: boolean;
  fitWeightedEnsemble: boolean;
  fitLastEnsembleWithAllModels: boolean;
  fitAdditionalEnsemble: boolean;
  shapExplanations: boolean;
  hyperparameters: string;
}

export const DEFAULT_REGRESSION_CONFIG: RegressionTrainingConfig = {
  evaluationMetric: 'mean_squared_error',
  trainingPreset: 'medium_quality',
  trainingTimeLimitSeconds: 7200,
  inferenceTimeLimitSeconds: null,
  excludedModelTypes: [],
  predictionColumnName: '',
  refitOnFullData: false,
  // Advanced — defaults per Foundry capture
  enableVerboseLogging: false,
  fitWeightedEnsemble: true,
  fitLastEnsembleWithAllModels: true,
  fitAdditionalEnsemble: false,
  shapExplanations: false,
  hyperparameters: '',
};

// ── Classification ──
// Mirrors RegressionTrainingConfig (same 6 base tabular fields) plus
// `predictProbabilities` — classification-only output shape control.
// Advanced tab is structurally identical to regression's advanced tab
// (same Foundry shape) and shares the TabularAdvancedTabFields renderer.
export interface ClassificationTrainingConfig {
  // Training configuration tab
  evaluationMetric: string;
  trainingPreset: string;
  trainingTimeLimitSeconds: number | null;
  inferenceTimeLimitSeconds: number | null;
  excludedModelTypes: string[];
  predictionColumnName: string;
  refitOnFullData: boolean;
  predictProbabilities: boolean;
  // Advanced settings tab — same shape as regression
  enableVerboseLogging: boolean;
  fitWeightedEnsemble: boolean;
  fitLastEnsembleWithAllModels: boolean;
  fitAdditionalEnsemble: boolean;
  shapExplanations: boolean;
  hyperparameters: string;
}

export const DEFAULT_CLASSIFICATION_CONFIG: ClassificationTrainingConfig = {
  evaluationMetric: 'balanced_accuracy',
  trainingPreset: 'medium_quality',
  trainingTimeLimitSeconds: 7200,
  inferenceTimeLimitSeconds: null,
  excludedModelTypes: [],
  predictionColumnName: '',
  refitOnFullData: false,
  predictProbabilities: false,
  // Advanced — same shape & defaults as regression (mirrored from Foundry)
  enableVerboseLogging: false,
  fitWeightedEnsemble: true,
  fitLastEnsembleWithAllModels: true,
  fitAdditionalEnsemble: false,
  shapExplanations: false,
  hyperparameters: '',
};

// Shape constraint shared by tabular advanced renderers (regression + classification).
// Declared after the configs so it's clear it's a "structural extract", not an
// independent state shape — both purpose configs include all of these fields.
interface TabularAdvancedShape {
  enableVerboseLogging: boolean;
  fitWeightedEnsemble: boolean;
  fitLastEnsembleWithAllModels: boolean;
  fitAdditionalEnsemble: boolean;
  shapExplanations: boolean;
  hyperparameters: string;
}

// ═════════════════════════════════════════════════════════════════════
// Layout helpers
// ═════════════════════════════════════════════════════════════════════

function FieldRow({
  label, optional, helper, children,
}: {
  label: string;
  optional?: boolean;
  helper?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={s.fieldRow}>
      <div className={s.fieldRowLabel}>
        <div className={s.fieldRowLabelLine}>
          <span className={s.fieldRowLabelText}>{label}</span>
          {optional && <span className={s.fieldRowOptional}>(optional)</span>}
        </div>
        {helper && <p className={s.fieldRowHelper}>{helper}</p>}
      </div>
      <div className={s.fieldRowControl}>{children}</div>
    </div>
  );
}

function PurposeBanner({ purpose }: { purpose: MLPurpose }) {
  const def = getPurpose(purpose);
  return (
    <div className={s.purposeBanner}>
      <span className={s.purposeBannerIcon} style={{ background: def.bgColor, color: def.color }}>
        {def.icon}
      </span>
      <div className={s.purposeBannerTextGroup}>
        <span className={s.purposeBannerTitle}>{def.title}</span>
        <span className={s.purposeBannerDesc}>{def.description}</span>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// FORECAST — training tab
// ═════════════════════════════════════════════════════════════════════

function ForecastTrainingTabFields({
  config, setConfig,
}: {
  config: ForecastTrainingConfig;
  setConfig: (c: ForecastTrainingConfig) => void;
}) {
  const set = <K extends keyof ForecastTrainingConfig>(k: K, v: ForecastTrainingConfig[K]) =>
    setConfig({ ...config, [k]: v });
  const setResample = <K extends keyof ResampleConfig>(k: K, v: ResampleConfig[K]) =>
    setConfig({ ...config, resampleConfig: { ...config.resampleConfig, [k]: v } });
  const resampleDisabled = !config.resampleEnabled;

  return (
    <>
      <FieldRow label="Forecast horizon length" helper="Number of future time steps the model will predict.">
        <NumberInput value={config.forecastHorizon} onChange={(v) => set('forecastHorizon', v ?? 1)} min={1} />
      </FieldRow>

      <FieldRow label="Evaluation metric" helper="The metric to optimize for when selecting the best model.">
        <SingleSelect
          value={config.evaluationMetric}
          options={TS_EVALUATION_METRICS}
          onChange={(v) => set('evaluationMetric', v ?? 'MASE')}
        />
      </FieldRow>

      <FieldRow label="Time limit" optional helper="Maximum training time; If not set, runs until completion.">
        <NumberInput value={config.timeLimitSeconds} onChange={(v) => set('timeLimitSeconds', v)} suffix="seconds" min={1} />
      </FieldRow>

      <FieldRow label="Training presets" helper="Pre-built training presets.">
        <SingleSelect
          value={config.trainingPreset}
          options={TS_TRAINING_PRESETS}
          onChange={(v) => set('trainingPreset', v ?? 'fast_training')}
        />
      </FieldRow>

      <FieldRow label="Quantile levels" optional helper="Quantiles to predict on top of mean prediction.">
        <MultiTagInput<number>
          values={config.quantileLevels}
          parse={(raw) => { const n = parseFloat(raw); return Number.isFinite(n) ? n : null; }}
          validate={(n) => n > 0 && n < 1}
          format={(n) => n.toString()}
          onChange={(v) => set('quantileLevels', v)}
          placeholder="Enter values.."
        />
      </FieldRow>

      <FieldRow label="Resample options" optional helper="Options for resampling the time series to a regular frequency.">
        <div className={s.resampleConfigCard}>
          <div className={s.resampleConfigHeader}>
            <div className={s.resampleConfigHeaderText}>
              <span className={s.resampleConfigTitle}>ResampleConfig</span>
              <span className={s.resampleConfigDesc}>
                Configuration for resampling and aggregation of the raw time-series.
              </span>
            </div>
            <Toggle value={config.resampleEnabled} onChange={(v) => set('resampleEnabled', v)} />
          </div>
          <div className={`${s.resampleConfigBody} ${resampleDisabled ? s.resampleConfigBodyDisabled : ''}`}>
            <FieldRow
              label="Resampling frequency"
              helper={<>Frequency to resample irregular timeseries.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
            >
              <div className={s.inlineFreqRow}>
                <NumberInput
                  value={config.resampleConfig.frequencyValue}
                  onChange={(v) => setResample('frequencyValue', v)}
                  min={1}
                  placeholder="Enter value"
                  disabled={resampleDisabled}
                />
                <SingleSelect
                  value={config.resampleConfig.frequencyUnit}
                  options={TS_FREQUENCY_UNITS}
                  onChange={(v) => setResample('frequencyUnit', v)}
                  placeholder="Select an option"
                  disabled={resampleDisabled}
                  searchable
                  menuMinWidth={240}
                />
              </div>
            </FieldRow>

            <FieldRow label="Numeric aggregation method" helper="Aggregation method applied to numeric columns when resampling.">
              <SingleSelect
                value={config.resampleConfig.numericAgg}
                options={TS_NUMERIC_AGG_METHODS}
                onChange={(v) => setResample('numericAgg', v)}
                placeholder="Select a value"
                disabled={resampleDisabled}
              />
            </FieldRow>

            <FieldRow label="Categorical aggregation method" helper="Aggregation method applied to categorical columns when resampling.">
              <SingleSelect
                value={config.resampleConfig.categoricalAgg}
                options={TS_CATEGORICAL_AGG_METHODS}
                onChange={(v) => setResample('categoricalAgg', v)}
                placeholder="Select a value"
                disabled={resampleDisabled}
              />
            </FieldRow>
          </div>
        </div>
      </FieldRow>

      <FieldRow label="Missing value fill strategy" optional helper="How to fill missing target values before training. By default, NaNs are not filled and each model handles them independently.">
        <SingleSelect
          value={config.missingValueFillStrategy}
          options={TS_MISSING_FILL_STRATEGIES}
          onChange={(v) => set('missingValueFillStrategy', v)}
          placeholder="Select a value"
        />
      </FieldRow>

      <FieldRow label="Enable ensemble" helper="If enabled, a weighted ensemble of the best models will be fit.">
        <Checkbox checked={config.enableEnsemble} onChange={(v) => set('enableEnsemble', v)} label="Enable ensemble" />
      </FieldRow>

      <FieldRow
        label="Excluded model types"
        helper={<>Model type names to exclude from training.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <MultiSelectChips
          values={config.excludedModelTypes}
          options={TS_MODEL_TYPES}
          onChange={(v) => set('excludedModelTypes', v)}
          placeholder="Select values..."
        />
      </FieldRow>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════
// FORECAST — advanced tab
// ═════════════════════════════════════════════════════════════════════

function ForecastAdvancedTabFields({
  config, setConfig,
}: {
  config: ForecastTrainingConfig;
  setConfig: (c: ForecastTrainingConfig) => void;
}) {
  const set = <K extends keyof ForecastTrainingConfig>(k: K, v: ForecastTrainingConfig[K]) =>
    setConfig({ ...config, [k]: v });

  return (
    <>
      <FieldRow label="Enable verbose logging">
        <Checkbox checked={config.enableVerboseLogging} onChange={(v) => set('enableVerboseLogging', v)} label="Enable verbose logging" />
      </FieldRow>

      <FieldRow label="Backtesting validation windows" optional helper="Number of validation windows to use for selecting the best model. All metrics and plots will be reported on those validation windows.">
        <NumberInput value={config.backtestingValidationWindows} onChange={(v) => set('backtestingValidationWindows', v)} min={1} />
      </FieldRow>

      <FieldRow label="Backtesting step size" optional helper="Step size between consecutive validation windows. Defaults to prediction_length (forecast horizon).">
        <NumberInput value={config.backtestingStepSize} onChange={(v) => set('backtestingStepSize', v)} min={1} placeholder="Enter value" />
      </FieldRow>

      <FieldRow label="Backtesting refit frequency" optional helper="How often to retrain models across validation windows. Defaults to train once on the first (oldest) window and reuse the same model; 1 = retrain for every validation window (slower).">
        <NumberInput value={config.backtestingRefitFrequency} onChange={(v) => set('backtestingRefitFrequency', v)} min={1} placeholder="Enter value" />
      </FieldRow>

      <FieldRow label="Maximum Allowed Duplicates Ratio" helper="Maximum ratio [0..1] of duplicate rows allowed before the build fails. Duplicates are identified by matching timestamp and item_id. If exceeded, this likely indicates an incorrect item_id column was selected. Increase this value if your data naturally contains duplicates you want removed.">
        <NumberInput value={config.maxAllowedDuplicatesRatio} onChange={(v) => set('maxAllowedDuplicatesRatio', v ?? 0)} min={0} max={1} step={0.01} />
      </FieldRow>

      <FieldRow
        label="Hyperparameters"
        optional
        helper={<>Use with caution after reading the AutoGluon documentation. This field defines per-model hyperparameter overrides. When used only the models specified here will be trained (the excluded-models list is still respected). The values provided will override AutoGluon's defaults for those models, and while the chosen training preset remains active it will no longer set per-model hyperparameters or determine the list of models trained.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <JsonEditor value={config.hyperparameters} onChange={(v) => set('hyperparameters', v)} />
      </FieldRow>

      <FieldRow
        label="Ensemble Hyperparameters"
        optional
        helper={<>Use with caution after reading the AutoGluon documentation. Hyperparameters for ensemble models. Example: {'{"WeightedEnsemble": {"ensemble_size": 10}}'}.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <JsonEditor value={config.ensembleHyperparameters} onChange={(v) => set('ensembleHyperparameters', v)} />
      </FieldRow>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════
// REGRESSION — training tab
// ═════════════════════════════════════════════════════════════════════

function RegressionTrainingTabFields({
  config, setConfig,
}: {
  config: RegressionTrainingConfig;
  setConfig: (c: RegressionTrainingConfig) => void;
}) {
  const set = <K extends keyof RegressionTrainingConfig>(k: K, v: RegressionTrainingConfig[K]) =>
    setConfig({ ...config, [k]: v });

  return (
    <>
      <FieldRow label="Evaluation metric" helper="The metric to optimize for when selecting the best model.">
        <SingleSelect
          value={config.evaluationMetric}
          options={TABULAR_REGRESSION_EVAL_METRICS}
          onChange={(v) => set('evaluationMetric', v ?? 'mean_squared_error')}
          searchable
          menuMinWidth={320}
        />
      </FieldRow>

      <FieldRow label="Training presets" helper="Pre-built training presets.">
        <SingleSelect
          value={config.trainingPreset}
          options={TABULAR_PRESETS}
          onChange={(v) => set('trainingPreset', v ?? 'medium_quality')}
        />
      </FieldRow>

      {/* Full-width sub-card: Training & inference limits (no toggle, just a grouping) */}
      <div className={s.nestedCard}>
        <div className={s.nestedCardHeader}>
          <h4 className={s.nestedCardHeading}>Training and inference limits</h4>
        </div>
        <div className={s.nestedCardDivider} />
        <div className={s.nestedCardBody}>
          <FieldRow label="Training time limit" optional helper="Maximum training time; If not set, runs until completion.">
            <NumberInput
              value={config.trainingTimeLimitSeconds}
              onChange={(v) => set('trainingTimeLimitSeconds', v)}
              suffix="seconds"
              min={1}
            />
          </FieldRow>
          <FieldRow label="Inference time limit" optional helper="If set, models that take longer than limit will be skipped.">
            <NumberInput
              value={config.inferenceTimeLimitSeconds}
              onChange={(v) => set('inferenceTimeLimitSeconds', v)}
              suffix="seconds"
              min={1}
              placeholder="Enter value"
            />
          </FieldRow>
        </div>
      </div>

      <FieldRow
        label="Excluded model types"
        helper={<>Models to exclude from training.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <MultiSelectChips
          values={config.excludedModelTypes}
          options={TABULAR_MODEL_TYPES}
          onChange={(v) => set('excludedModelTypes', v)}
          placeholder="Select values..."
        />
      </FieldRow>

      <FieldRow label="Prediction column name" optional helper="Custom name for the prediction column. Defaults to the name of the selected target column.">
        <TextInput
          value={config.predictionColumnName}
          onChange={(v) => set('predictionColumnName', v)}
          placeholder="Enter value"
        />
      </FieldRow>

      <FieldRow label="Refit on full data" helper="After evaluation, refit the best model on the combined training and test data. This maximizes the data available for the final model but means the published model differs from the one used to compute evaluation metrics.">
        <Checkbox
          checked={config.refitOnFullData}
          onChange={(v) => set('refitOnFullData', v)}
          label="Refit on full data"
        />
      </FieldRow>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════
// CLASSIFICATION — training tab
// Same tabular base as regression (6 shared fields) + predictProbabilities.
// Eval metrics swapped for the categorical catalog (balanced_accuracy, …).
// ═════════════════════════════════════════════════════════════════════

function ClassificationTrainingTabFields({
  config, setConfig,
}: {
  config: ClassificationTrainingConfig;
  setConfig: (c: ClassificationTrainingConfig) => void;
}) {
  const set = <K extends keyof ClassificationTrainingConfig>(k: K, v: ClassificationTrainingConfig[K]) =>
    setConfig({ ...config, [k]: v });

  return (
    <>
      <FieldRow label="Evaluation metric" helper="The metric to optimize for when selecting the best model.">
        <SingleSelect
          value={config.evaluationMetric}
          options={TABULAR_CLASSIFICATION_EVAL_METRICS}
          onChange={(v) => set('evaluationMetric', v ?? 'balanced_accuracy')}
          searchable
          menuMinWidth={340}
        />
      </FieldRow>

      <FieldRow label="Training presets" helper="Pre-built training presets.">
        <SingleSelect
          value={config.trainingPreset}
          options={TABULAR_PRESETS}
          onChange={(v) => set('trainingPreset', v ?? 'medium_quality')}
        />
      </FieldRow>

      {/* Training & inference limits — same nested card as regression */}
      <div className={s.nestedCard}>
        <div className={s.nestedCardHeader}>
          <h4 className={s.nestedCardHeading}>Training and inference limits</h4>
        </div>
        <div className={s.nestedCardDivider} />
        <div className={s.nestedCardBody}>
          <FieldRow label="Training time limit" optional helper="Maximum training time; If not set, runs until completion.">
            <NumberInput
              value={config.trainingTimeLimitSeconds}
              onChange={(v) => set('trainingTimeLimitSeconds', v)}
              suffix="seconds"
              min={1}
            />
          </FieldRow>
          <FieldRow label="Inference time limit" optional helper="If set, models that take longer than limit will be skipped.">
            <NumberInput
              value={config.inferenceTimeLimitSeconds}
              onChange={(v) => set('inferenceTimeLimitSeconds', v)}
              suffix="seconds"
              min={1}
              placeholder="Enter value"
            />
          </FieldRow>
        </div>
      </div>

      <FieldRow
        label="Excluded model types"
        helper={<>Models to exclude from training.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <MultiSelectChips
          values={config.excludedModelTypes}
          options={TABULAR_MODEL_TYPES}
          onChange={(v) => set('excludedModelTypes', v)}
          placeholder="Select values..."
        />
      </FieldRow>

      <FieldRow label="Prediction column name" optional helper="Custom name for the prediction column. Defaults to the name of the selected target column.">
        <TextInput
          value={config.predictionColumnName}
          onChange={(v) => set('predictionColumnName', v)}
          placeholder="Enter value"
        />
      </FieldRow>

      <FieldRow label="Refit on full data" helper="After evaluation, refit the best model on the combined training and test data. This maximizes the data available for the final model but means the published model differs from the one used to compute evaluation metrics.">
        <Checkbox
          checked={config.refitOnFullData}
          onChange={(v) => set('refitOnFullData', v)}
          label="Refit on full data"
        />
      </FieldRow>

      {/* Classification-only output toggle */}
      <FieldRow
        label="Predict probabilities"
        helper={<>If set, the model will predict probabilities instead of class labels. Results in additional columns in the following format: {'{prediction_column_name}_proba_{class_label}'}</>}
      >
        <Checkbox
          checked={config.predictProbabilities}
          onChange={(v) => set('predictProbabilities', v)}
          label="Predict probabilities"
        />
      </FieldRow>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════
// TABULAR — advanced tab (shared between Regression and Classification).
// Both purpose configs satisfy TabularAdvancedShape so a single generic
// renderer keeps the JSX defined once.
// ═════════════════════════════════════════════════════════════════════

function TabularAdvancedTabFields<T extends TabularAdvancedShape>({
  config, setConfig,
}: {
  config: T;
  setConfig: (c: T) => void;
}) {
  const set = <K extends keyof TabularAdvancedShape>(k: K, v: TabularAdvancedShape[K]) =>
    setConfig({ ...config, [k]: v } as T);

  return (
    <>
      <FieldRow label="Enable verbose logging">
        <Checkbox
          checked={config.enableVerboseLogging}
          onChange={(v) => set('enableVerboseLogging', v)}
          label="Enable verbose logging"
        />
      </FieldRow>

      {/* Full-width sub-card: Stacking configuration (no toggle) */}
      <div className={s.nestedCard}>
        <div className={s.nestedCardHeader}>
          <h4 className={s.nestedCardHeading}>Stacking configuration</h4>
        </div>
        <div className={s.nestedCardDivider} />
        <div className={s.nestedCardBody}>
          <FieldRow
            label="Fit weighted ensemble"
            helper="If enabled, a weighted ensemble will be fit in each stack layer. A weighted ensemble will often be stronger than an individual model while being very fast to train."
          >
            <Checkbox
              checked={config.fitWeightedEnsemble}
              onChange={(v) => set('fitWeightedEnsemble', v)}
              label="Fit weighted ensemble"
            />
          </FieldRow>
          <FieldRow
            label="Fit last ensemble with all models"
            helper="If enabled, the final ensemble will use all the models that were trained to make predictions. Otherwise, only models from the last stack layer will be used."
          >
            <Checkbox
              checked={config.fitLastEnsembleWithAllModels}
              onChange={(v) => set('fitLastEnsembleWithAllModels', v)}
              label="Fit last ensemble with all models"
            />
          </FieldRow>
          <FieldRow
            label="Fit additional ensemble"
            helper="If enabled, an additional weighted ensemble model will be fit at the end of the training."
          >
            <Checkbox
              checked={config.fitAdditionalEnsemble}
              onChange={(v) => set('fitAdditionalEnsemble', v)}
              label="Fit additional ensemble"
            />
          </FieldRow>
        </div>
      </div>

      <FieldRow
        label="SHAP explanations"
        helper={<>Compute and publish SHAP (SHapley Additive exPlanations) plots after training. Computationally intensive and may take ~10 minutes with default compute resources.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <Checkbox
          checked={config.shapExplanations}
          onChange={(v) => set('shapExplanations', v)}
          label="SHAP explanations"
        />
      </FieldRow>

      <FieldRow
        label="Hyperparameters"
        optional
        helper={<>Use with caution after reading the AutoGluon documentation. This field defines per-model hyperparameter overrides. When used only the models specified here will be trained (the excluded-models list is still respected). The values provided will override AutoGluon's defaults for those models, and while the chosen training preset remains active it will no longer set per-model hyperparameters or determine the list of models trained.{' '}<a className={s.docLink} href="#" onClick={(e) => e.preventDefault()}>View documentation.</a></>}
      >
        <JsonEditor value={config.hyperparameters} onChange={(v) => set('hyperparameters', v)} />
      </FieldRow>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════
// MAIN
// ═════════════════════════════════════════════════════════════════════

interface Props {
  purpose: MLPurpose;
  forecastConfig: ForecastTrainingConfig;
  setForecastConfig: (c: ForecastTrainingConfig) => void;
  regressionConfig: RegressionTrainingConfig;
  setRegressionConfig: (c: RegressionTrainingConfig) => void;
  classificationConfig: ClassificationTrainingConfig;
  setClassificationConfig: (c: ClassificationTrainingConfig) => void;
}

export default function TrainingConfigStep({
  purpose,
  forecastConfig, setForecastConfig,
  regressionConfig, setRegressionConfig,
  classificationConfig, setClassificationConfig,
}: Props) {
  const [activeSubTab, setActiveSubTab] = useState<'training' | 'advanced'>('training');

  return (
    <>
      <PurposeBanner purpose={purpose} />

      <div className={s.subTabs}>
        <button
          type="button"
          className={`${s.subTab} ${activeSubTab === 'training' ? s.subTabActive : ''}`}
          onClick={() => setActiveSubTab('training')}
        >
          Training configuration
        </button>
        <button
          type="button"
          className={`${s.subTab} ${activeSubTab === 'advanced' ? s.subTabActive : ''}`}
          onClick={() => setActiveSubTab('advanced')}
          title="Advanced settings — use with caution. These options affect the underlying AutoGluon trainer."
        >
          Advanced settings
          <span className={s.subTabInfo}>i</span>
        </button>
      </div>

      <div className={wiz.wizCard}>
        <div className={s.trainingFields}>

          {purpose === 'forecast' && activeSubTab === 'training' && (
            <ForecastTrainingTabFields config={forecastConfig} setConfig={setForecastConfig} />
          )}
          {purpose === 'forecast' && activeSubTab === 'advanced' && (
            <ForecastAdvancedTabFields config={forecastConfig} setConfig={setForecastConfig} />
          )}

          {purpose === 'regression' && activeSubTab === 'training' && (
            <RegressionTrainingTabFields config={regressionConfig} setConfig={setRegressionConfig} />
          )}
          {purpose === 'regression' && activeSubTab === 'advanced' && (
            <TabularAdvancedTabFields config={regressionConfig} setConfig={setRegressionConfig} />
          )}

          {purpose === 'classification' && activeSubTab === 'training' && (
            <ClassificationTrainingTabFields config={classificationConfig} setConfig={setClassificationConfig} />
          )}
          {purpose === 'classification' && activeSubTab === 'advanced' && (
            <TabularAdvancedTabFields config={classificationConfig} setConfig={setClassificationConfig} />
          )}

        </div>
      </div>
    </>
  );
}
