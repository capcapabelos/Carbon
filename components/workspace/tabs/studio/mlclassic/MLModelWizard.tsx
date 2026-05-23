'use client';

import React, { useState, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { PURPOSES, getPurpose, type MLPurpose } from './mlPurposes';
import type { CreatedMLModel } from './CreateMLModelModal';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import FileBrowserModal, { type BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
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
  /** Called after the user confirms the review modal — parent owns the
   *  run list and decides what view to show next (typically the overview). */
  onRunSubmitted?: (run: TrainingRun) => void;
  /** Existing run names (most-recent-first). Forwarded to the review modal
   *  so it can pre-fill a unique suggestion + block duplicates inline. */
  existingVersionNames?: string[];
}

function Chevron({ up }: { up: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'rotate(180deg)' : undefined, transition: 'transform .15s ease', color: '#8a9ba8' }}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

export default function MLModelWizard({ userId, model, onDiscard, onRunSubmitted, existingVersionNames }: Props) {
  const [step, setStep] = useState<Step>('inputs');
  const [purpose, setPurpose] = useState<MLPurpose>(model.purpose);
  const [purposeMenuOpen, setPurposeMenuOpen] = useState(false);
  const [trainExpanded, setTrainExpanded] = useState(true);
  const [testExpanded, setTestExpanded] = useState(false);
  const [trainingDataset, setTrainingDataset] = useState<BrowsedItem | null>(null);
  const [testDataset, setTestDataset] = useState<BrowsedItem | null>(null);
  const [pickerOpen, setPickerOpen] = useState<null | 'train' | 'test'>(null);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>(DEFAULT_COLUMN_MAPPING);
  const [forecastConfig, setForecastConfig] = useState<ForecastTrainingConfig>(DEFAULT_FORECAST_CONFIG);
  const [regressionConfig, setRegressionConfig] = useState<RegressionTrainingConfig>(DEFAULT_REGRESSION_CONFIG);
  const [classificationConfig, setClassificationConfig] = useState<ClassificationTrainingConfig>(DEFAULT_CLASSIFICATION_CONFIG);
  const [resourceConfig, setResourceConfig] = useState<ResourceConfig>(DEFAULT_RESOURCE_CONFIG);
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

  // Modal Save → snapshot the current wizard state into a TrainingRun and
  // hand it to the parent (which appends to the list and switches view to
  // the overview). Backend submission is the parent's concern.
  const handleConfirmTraining = useCallback(async (versionName: string, description: string) => {
    setSubmittingTraining(true);
    try {
      // Simulate latency so the "Saving…" state is visible.
      await new Promise((r) => setTimeout(r, 400));

      const run: TrainingRun = {
        id: (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
          ? crypto.randomUUID()
          : `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        versionName,
        description,
        startedAt: new Date().toISOString(),
        status: 'queued',
        configurationVersion: 1,
        purpose,
        trainingDataset,
        secondaryDataset: testDataset,
        columnMapping,
        forecastConfig:       purpose === 'forecast'       ? forecastConfig       : undefined,
        regressionConfig:     purpose === 'regression'     ? regressionConfig     : undefined,
        classificationConfig: purpose === 'classification' ? classificationConfig : undefined,
        resourceConfig,
      };

      onRunSubmitted?.(run);
      toast.success(`Training queued for "${model.name}"`, {
        description: `Version "${versionName}". Backend integration pending — captured locally.`,
        duration: 4000,
      });
      setReviewModalOpen(false);
    } catch (e: any) {
      toast.error('Failed to queue training', { description: e?.message || 'Unknown error' });
    } finally {
      setSubmittingTraining(false);
    }
  }, [
    model.name, onRunSubmitted, purpose,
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
            <div className={wiz.wizSidebarLogo} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(139, 92, 246, 0.10)' }}>
              {renderIconByName('learning', 22, '#8B5CF6')}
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
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="#2d72d2" style={{ flexShrink: 0 }}>
                                  <path d="M2 4a1 1 0 011-1h3.5l1.5 1.5H13a1 1 0 011 1V12a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
                                </svg>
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
          onConfirm={handleConfirmTraining}
          onCancel={() => { if (!submittingTraining) setReviewModalOpen(false); }}
        />
      )}

      {/* ── Dataset picker (datasets-only, single select) ── */}
      {pickerOpen && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title={
            pickerOpen === 'train'
              ? 'Select training dataset'
              : (purpose === 'forecast' ? 'Select static data' : 'Select test dataset')
          }
          confirmLabel="Select dataset"
          selectableTypes={['dataset']}
          excludeIds={
            pickerOpen === 'train'
              ? (testDataset ? [testDataset.id] : [])
              : (trainingDataset ? [trainingDataset.id] : [])
          }
          initialSelection={
            pickerOpen === 'train'
              ? (trainingDataset ? [trainingDataset] : [])
              : (testDataset ? [testDataset] : [])
          }
          onConfirm={(items) => {
            const picked = items[0];
            if (picked) {
              if (pickerOpen === 'train') setTrainingDataset(picked);
              else setTestDataset(picked);
            }
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
    </div>
  );
}
