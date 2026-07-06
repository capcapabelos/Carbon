'use client';

import React, { useState, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { PURPOSES, getPurpose, type MLPurpose } from './mlPurposes';
import type { CreatedMLModel } from './CreateMLModelModal';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import { type BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import WarehousePickerModal, { type WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';
import TrainingDatasetCard, { DEFAULT_COLUMN_MAPPING, type ColumnMapping } from './TrainingDatasetCard';
import TrainingConfigStep, {
  DEFAULT_FORECAST_CONFIG,
  DEFAULT_REGRESSION_CONFIG,
  DEFAULT_CLASSIFICATION_CONFIG,
  type ForecastTrainingConfig,
  type RegressionTrainingConfig,
  type ClassificationTrainingConfig,
} from './TrainingConfigStep';
import ResourceConfigStep, {
  DEFAULT_RESOURCE_CONFIG,
  type ResourceConfig,
} from './ResourceConfigStep';
import ReviewConfigModal from './ReviewConfigModal';
import type { TrainingRun } from './MLModelOverview';
import { PopoverMenu } from './wizardPopover';
import { buildTrainV2Config } from './buildTrainV2Config';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import s from './mlModelWizard.module.css';

type Step = 'inputs' | 'training' | 'resource';

const STEPS: Array<{ id: Step; label: string; number: number }> = [
  { id: 'inputs', label: 'Inputs', number: 1 },
  { id: 'training', label: 'Training configuration', number: 2 },
  { id: 'resource', label: 'Resource configuration', number: 3 },
];

interface Props {
  userId: string;
  model: CreatedMLModel;
  onDiscard: () => void;
  /** Called after the user confirms the review modal — the wizard has
   *  persisted a new ml_model_configurations row server-side. The parent
   *  swaps back to the overview where the blue button can now start a
   *  run using the newly-saved version. */
  onConfigurationSaved?: (info: { version: number; name: string }) => void;
  /** Existing configuration version names (most-recent-first). Forwarded
   *  to the review modal so it can pre-fill a unique suggestion + block
   *  duplicates inline. */
  existingVersionNames?: string[];
  /** Latest saved configuration for this model — used to hydrate the
   *  wizard form. Pass null when there's no saved config yet. */
  initialConfig?: Record<string, any> | null;
  /** Pre-selected training dataset for a fresh wizard (no saved config yet) —
   *  e.g. the Pipelines "Train in Training Studio" action. `initialConfig`
   *  still wins when editing an existing configuration. */
  initialTrainingDataset?: BrowsedItem | null;
}

function Chevron({ up }: { up: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'rotate(180deg)' : undefined, transition: 'transform .15s ease', color: 'var(--ws-text-tertiary)' }}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

// Re-hydrate a ColumnMapping view-model from a saved TrainV2Config blob.
// Mirrors the inverse of buildTrainV2Config; falls back to DEFAULT when
// the blob doesn't carry the matching shape (e.g. cross-purpose edits).
function deriveColumnMappingFromConfig(
  cfg: Record<string, any> | null | undefined,
  purpose: MLPurpose,
): ColumnMapping {
  if (!cfg) return DEFAULT_COLUMN_MAPPING;
  if (purpose === 'forecast' && cfg.forecastColumnMapping) {
    const m = cfg.forecastColumnMapping;
    return {
      ...DEFAULT_COLUMN_MAPPING,
      targetCol: m.target_col ?? null,
      timestampCol: m.timestamp_col ?? null,
      itemIdCol: m.item_id_col ?? null,
      knownCovariates: m.known_covariates ?? [],
      columnSelectionMode: m.column_selection_mode ?? 'include',
      columnSelection: m.column_selection ?? [],
    };
  }
  if (cfg.tabularColumnMapping) {
    const m = cfg.tabularColumnMapping;
    return {
      ...DEFAULT_COLUMN_MAPPING,
      targetCol: m.target_col ?? null,
      excludedFromTraining: m.excluded_from_training ?? [],
      columnSelectionMode: m.column_selection_mode ?? 'include',
      columnSelection: m.column_selection ?? [],
    };
  }
  return DEFAULT_COLUMN_MAPPING;
}

function hydrateForecastConfig(raw: Record<string, any> | undefined): ForecastTrainingConfig {
  if (!raw) return DEFAULT_FORECAST_CONFIG;
  return {
    forecastHorizon: raw.forecast_horizon ?? DEFAULT_FORECAST_CONFIG.forecastHorizon,
    evaluationMetric: raw.evaluation_metric ?? DEFAULT_FORECAST_CONFIG.evaluationMetric,
    timeLimitSeconds: raw.time_limit_seconds ?? DEFAULT_FORECAST_CONFIG.timeLimitSeconds,
    trainingPreset: raw.training_preset ?? DEFAULT_FORECAST_CONFIG.trainingPreset,
    quantileLevels: raw.quantile_levels ?? DEFAULT_FORECAST_CONFIG.quantileLevels,
    resampleEnabled: raw.resample_enabled ?? DEFAULT_FORECAST_CONFIG.resampleEnabled,
    resampleConfig: raw.resample_config
      ? {
          frequencyValue: raw.resample_config.frequency_value ?? null,
          frequencyUnit: raw.resample_config.frequency_unit ?? null,
          numericAgg: raw.resample_config.numeric_agg ?? null,
          categoricalAgg: raw.resample_config.categorical_agg ?? null,
        }
      : DEFAULT_FORECAST_CONFIG.resampleConfig,
    missingValueFillStrategy: raw.missing_value_fill_strategy ?? DEFAULT_FORECAST_CONFIG.missingValueFillStrategy,
    enableEnsemble: raw.enable_ensemble ?? DEFAULT_FORECAST_CONFIG.enableEnsemble,
    excludedModelTypes: raw.excluded_model_types ?? DEFAULT_FORECAST_CONFIG.excludedModelTypes,
    enableVerboseLogging: raw.enable_verbose_logging ?? DEFAULT_FORECAST_CONFIG.enableVerboseLogging,
    backtestingValidationWindows: raw.backtesting_validation_windows ?? DEFAULT_FORECAST_CONFIG.backtestingValidationWindows,
    backtestingStepSize: raw.backtesting_step_size ?? DEFAULT_FORECAST_CONFIG.backtestingStepSize,
    backtestingRefitFrequency: raw.backtesting_refit_frequency ?? DEFAULT_FORECAST_CONFIG.backtestingRefitFrequency,
    maxAllowedDuplicatesRatio: raw.max_allowed_duplicates_ratio ?? DEFAULT_FORECAST_CONFIG.maxAllowedDuplicatesRatio,
    hyperparameters: raw.hyperparameters ?? DEFAULT_FORECAST_CONFIG.hyperparameters,
    ensembleHyperparameters: raw.ensemble_hyperparameters ?? DEFAULT_FORECAST_CONFIG.ensembleHyperparameters,
  };
}

function hydrateTabularConfig<T extends RegressionTrainingConfig | ClassificationTrainingConfig>(
  raw: Record<string, any> | undefined,
  defaults: T,
): T {
  if (!raw) return defaults;
  return {
    ...defaults,
    evaluationMetric: raw.evaluation_metric ?? defaults.evaluationMetric,
    trainingPreset: raw.training_preset ?? defaults.trainingPreset,
    trainingTimeLimitSeconds: raw.training_time_limit_seconds ?? defaults.trainingTimeLimitSeconds,
    inferenceTimeLimitSeconds: raw.inference_time_limit_seconds ?? defaults.inferenceTimeLimitSeconds,
    excludedModelTypes: raw.excluded_model_types ?? defaults.excludedModelTypes,
    predictionColumnName: raw.prediction_column_name ?? defaults.predictionColumnName,
    refitOnFullData: raw.refit_on_full_data ?? defaults.refitOnFullData,
    enableVerboseLogging: raw.enable_verbose_logging ?? defaults.enableVerboseLogging,
    fitWeightedEnsemble: raw.fit_weighted_ensemble ?? defaults.fitWeightedEnsemble,
    fitLastEnsembleWithAllModels: raw.fit_last_ensemble_with_all_models ?? defaults.fitLastEnsembleWithAllModels,
    fitAdditionalEnsemble: raw.fit_additional_ensemble ?? defaults.fitAdditionalEnsemble,
    shapExplanations: raw.shap_explanations ?? defaults.shapExplanations,
    hyperparameters: raw.hyperparameters ?? defaults.hyperparameters,
    ...('predictProbabilities' in defaults ? { predictProbabilities: raw.predict_probabilities ?? (defaults as any).predictProbabilities } : {}),
  } as T;
}

// ── Warehouse picker ↔ wizard dataset adapters ──
// The wizard keeps its dataset state BrowsedItem-shaped (threaded through
// TrainingDatasetCard, the saved-config snapshot, and MLModelOverview's
// display), but the picker itself now resolves against the Warehouse
// catalog.schema tree instead of Project & Files. `.id` becomes the
// canonical `datasets.id` (the facade key every reader already accepts —
// createTrainingRunV2 resolves it directly with no file-id fallback
// needed), and `.projectName` becomes the `catalog.schema` coordinate.
function pickToBrowsedItem(pick: WarehousePick): BrowsedItem {
  return {
    id: pick.datasetId,
    name: pick.name,
    displayName: pick.displayName,
    type: pick.type === 'media_set' ? 'media_set' : 'dataset',
    projectId: '',
    projectName: pick.projectName,
    sourceId: pick.datasetId,
    metadata: pick.metadata ?? null,
  };
}

function browsedItemToPick(item: BrowsedItem): WarehousePick {
  const [catalog, schema] = (item.projectName || '').split('.');
  return {
    datasetId: item.id,
    id: item.id,
    sourceId: item.id,
    name: item.name,
    displayName: item.displayName || item.name,
    type: item.type === 'media_set' ? 'media_set' : 'dataset',
    catalog: catalog || '',
    schema: schema || '',
    qualifiedName: item.projectName ? `${item.projectName}.${item.name}` : item.name,
    projectName: item.projectName,
    metadata: item.metadata ?? null,
  };
}

export default function MLModelWizard({
  userId, model, onDiscard, onConfigurationSaved,
  existingVersionNames, initialConfig, initialTrainingDataset,
}: Props) {
  // Initial values: hydrate from initialConfig when present (the user has
  // already saved at least one config for this model and is editing).
  // Otherwise fall back to the model's purpose + DEFAULT_* shapes.
  const initialPurpose: MLPurpose =
    (initialConfig?.purpose as MLPurpose | undefined) ?? model.purpose;

  const [step, setStep] = useState<Step>('inputs');
  const [purpose, setPurpose] = useState<MLPurpose>(initialPurpose);
  const [purposeMenuOpen, setPurposeMenuOpen] = useState(false);
  const [trainExpanded, setTrainExpanded] = useState(true);
  const [testExpanded, setTestExpanded] = useState(false);
  const [trainingDataset, setTrainingDataset] = useState<BrowsedItem | null>(
    (initialConfig?.datasetSnapshot as BrowsedItem | undefined) ?? initialTrainingDataset ?? null,
  );
  const [testDataset, setTestDataset] = useState<BrowsedItem | null>(
    (initialConfig?.testDatasetSnapshot as BrowsedItem | undefined) ?? null,
  );
  const [pickerOpen, setPickerOpen] = useState<null | 'train' | 'test'>(null);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>(
    () => deriveColumnMappingFromConfig(initialConfig, initialPurpose),
  );
  const [forecastConfig, setForecastConfig] = useState<ForecastTrainingConfig>(
    () => hydrateForecastConfig(initialConfig?.forecastTrainingConfig),
  );
  const [regressionConfig, setRegressionConfig] = useState<RegressionTrainingConfig>(
    () => hydrateTabularConfig(initialConfig?.regressionTrainingConfig, DEFAULT_REGRESSION_CONFIG),
  );
  const [classificationConfig, setClassificationConfig] = useState<ClassificationTrainingConfig>(
    () => hydrateTabularConfig(initialConfig?.classificationTrainingConfig, DEFAULT_CLASSIFICATION_CONFIG),
  );
  const [resourceConfig, setResourceConfig] = useState<ResourceConfig>(() => {
    const raw = initialConfig?.resourceConfig;
    if (!raw) return DEFAULT_RESOURCE_CONFIG;
    return {
      vcpuCores: raw.vcpu_cores ?? raw.vcpuCores ?? DEFAULT_RESOURCE_CONFIG.vcpuCores,
      memoryGb: raw.memory_gb ?? raw.memoryGb ?? DEFAULT_RESOURCE_CONFIG.memoryGb,
      enableGpu: raw.enable_gpu ?? raw.enableGpu ?? DEFAULT_RESOURCE_CONFIG.enableGpu,
    };
  });
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [submittingTraining, setSubmittingTraining] = useState(false);

  const stepIdx = STEPS.findIndex(st => st.id === step);
  const currentPurpose = getPurpose(purpose);

  const purposeTriggerRef = useRef<HTMLButtonElement>(null);

  // ── Step validation ──
  // Returns the first blocking error for the current step, or null when
  // every required field is satisfied. The message is surfaced as the
  // Continue button's tooltip (title) so the user knows why it's disabled.
  //
  // Per-purpose required fields (matches the audit matrix):
  //   forecast        → training dataset + target + timestamp
  //   regression      → training dataset + target
  //   classification  → training dataset + target
  // All other fields (item_id, covariates, excluded, column selection,
  // static / test dataset) are optional.
  const stepError: string | null = (() => {
    if (step !== 'inputs') return null;
    if (!trainingDataset)            return 'Select a training dataset to continue';
    if (!columnMapping.targetCol)    return 'Select a Target column to continue';
    if (purpose === 'forecast' && !columnMapping.timestampCol) {
      return 'Select a Timestamp column to continue';
    }
    return null;
  })();
  const canAdvance = stepError === null;

  const handleBack = useCallback(() => {
    if (stepIdx > 0) setStep(STEPS[stepIdx - 1].id);
  }, [stepIdx]);

  const handleNext = useCallback(() => {
    if (!canAdvance) return;
    if (stepIdx < STEPS.length - 1) setStep(STEPS[stepIdx + 1].id);
  }, [stepIdx, canAdvance]);

  // ── Start-training validation ──
  // Resource step requires both vCPU and Memory to be > 0. We also surface
  // an inputs-step error if the user somehow reached step 3 with a missing
  // training dataset or target column (defence in depth — the Continue
  // button on step 1 already blocks this path).
  const startTrainingError: string | null = (() => {
    if (!trainingDataset)         return 'Select a training dataset on step 1';
    if (!columnMapping.targetCol) return 'Select a Target column on step 1';
    if (purpose === 'forecast' && !columnMapping.timestampCol) {
      return 'Select a Timestamp column on step 1';
    }
    if (!resourceConfig.vcpuCores || resourceConfig.vcpuCores < 1) return 'vCPU must be at least 1';
    if (!resourceConfig.memoryGb  || resourceConfig.memoryGb  < 1) return 'Memory must be at least 1 GB';
    return null;
  })();
  const canStartTraining = startTrainingError === null;

  // ▶ Start training → open the Review-configuration confirmation modal
  // where the user names this run (version name + optional description).
  const handleStartTraining = useCallback(() => {
    if (!canStartTraining) return;
    setReviewModalOpen(true);
  }, [canStartTraining]);

  // Modal Save → persist a new ml_model_configurations version.
  //
  // This used to POST /api/ml/runs (Save + Run as one action). That's
  // not Foundry-parity: Save should only freeze the configuration. The
  // blue "Start training run" button on the overview is what actually
  // submits the run, using the latest configuration we just persisted.
  const handleSaveConfiguration = useCallback(async (versionName: string, description: string) => {
    if (!trainingDataset) {
      toast.error('Failed to save configuration', { description: 'No training dataset selected.' });
      return;
    }
    setSubmittingTraining(true);
    try {
      const config = buildTrainV2Config({
        purpose,
        columnMapping,
        forecastConfig,
        regressionConfig,
        classificationConfig,
        resourceConfig,
      });

      // datasetSnapshot carries enough BrowsedItem metadata that on
      // refresh the wizard can reconstruct the picker pill (name, type,
      // project) without re-fetching from /api/projects.
      const datasetSnapshot = {
        id: trainingDataset.id,
        name: trainingDataset.name,
        displayName: trainingDataset.displayName,
        type: trainingDataset.type,
        projectId: trainingDataset.projectId,
        projectName: trainingDataset.projectName,
        sourceId: trainingDataset.sourceId,
        metadata: trainingDataset.metadata ?? null,
      };
      const testDatasetSnapshot = testDataset ? {
        id: testDataset.id,
        name: testDataset.name,
        displayName: testDataset.displayName,
        type: testDataset.type,
        projectId: testDataset.projectId,
        projectName: testDataset.projectName,
        sourceId: testDataset.sourceId,
        metadata: testDataset.metadata ?? null,
      } : null;

      const res = await fetch(`/api/ml/models/${encodeURIComponent(model.id)}/configurations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: versionName,
          description,
          config: {
            ...config,
            datasetId: trainingDataset.id,
            datasetSnapshot,
            testDatasetSnapshot,
          },
        }),
      });

      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        const code: string = body?.error ?? 'configuration_save_failed';
        const message: string = body?.message ?? `HTTP ${res.status}`;
        toast.error('Failed to save configuration', {
          description: `${code}: ${message}`,
          duration: 6000,
        });
        return;
      }

      const saved = body?.configuration;
      const savedVersion: number = typeof saved?.version === 'number' ? saved.version : 1;
      const runWarning = body?.runWarning;

      onConfigurationSaved?.({ version: savedVersion, name: versionName });
      if (runWarning) {
        // Config saved, but the queued run row couldn't be inserted.
        // Surface a warning so the user knows why the overview table
        // is empty after Save (typically another run is already in
        // flight in this workspace).
        toast.warning('Configuration saved (no queued run)', {
          description: `${runWarning.code}: ${runWarning.message}`,
          duration: 7000,
        });
      } else {
        toast.success(`Configuration saved`, {
          description: `Version "${versionName}" (v${savedVersion}). Click "Start training run" to train.`,
          duration: 4000,
        });
      }
      setReviewModalOpen(false);
    } catch (e: any) {
      toast.error('Failed to save configuration', { description: e?.message || 'Unknown error' });
    } finally {
      setSubmittingTraining(false);
    }
  }, [
    model.id, onConfigurationSaved, purpose,
    trainingDataset, testDataset, columnMapping,
    forecastConfig, regressionConfig, classificationConfig, resourceConfig,
  ]);

  return (
    <div className={wiz.wizContainer}>
      <div className={wiz.wizBody}>
        {/* ── SIDEBAR ── */}
        <aside className={wiz.wizSidebar}>
          <button type="button" className={wiz.wizSidebarBack} onClick={onDiscard}>
            ← Back
          </button>

          <div className={wiz.wizSidebarIdentity}>
            <div className={wiz.wizSidebarLogo} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--ws-accent-info-soft)' }}>
              {renderIconByName('learning', 22, 'var(--ws-accent-info)')}
            </div>
            <div className={wiz.wizSidebarMeta}>
              <span className={wiz.wizSidebarName}>{model.name}</span>
              <span className={wiz.wizSidebarType}>{currentPurpose.title}</span>
            </div>
          </div>

          <nav className={wiz.wizStepNav}>
            {STEPS.map((st, idx) => {
              const isCurrent = st.id === step;
              const isCompleted = idx < stepIdx;
              const reachable = isCompleted || isCurrent;
              return (
                <button
                  key={st.id}
                  type="button"
                  className={[
                    wiz.wizStepNavItem,
                    isCurrent ? wiz.wizStepNavItemActive : '',
                    isCompleted ? wiz.wizStepNavItemDone : '',
                  ].filter(Boolean).join(' ')}
                  onClick={() => reachable && setStep(st.id)}
                  style={!reachable ? { cursor: 'default' } : undefined}
                >
                  <span className={wiz.wizStepNavNumber}>
                    {isCompleted ? '✓' : st.number}
                  </span>
                  <span className={wiz.wizStepNavLabel}>{st.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* ── MAIN ── */}
        <main className={wiz.wizMain}>
          <div className={wiz.wizMainInner}>
            <div className={wiz.wizStepContent} style={{ maxWidth: 1040 }}>
              {/* Training + Resource steps skip the H2 step title — they
                  carry their own PurposeBanner + nested heading and a
                  redundant H2 above would dilute the visual hierarchy. */}
              {step === 'inputs' && (
                <h2 className={wiz.wizStepTitle}>{STEPS[stepIdx].label}</h2>
              )}

              {step === 'inputs' && (
                <>
                  {/* Problem type card */}
                  <div className={wiz.wizCard}>
                    <h4 className={wiz.wizCardHeading}>Problem type</h4>
                    <div className={s.problemRow}>
                      <div className={s.problemText}>
                        <div className={s.problemLabel}>Model use case</div>
                        <div className={s.problemHelp}>Selecting a new problem type will reset existing trainer configurations.</div>
                      </div>
                      <div className={s.dropdownWrap}>
                        <button
                          ref={purposeTriggerRef}
                          type="button"
                          className={s.dropdownTrigger}
                          onClick={() => setPurposeMenuOpen(o => !o)}
                        >
                          <span className={s.dropdownIcon} style={{ color: currentPurpose.color }}>
                            {currentPurpose.icon}
                          </span>
                          <span className={s.dropdownLabel}>{currentPurpose.title}</span>
                          <Chevron up={purposeMenuOpen} />
                        </button>
                        <PopoverMenu
                          open={purposeMenuOpen}
                          onClose={() => setPurposeMenuOpen(false)}
                          triggerRef={purposeTriggerRef}
                          className={s.dropdownMenu}
                        >
                          {PURPOSES.map(p => (
                            // Phase 7.1 — all three purposes are now live
                            // (TimeSeriesTrainer landed). Previous gray-out
                            // removed in this iteration.
                            <button
                              key={p.id}
                              type="button"
                              className={`${s.dropdownOption} ${p.id === purpose ? s.dropdownOptionActive : ''}`}
                              onClick={() => { setPurpose(p.id); setPurposeMenuOpen(false); }}
                            >
                              <span className={s.dropdownIcon} style={{ color: p.color }}>{p.icon}</span>
                              <span>{p.title}</span>
                            </button>
                          ))}
                        </PopoverMenu>
                      </div>
                    </div>
                  </div>

                  {/* Training dataset (collapsible, expands with column mapping when selected) */}
                  <TrainingDatasetCard
                    dataset={trainingDataset}
                    purpose={purpose}
                    expanded={trainExpanded}
                    onToggleExpanded={() => setTrainExpanded(e => !e)}
                    onChooseDataset={() => setPickerOpen('train')}
                    onChangeDataset={() => setPickerOpen('train')}
                    mapping={columnMapping}
                    onMappingChange={setColumnMapping}
                  />

                  {/* Second dataset — purpose-aware:
                        forecast              → Static data (time-independent attrs per series)
                        regression/classif.   → Test dataset (holdout for evaluation) */}
                  {(() => {
                    const isForecast = purpose === 'forecast';
                    const title = isForecast ? 'Static data' : 'Test dataset';
                    const helper = isForecast
                      ? 'Dataset with time-independent attributes of the time series. Example: product categories, store locations, etc.'
                      : 'Provide a separate dataset to evaluate the trained model. If omitted, a portion of the training dataset is used instead.';
                    return (
                      <div className={s.collapsibleCard}>
                        <button type="button" className={s.collapsibleHeader} onClick={() => setTestExpanded(e => !e)}>
                          <h4 className={s.collapsibleTitle}>{title}</h4>
                          <span className={s.optionalBadge}>Optional</span>
                          <span className={s.flexSpacer} />
                          <Chevron up={testExpanded} />
                        </button>
                        {testExpanded && (
                          <div className={s.collapsibleBody}>
                            <p className={s.helpText}>{helper}</p>
                            <div className={s.datasetRow}>
                              <span className={testDataset ? s.datasetSelected : s.datasetEmpty}>
                                {testDataset ? (testDataset.displayName || testDataset.name) : 'No dataset selected.'}
                              </span>
                              <button
                                type="button"
                                className={s.chooseDatasetBtn}
                                onClick={() => setPickerOpen('test')}
                              >
                                <FolderChipIcon size={14} />
                                {testDataset ? 'Change' : 'Choose dataset'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}

              {step === 'training' && (
                <TrainingConfigStep
                  purpose={purpose}
                  forecastConfig={forecastConfig}
                  setForecastConfig={setForecastConfig}
                  regressionConfig={regressionConfig}
                  setRegressionConfig={setRegressionConfig}
                  classificationConfig={classificationConfig}
                  setClassificationConfig={setClassificationConfig}
                />
              )}

              {step === 'resource' && (
                <ResourceConfigStep
                  purpose={purpose}
                  config={resourceConfig}
                  onConfigChange={setResourceConfig}
                />
              )}
            </div>
          </div>

          {/* ── Bottom nav bar ── */}
          <div className={wiz.wizBottomBar}>
            {stepIdx > 0 && (
              <button type="button" className={wiz.wizBackBtn} onClick={handleBack}>
                ← Back
              </button>
            )}
            <div className={wiz.wizBottomSpacer} />
            {stepIdx < STEPS.length - 1 ? (
              <button
                type="button"
                className={wiz.wizContinueBtn}
                onClick={handleNext}
                disabled={!canAdvance}
                title={stepError || undefined}
                style={!canAdvance ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              >
                Continue →
              </button>
            ) : (
              <button
                type="button"
                className={wiz.wizContinueBtn}
                onClick={handleStartTraining}
                disabled={!canStartTraining}
                title={startTrainingError || undefined}
                style={!canStartTraining ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              >
                ▶ Start training
              </button>
            )}
          </div>
        </main>
      </div>

      {/* ── Review configuration modal (final confirmation before submit) ── */}
      {reviewModalOpen && (
        <ReviewConfigModal
          modelName={model.name}
          existingVersionNames={existingVersionNames}
          saving={submittingTraining}
          onConfirm={handleSaveConfiguration}
          onCancel={() => { if (!submittingTraining) setReviewModalOpen(false); }}
        />
      )}

      {/* ── Dataset picker — the Warehouse catalog.schema tree (datasets-only, single select) ── */}
      {pickerOpen && (
        <WarehousePickerModal
          mode="single"
          title={
            pickerOpen === 'train'
              ? 'Select training dataset'
              : (purpose === 'forecast' ? 'Select static data' : 'Select test dataset')
          }
          confirmLabel="Select dataset"
          selectableTypes={['dataset']}
          consumer="ml"
          excludeIds={
            pickerOpen === 'train'
              ? (testDataset ? [testDataset.id] : [])
              : (trainingDataset ? [trainingDataset.id] : [])
          }
          initialSelection={
            pickerOpen === 'train'
              ? (trainingDataset ? [browsedItemToPick(trainingDataset)] : [])
              : (testDataset ? [browsedItemToPick(testDataset)] : [])
          }
          onConfirm={(picks) => {
            const picked = picks[0];
            if (picked) {
              const item = pickToBrowsedItem(picked);
              if (pickerOpen === 'train') setTrainingDataset(item);
              else setTestDataset(item);
            }
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
    </div>
  );
}
