// components/workspace/tabs/studio/outputfolder/TrainingWizard.tsx — v6.0
/**
 * Training Wizard — LLM Fine-tuning + Extraction.
 *
 * Classical ML path removed (PR1); the new ML wizard lives under ./ml/ (PR7).
 *
 * Steps: name → model → data → purpose → review → generating
 *
 * Key architecture: suggestions + manualPurposes live HERE, not in PurposeConfigurator.
 * When the user navigates step 4 → 5 → 4, data is preserved.
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { createPortal } from 'react-dom';
import ProjectLocationPicker from '../../projects/ProjectLocationPicker';
import type { LocationSelection } from '../../projects/ProjectLocationPicker';
import { useFavoriteLocation } from '../../projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import DataSourceSelector from './DataSourceSelector';
import type { SelectedDataSource } from './DataSourceSelector';
import PurposeConfigurator from './PurposeConfigurator';
import type { PurposeSuggestion, PurposeAPIResponse } from './PurposeConfigurator';
import PairGenerationProgress from './PairGenerationProgress';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import ModelSelector from '../selectmodel/ModelSelector';
import type { SelectedModel } from '../selectmodel/ModelSelector';
import { getModelIconPath } from '../modelIcons';
import wizStyles from '../../modelmanager/modelmanager.module.css';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type ModelType = 'llm-finetune' | 'extraction';

interface TrainingRunMetadata {
  base_model: string;
  base_model_name: string;
  provider: string;
  provider_label: string;
  model_family: string;
  model_params: string;
  context_window: string;
  sft_cost: string;
  inference_cost: string;
  model_type: ModelType;
  status: 'queued';
  progress: 0;
  data_sources: Array<{ id: string; name: string; type: string; sourceType?: string; rows?: number }>;
  purposes: Array<{ id: string; title: string; description: string; taskType: string; systemPrompt: string; inputTemplate: string; outputFormat: string; relevantSources: string[]; estimatedExamples: number; confidence: number; tags: string[]; source: string }>;
  config: Record<string, any>;
  metrics: Record<string, never>;
  description: string;
  started_at: null;
  completed_at: null;
  output_folder: LocationSelection;
}

type WizardStep = 'name' | 'model' | 'data' | 'purpose' | 'review' | 'generating';

interface TrainingWizardProps {
  userId: string;
  onCreated: (run: any) => void;
  onClose: () => void;
  /** Pre-seeded output folder (from a +New › Fine-tuned model deep-link). When
   *  set it wins over the workspace favorite default; the picker still overrides. */
  initialLocation?: LocationSelection | null;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const STEPS: WizardStep[] = ['name', 'model', 'data', 'purpose', 'review'];
const SIDEBAR_STEPS: WizardStep[] = ['name', 'model', 'data', 'purpose', 'review', 'generating'];

const STEP_LABELS: Record<WizardStep, string> = {
  name: 'Name & Location',
  model: 'Base Model',
  data: 'Training Data',
  purpose: 'Purpose',
  review: 'Review',
  generating: 'Generating',
};

const STEP_TITLES: Record<WizardStep, { title: string; desc: string }> = {
  name:       { title: 'Name & location', desc: 'Name your training run and select the output folder.' },
  model:      { title: 'Select base model', desc: 'Choose the foundation model for your training.' },
  data:       { title: 'Select training data', desc: 'Choose datasets, knowledge, or twin graph data to train on.' },
  purpose:    { title: 'Define purpose', desc: 'Select and customize what your model will do.' },
  review:     { title: 'Review & create', desc: 'Confirm your configuration and start the training run.' },
  generating: { title: 'Generating pairs', desc: 'Creating training data from your sources and purposes.' },
};

function providerLabel(p: string) {
  return ({ openai: 'OpenAI', google: 'Google Vertex AI', together: 'Together AI', local: 'Local' } as Record<string, string>)[p] || p;
}

function typeLabel(t: ModelType) {
  return t === 'llm-finetune' ? 'LLM Fine-tune' : 'Extraction / NER';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function TrainingWizard({ userId, onCreated, onClose, initialLocation }: TrainingWizardProps) {
  const { darkMode } = useDarkMode();
  const [step, setStep] = useState<WizardStep>('name');

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [modelType, setModelType] = useState<ModelType>('llm-finetune');
  const [outputFolder, setOutputFolder] = useState<LocationSelection | null>(initialLocation ?? null);
  const [showPicker, setShowPicker] = useState(false);

  // The +New seed wins over the favorite default; the favorite only fills an
  // empty slot when there's no seed.
  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => { if (favorite && !outputFolder && !initialLocation) setOutputFolder(favorite); }, [favorite, outputFolder, initialLocation]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!outputFolder?.projectId,
    type: 'training_run',
    name,
    projectId: outputFolder?.projectId ?? null,
    folderId: outputFolder?.folderId ?? null,
  });

  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(null);

  const [selectedData, setSelectedData] = useState<SelectedDataSource[]>([]);

  const [selectedPurposes, setSelectedPurposes] = useState<PurposeSuggestion[]>([]);
  const [purposeSuggestions, setPurposeSuggestions] = useState<PurposeAPIResponse | null>(null);
  const [manualPurposes, setManualPurposes] = useState<PurposeSuggestion[]>([]);

  const [digest, setDigest] = useState<string | null>(null);
  const [isLoadingDigest, setIsLoadingDigest] = useState(false);

  const [isCreating, setIsCreating] = useState(false);
  const [pairJobId, setPairJobId] = useState<string | null>(null);
  const [createdRunId, setCreatedRunId] = useState<string | null>(null);

  const stepIndex = STEPS.indexOf(step);

  const hasModel = !!selectedModel;
  const modelDisplayName = selectedModel?.name || '—';
  const modelProviderDisplay = selectedModel?.providerLabel || '—';

  const fetchDigest = useCallback(async () => {
    if (digest || isLoadingDigest || selectedData.length === 0) return;
    setIsLoadingDigest(true);
    try {
      const resp = await fetch('/api/studio/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, sources: selectedData }),
      });
      if (!resp.ok) throw new Error('Failed');
      const data = await resp.json();
      if (data.status === 'completed' || data.digest) { setDigest(data.digest); setIsLoadingDigest(false); }
      else if (data.digestId) {
        let attempts = 0;
        const poll = setInterval(async () => {
          attempts++;
          try {
            const pd = await (await fetch(`/api/studio/analyze?digestId=${data.digestId}`)).json();
            if (pd.status === 'completed' && pd.digest) { clearInterval(poll); setDigest(pd.digest); setIsLoadingDigest(false); }
            else if (pd.status === 'failed' || attempts > 30) { clearInterval(poll); setIsLoadingDigest(false); setDigest('Data sources: ' + selectedData.map(s => s.name).join(', ')); }
          } catch { /* retry */ }
        }, 1000);
      }
    } catch { setDigest('Data sources: ' + selectedData.map(s => `${s.name} (${s.sourceType})`).join(', ')); setIsLoadingDigest(false); }
  }, [userId, selectedData, digest, isLoadingDigest]);

  useEffect(() => { if (step === 'purpose' && !digest && !isLoadingDigest) fetchDigest(); }, [step, digest, isLoadingDigest, fetchDigest]);

  const canAdvance = () => {
    switch (step) {
      case 'name': return !!name.trim() && !!outputFolder;
      case 'model': return hasModel;
      case 'data': return true;
      case 'purpose': return selectedPurposes.length > 0;
      case 'review': return true;
    }
  };

  const goToStep = (target: WizardStep) => {
    const targetIdx = STEPS.indexOf(target);
    if (targetIdx < stepIndex) setStep(target);
  };

  const handleCreate = useCallback(async () => {
    if (!name.trim() || !hasModel || !outputFolder) return;
    setIsCreating(true);
    const trimmedName = name.trim();

    try {
      const metadata: TrainingRunMetadata = {
        base_model: selectedModel?.id || '',
        base_model_name: modelDisplayName,
        provider: selectedModel?.provider || 'unknown',
        provider_label: modelProviderDisplay,
        model_family: selectedModel?.family || '',
        model_params: selectedModel?.params || '',
        context_window: selectedModel?.contextWindow || '',
        sft_cost: selectedModel?.sftCost || '',
        inference_cost: selectedModel?.inferenceCost || '',
        model_type: modelType,
        status: 'queued',
        progress: 0,
        data_sources: selectedData.map(d => ({ id: d.id, name: d.name, type: d.type, sourceType: d.sourceType, rows: d.count })),
        purposes: selectedPurposes.map(p => ({
          id: p.id, title: p.title, description: p.description || '',
          taskType: p.taskType, systemPrompt: p.systemPrompt,
          inputTemplate: p.inputTemplate, outputFormat: p.outputFormat,
          relevantSources: p.relevantSources || [],
          estimatedExamples: p.estimatedExamples || 0,
          confidence: p.confidence ?? 0.5,
          tags: p.tags || [], source: p.source || 'auto',
        })),
        config: {
          epochs: 5,
          learning_rate: '2e-5',
          batch_size: 16,
        },
        metrics: {},
        description: desc.trim(),
        started_at: null,
        completed_at: null,
        output_folder: outputFolder,
      };

      const rResp = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, projectId: outputFolder.projectId, parentId: outputFolder.folderId, name: trimmedName, fileType: 'training_run', metadata }),
      });
      if (!rResp.ok) throw new Error((await rResp.json().catch(() => ({}))).error || 'Failed');
      const runData = await rResp.json();
      const runId = runData.file?.id;

      markDone();

      toast.success(`Training "${trimmedName}" created`);

      if (runId && selectedPurposes.length > 0) {
        try {
          await fetch('/api/studio/purpose', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'persist', userId, trainingRunId: runId, purposes: selectedPurposes }),
          });
        } catch (e) { console.warn('[TrainingWizard] Purpose persist failed:', e); }
      }

      if (runId && selectedData.length > 0 && selectedPurposes.length > 0) {
        try {
          const pairResp = await fetch('/api/studio/pairs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              trainingRunId: runId,
              purposes: selectedPurposes.map(p => ({
                id: p.id, title: p.title, description: p.description || '',
                taskType: p.taskType, systemPrompt: p.systemPrompt,
                inputTemplate: p.inputTemplate, outputFormat: p.outputFormat,
                relevantSources: p.relevantSources || [],
                estimatedExamples: p.estimatedExamples || 0,
                confidence: p.confidence ?? 0.5,
                tags: p.tags || [], source: p.source || 'auto',
              })),
              dataSources: selectedData.map(d => ({
                id: d.id, name: d.name, type: d.type, sourceType: d.sourceType, count: d.count,
              })),
            }),
          });
          if (pairResp.ok) {
            const pairData = await pairResp.json();
            setPairJobId(pairData.jobId);
            setCreatedRunId(runId);
            setStep('generating');
            return;
          }
        } catch (pairErr) {
          console.warn('[TrainingWizard] Pair generation failed to enqueue, continuing:', pairErr);
        }
      }

      onCreated(runData.file);
    } catch (err: any) { toast.error(err.message || 'Failed'); }
    finally { setIsCreating(false); }
  }, [userId, name, desc, modelType, selectedModel, hasModel, modelDisplayName, modelProviderDisplay, outputFolder, selectedData, selectedPurposes, onCreated, markDone]);

  const handleDismiss = useCallback(() => { markDone(); onClose(); }, [markDone, onClose]);

  const titleMeta = STEP_TITLES[step];

  // ══════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════

  return (
    <>
      <div className={wizStyles.wizOverlay} onClick={e => { if (e.target === e.currentTarget) handleDismiss(); }}>
        <div className={wizStyles.wizModal} style={{ width: 1020, height: 720 }}>

          {/* Header */}
          <div className={wizStyles.wizHeader}>
            <div className={wizStyles.wizHeaderTitle}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
              New training run
            </div>
            <button className={wizStyles.wizHeaderClose} onClick={handleDismiss}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          {/* Body: Sidebar + Content */}
          <div className={wizStyles.wizBody}>

            {/* Steps sidebar */}
            <div className={wizStyles.wizSteps}>
              {SIDEBAR_STEPS.map((s, i) => {
                const isGenerating = step === 'generating';
                const isActive = isGenerating ? s === 'generating' : i === stepIndex;
                const isDone = isGenerating ? s !== 'generating' : i < stepIndex;
                const canClick = isDone && !isGenerating;
                return (
                  <div key={s} className={[wizStyles.wizStepItem, isActive ? wizStyles.wizStepItemActive : '', isDone ? wizStyles.wizStepItemDone : ''].filter(Boolean).join(' ')}
                    onClick={() => canClick && goToStep(s)}>
                    <span className={wizStyles.wizStepNumber}>{isDone ? '✓' : i + 1}</span>
                    {STEP_LABELS[s]}
                  </div>
                );
              })}
            </div>

            {/* Content */}
            <div className={wizStyles.wizContent}>
              <div className={wizStyles.wizContentInner}>
                {step !== 'generating' && step !== 'model' && (
                  <>
                    <div className={wizStyles.wizStepLabel}>STEP {stepIndex + 1}</div>
                    <h2 className={wizStyles.wizStepTitle}>{titleMeta.title}</h2>
                    <p className={wizStyles.wizStepDesc}>{titleMeta.desc}</p>
                  </>
                )}

                {/* ═══ STEP 1: Name & Location ═══ */}
                {step === 'name' && (
                  <>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Training name</label>
                      <input className={wizStyles.defInput} placeholder="e.g. Customer Intent Classifier" value={name}
                        onChange={e => setName(e.target.value)} autoFocus />
                    </div>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Description <span style={{ fontWeight: 400, color: 'var(--ws-text-quaternary)' }}>(optional)</span></label>
                      <textarea className={wizStyles.defTextarea} placeholder="What will this model do?" value={desc} onChange={e => setDesc(e.target.value)} rows={2} />
                    </div>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Output location</label>
                      <div className={wizStyles.locationSelector}>
                        <div className={wizStyles.locationDisplay}>
                          {outputFolder ? (
                            <div className={wizStyles.locationSelected}>
                              <FolderChipIcon folderId={outputFolder.folderId} />
                              <span className={wizStyles.locationName}>{outputFolder.folderPath}</span>
                            </div>
                          ) : (
                            <div className={wizStyles.locationEmpty}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
                              <span>No location selected</span>
                            </div>
                          )}
                        </div>
                        <button className={wizStyles.locationBrowseBtn} onClick={() => setShowPicker(true)}>
                          <FolderChipIcon size={14} />
                          {outputFolder ? 'Change' : 'Select folder'}
                        </button>
                      </div>
                    </div>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Model type</label>
                      <div className={styles.typeGrid}>
                        {([
                          { id: 'llm-finetune' as ModelType, title: 'LLM Fine-tune', desc: 'Language model on your domain' },
                          { id: 'extraction' as ModelType, title: 'Extraction', desc: 'NER & field extraction' },
                        ]).map(opt => (
                          <div key={opt.id} className={`${styles.typeCard} ${modelType === opt.id ? styles.typeCardActive : ''}`}
                            onClick={() => { setModelType(opt.id); setSelectedModel(null); }}>
                            <span className={styles.typeCardTitle}>{opt.title}</span>
                            <span className={styles.typeCardDesc}>{opt.desc}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* ═══ STEP 2: Base Model ═══ */}
                {step === 'model' && (
                  <ModelSelector
                    selectedModelId={selectedModel?.id || null}
                    onSelect={setSelectedModel}
                    modelType={modelType}
                  />
                )}

                {/* ═══ STEP 3: Training Data ═══ */}
                {step === 'data' && (
                  <DataSourceSelector userId={userId} selected={selectedData} onSelectionChange={setSelectedData} />
                )}

                {/* ═══ STEP 4: Purpose ═══ */}
                {step === 'purpose' && (
                  <PurposeConfigurator
                    userId={userId}
                    digest={digest || ''}
                    baseModel={modelDisplayName}
                    modelType={modelType}
                    provider={selectedModel?.provider || ''}
                    selected={selectedPurposes}
                    onSelectionChange={setSelectedPurposes}
                    suggestions={purposeSuggestions}
                    onSuggestionsChange={setPurposeSuggestions}
                    manualPurposes={manualPurposes}
                    onManualPurposesChange={setManualPurposes}
                  />
                )}

                {/* ═══ STEP 5: Review ═══ */}
                {step === 'review' && (
                  <div className={styles.reviewSection}>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Name</span>
                      <span className={styles.reviewValue}>{name}</span>
                    </div>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Type</span>
                      <span className={styles.reviewValue}>{typeLabel(modelType)}</span>
                    </div>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Base model</span>
                      <span className={styles.reviewValue} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {(() => {
                          const iconSrc = getModelIconPath(
                            selectedModel?.family,
                            selectedModel?.provider,
                            selectedModel?.id,
                            darkMode,
                          );
                          return iconSrc ? <Image src={iconSrc} alt="" width={16} height={16} style={{ borderRadius: 2, flexShrink: 0 }} /> : null;
                        })()}
                        {modelDisplayName} · {modelProviderDisplay}
                      </span>
                    </div>
                    {selectedModel && (
                      <>
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewLabel}>Parameters</span>
                          <span className={styles.reviewValue}>{selectedModel.params}</span>
                        </div>
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewLabel}>Context window</span>
                          <span className={styles.reviewValue}>{selectedModel.contextWindow}</span>
                        </div>
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewLabel}>SFT cost</span>
                          <span className={styles.reviewValue}>{selectedModel.sftCost}</span>
                        </div>
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewLabel}>Inference cost</span>
                          <span className={styles.reviewValue}>{selectedModel.inferenceCost}</span>
                        </div>
                      </>
                    )}
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Output</span>
                      <span className={styles.reviewValue}>{outputFolder?.folderPath || '—'}</span>
                    </div>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Data</span>
                      <span className={styles.reviewValue}>
                        {selectedData.length > 0
                          ? `${selectedData.length} dataset${selectedData.length > 1 ? 's' : ''} · ${selectedData.reduce((s, d) => s + d.count, 0).toLocaleString()} rows`
                          : 'None'}
                      </span>
                    </div>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Purpose</span>
                      <span className={styles.reviewValue}>
                        {selectedPurposes.length > 0 ? selectedPurposes.map(p => p.title).join(', ') : 'None'}
                        {selectedPurposes.length > 0 && (
                          <span style={{ opacity: 0.5, marginLeft: 6, fontSize: 11 }}>
                            ({[
                              selectedPurposes.filter(p => p.source === 'auto').length > 0 && `${selectedPurposes.filter(p => p.source === 'auto').length} AI`,
                              selectedPurposes.filter(p => p.source === 'manual').length > 0 && `${selectedPurposes.filter(p => p.source === 'manual').length} custom`,
                            ].filter(Boolean).join(' + ')})
                          </span>
                        )}
                      </span>
                    </div>
                    {selectedPurposes.length > 0 && (
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewLabel}>Task</span>
                        <span className={styles.reviewValue}>{selectedPurposes.map(p => p.taskType).join(', ')}</span>
                      </div>
                    )}
                    {desc && (
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewLabel}>Description</span>
                        <span className={styles.reviewValue}>{desc}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* ═══ STEP 6: GENERATING ═══ */}
                {step === 'generating' && pairJobId && (
                  <PairGenerationProgress
                    jobId={pairJobId}
                    trainingName={name}
                    onComplete={() => {
                      toast.success('Training pairs generated');
                      onCreated({ id: createdRunId });
                    }}
                    onError={(err) => {
                      toast.error(`Pair generation failed: ${err}`);
                      onCreated({ id: createdRunId });
                    }}
                  />
                )}
              </div>

              {/* Footer */}
              <div className={wizStyles.wizFooter}>
                {step === 'generating' ? (
                  <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
                    Generating training pairs — this may take a minute…
                  </div>
                ) : (
                  <>
                    {stepIndex > 0 && (
                      <button className={wizStyles.wizFooterBtn} onClick={() => setStep(STEPS[stepIndex - 1])} style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
                        Back
                      </button>
                    )}
                    {step === 'review' ? (
                      <button className={wizStyles.wizFooterBtnCreate} onClick={handleCreate} disabled={isCreating} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isCreating ? <ButtonSpinner /> : (
                          <><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>Create training</>
                        )}
                      </button>
                    ) : (
                      <button className={wizStyles.wizFooterBtnPrimary} onClick={() => setStep(STEPS[stepIndex + 1])} disabled={!canAdvance()} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        Next <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showPicker && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 2000 }}>
          <ProjectLocationPicker userId={userId} title="Select output folder"
            onSelect={loc => { setOutputFolder(loc); setShowPicker(false); }}
            onClose={() => setShowPicker(false)} />
        </div>,
        document.body
      )}
    </>
  );
}
