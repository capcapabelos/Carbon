// components/workspace/tabs/studio/outputfolder/TrainingWizard.tsx — v5.0
/**
 * Training Wizard — Sidebar steps, lifted purpose state.
 *
 * v5.0 Changes:
 *   - Step 2 extracted to ModelSelector component (27 real models)
 *   - BASE_MODELS removed — all model data in selectmodel/ModelSelector.tsx
 *   - selectedModel is now a rich SelectedModel object (id, provider, params, cost, etc.)
 *   - handleCreate persists full model metadata into training run
 *   - Review step shows model details (params, context, cost)
 *   - PurposeConfigurator receives real model name + provider from SelectedModel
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
import { ML_TASKS, createDefaultMLConfig } from './MLConfigStep';
import type { MLConfig, MLTaskType } from './MLConfigStep';
import wizStyles from '../../modelmanager/modelmanager.module.css';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type ModelType = 'llm-finetune' | 'classical' | 'extraction';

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
}

// ============================================================================
// CONSTANTS
// ============================================================================

// Classical ML models (not in ModelSelector — these are local/non-LLM)
const CLASSICAL_MODELS: Array<{ id: string; name: string; provider: string; meta: string }> = [
  { id: 'xgboost', name: 'XGBoost', provider: 'local', meta: 'Gradient boosting · Tabular data' },
  { id: 'random-forest', name: 'Random Forest', provider: 'local', meta: 'Ensemble · Robust · Interpretable' },
  { id: 'lightgbm', name: 'LightGBM', provider: 'local', meta: 'Microsoft · Fast · Large datasets' },
  { id: 'linear', name: 'Linear / Logistic', provider: 'local', meta: 'Simple · Baseline · Interpretable' },
];


function getSteps(mt: ModelType): WizardStep[] {
  if (mt === 'classical') return ['name', 'model', 'data', 'review'];
  return ['name', 'model', 'data', 'purpose', 'review'];
}
function getSidebarSteps(mt: ModelType): WizardStep[] {
  if (mt === 'classical') return ['name', 'model', 'data', 'review', 'generating'];
  return ['name', 'model', 'data', 'purpose', 'review', 'generating'];
}

function getStepLabels(mt: ModelType): Record<WizardStep, string> {
  const isML = mt === 'classical';
  return {
    name: 'Name & Location',
    model: isML ? 'Algorithm' : 'Base Model',
    data: 'Training Data',
    purpose: isML ? 'ML Configuration' : 'Purpose',
    review: 'Review',
    generating: isML ? 'Training' : 'Generating',
  };
}

function getStepTitles(mt: ModelType): Record<WizardStep, { title: string; desc: string }> {
  const isML = mt === 'classical';
  return {
    name:       { title: 'Name & location', desc: 'Name your training run and select the output folder.' },
    model:      isML
      ? { title: 'Select algorithm', desc: 'Choose the ML algorithm for your tabular data.' }
      : { title: 'Select base model', desc: 'Choose the foundation model for your training.' },
    data:       { title: 'Select training data', desc: isML ? 'Choose the dataset containing your tabular data.' : 'Choose datasets, knowledge, or twin graph data to train on.' },
    purpose:    isML
      ? { title: 'Configure task', desc: 'Define what the model should predict and how to evaluate it.' }
      : { title: 'Define purpose', desc: 'Select and customize what your model will do.' },
    review:     { title: 'Review & create', desc: 'Confirm your configuration and start the training run.' },
    generating: isML
      ? { title: 'Training model', desc: 'Training your ML model on the selected data.' }
      : { title: 'Generating pairs', desc: 'Creating training data from your sources and purposes.' },
  };
}

function providerLabel(p: string) {
  return ({ openai: 'OpenAI', google: 'Google Vertex AI', together: 'Together AI', local: 'Local' } as Record<string, string>)[p] || p;
}

function typeLabel(t: ModelType) {
  return t === 'llm-finetune' ? 'LLM Fine-tune' : t === 'classical' ? 'Classical ML' : 'Extraction / NER';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function TrainingWizard({ userId, onCreated, onClose }: TrainingWizardProps) {
  const { darkMode } = useDarkMode();
  const [step, setStep] = useState<WizardStep>('name');

  // ── Step 1 ──
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [modelType, setModelType] = useState<ModelType>('llm-finetune');
  const [outputFolder, setOutputFolder] = useState<LocationSelection | null>(null);
  const [showPicker, setShowPicker] = useState(false);

  // ── Step 2: Model selection ──
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(null);
  // Classical ML fallback (not in ModelSelector)
  const [classicalModelId, setClassicalModelId] = useState<string | null>(null);

  // ── Step 3 ──
  const [selectedData, setSelectedData] = useState<SelectedDataSource[]>([]);

  // ── Step 4: LIFTED STATE — survives PurposeConfigurator unmount ──
  const [selectedPurposes, setSelectedPurposes] = useState<PurposeSuggestion[]>([]);
  const [purposeSuggestions, setPurposeSuggestions] = useState<PurposeAPIResponse | null>(null);
  const [manualPurposes, setManualPurposes] = useState<PurposeSuggestion[]>([]);

  // ── Digest (Capa 1) ──
  const [digest, setDigest] = useState<string | null>(null);
  const [isLoadingDigest, setIsLoadingDigest] = useState(false);

  // ── ML Configuration (classical only) ──
  const [mlConfig, setMlConfig] = useState<MLConfig>(createDefaultMLConfig);
  const [availableColumns, setAvailableColumns] = useState<string[]>([]);
  const [isLoadingColumns, setIsLoadingColumns] = useState(false);

  // ── Creation ──
  const [isCreating, setIsCreating] = useState(false);
  const [pairJobId, setPairJobId] = useState<string | null>(null);
  const [createdRunId, setCreatedRunId] = useState<string | null>(null);

  const steps = getSteps(modelType);
  const sidebarSteps = getSidebarSteps(modelType);
  const stepIndex = steps.indexOf(step);

  // ── Derived: is a model selected? ──
  const hasModel = modelType === 'classical' ? !!classicalModelId : !!selectedModel;
  const modelDisplayName = modelType === 'classical'
    ? (CLASSICAL_MODELS.find(m => m.id === classicalModelId)?.name || '—')
    : (selectedModel?.name || '—');
  const modelProviderDisplay = modelType === 'classical'
    ? 'Local'
    : (selectedModel?.providerLabel || '—');

  // ── Fetch digest when entering purpose step ──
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

  useEffect(() => { if (step === 'purpose' && modelType !== 'classical' && !digest && !isLoadingDigest) fetchDigest(); }, [step, modelType, digest, isLoadingDigest, fetchDigest]);

  // ── Fetch columns when entering ML config step ──
  const fetchColumns = useCallback(async () => {
    if (selectedData.length === 0 || isLoadingColumns) return;
    setIsLoadingColumns(true);
    try {
      const source = selectedData[0];
      const resp = await fetch(`/api/datasets?userId=${userId}&limit=200`);
      if (resp.ok) {
        const data = await resp.json();
        const ds = (data.datasets || []).find((d: any) => d.id === source.id);
        if (ds?.schema && Array.isArray(ds.schema)) {
          setAvailableColumns(ds.schema.map((col: any) => col.name || col.column_name || col).filter(Boolean));
        }
      }
    } catch { /* columns will be empty — user can type manually */ }
    finally { setIsLoadingColumns(false); }
  }, [selectedData, userId, isLoadingColumns]);

  // Fetch columns when classical user enters the data step and has selected a dataset
  useEffect(() => {
    if (step === 'data' && modelType === 'classical' && selectedData.length > 0 && availableColumns.length === 0) fetchColumns();
  }, [step, modelType, selectedData.length, availableColumns.length, fetchColumns]);

  // ── Validation ──
  const canAdvance = () => {
    switch (step) {
      case 'name': return !!name.trim() && !!outputFolder;
      case 'model': return hasModel;
      case 'data':
        if (modelType === 'classical') {
          const task = ML_TASKS.find(t => t.id === mlConfig.taskType);
          if (task?.needsTarget && !mlConfig.targetColumn) return false;
          if (mlConfig.taskType === 'forecasting' && !mlConfig.timeColumn) return false;
        }
        return true;
      case 'purpose': return selectedPurposes.length > 0;
      case 'review': return true;
    }
  };

  // ── Navigate ──
  const goToStep = (target: WizardStep) => {
    const targetIdx = steps.indexOf(target);
    if (targetIdx < stepIndex) setStep(target);
  };

  // ── Create ──
  const handleCreate = useCallback(async () => {
    if (!name.trim() || !hasModel || !outputFolder) return;
    setIsCreating(true);
    const trimmedName = name.trim();

    try {
      // Build metadata with full model info
      const metadata: TrainingRunMetadata = {
        base_model: modelType === 'classical' ? (classicalModelId || '') : (selectedModel?.id || ''),
        base_model_name: modelDisplayName,
        provider: modelType === 'classical' ? 'local' : (selectedModel?.provider || 'unknown'),
        provider_label: modelProviderDisplay,
        model_family: modelType === 'classical' ? 'Classical' : (selectedModel?.family || ''),
        model_params: modelType === 'classical' ? '—' : (selectedModel?.params || ''),
        context_window: modelType === 'classical' ? '—' : (selectedModel?.contextWindow || ''),
        sft_cost: modelType === 'classical' ? 'Free (local)' : (selectedModel?.sftCost || ''),
        inference_cost: modelType === 'classical' ? 'Free (local)' : (selectedModel?.inferenceCost || ''),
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
        config: modelType === 'classical' ? {
          epochs: 100,
          learning_rate: '0.1',
          batch_size: 32,
          ml_task: mlConfig.taskType,
          target_column: mlConfig.targetColumn,
          feature_columns: mlConfig.featureColumns,
          ...(mlConfig.taskType === 'forecasting' ? {
            time_column: mlConfig.timeColumn,
            forecast_horizon: mlConfig.forecastHorizon,
            forecast_frequency: mlConfig.forecastFrequency,
          } : {}),
        } : {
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

      // Create training_run directly in the selected output folder (no intermediate folder)
      const rResp = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, projectId: outputFolder.projectId, parentId: outputFolder.folderId, name: trimmedName, fileType: 'training_run', metadata }),
      });
      if (!rResp.ok) throw new Error((await rResp.json().catch(() => ({}))).error || 'Failed');
      const runData = await rResp.json();
      const runId = runData.file?.id;

      toast.success(`Training "${trimmedName}" created`);

      // ── Persist purposes to training_purposes table ──
      if (runId && selectedPurposes.length > 0) {
        try {
          await fetch('/api/studio/purpose', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'persist', userId, trainingRunId: runId, purposes: selectedPurposes }),
          });
        } catch (e) { console.warn('[TrainingWizard] Purpose persist failed:', e); }
      }

      // ── Trigger pair generation (LLM only — classical ML doesn't generate pairs) ──
      if (runId && modelType !== 'classical' && selectedData.length > 0 && selectedPurposes.length > 0) {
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
            return; // Don't call onCreated yet — wait for generation
          }
        } catch (pairErr) {
          console.warn('[TrainingWizard] Pair generation failed to enqueue, continuing:', pairErr);
        }
      }

      // If no pair generation or it failed to enqueue, complete immediately
      onCreated(runData.file);
    } catch (err: any) { toast.error(err.message || 'Failed'); }
    finally { setIsCreating(false); }
  }, [userId, name, desc, modelType, selectedModel, classicalModelId, hasModel, modelDisplayName, modelProviderDisplay, outputFolder, selectedData, selectedPurposes, onCreated, mlConfig]);

  const stepLabels = getStepLabels(modelType);
  const stepTitles = getStepTitles(modelType);
  const titleMeta = stepTitles[step];

  // ══════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════

  return (
    <>
      <style>{`.mlc-select { padding: 9px 12px; font-size: 13px; font-family: inherit; color: var(--ws-text, #1f2937); background: var(--ws-input-bg, #f9fafb); border: 1px solid var(--ws-border, #e5e7eb); border-radius: 6px; outline: none; cursor: pointer; width: 100%; box-sizing: border-box; } .mlc-select:focus { border-color: #8B5CF6; } .mlc-select option { background: var(--ws-bg-elevated, #f3f4f6); color: var(--ws-text, #1f2937); }`}</style>
      <div className={wizStyles.wizOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={wizStyles.wizModal} style={{ width: 1020, height: 720 }}>

          {/* Header */}
          <div className={wizStyles.wizHeader}>
            <div className={wizStyles.wizHeaderTitle}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
              New training run
            </div>
            <button className={wizStyles.wizHeaderClose} onClick={onClose}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          </div>

          {/* Body: Sidebar + Content */}
          <div className={wizStyles.wizBody}>

            {/* Steps sidebar */}
            <div className={wizStyles.wizSteps}>
              {sidebarSteps.map((s, i) => {
                const isGenerating = step === 'generating';
                const isActive = isGenerating ? s === 'generating' : i === stepIndex;
                const isDone = isGenerating ? s !== 'generating' : i < stepIndex;
                const canClick = isDone && !isGenerating;
                return (
                  <div key={s} className={[wizStyles.wizStepItem, isActive ? wizStyles.wizStepItemActive : '', isDone ? wizStyles.wizStepItemDone : ''].filter(Boolean).join(' ')}
                    onClick={() => canClick && goToStep(s)}>
                    <span className={wizStyles.wizStepNumber}>{isDone ? '✓' : i + 1}</span>
                    {stepLabels[s]}
                  </div>
                );
              })}
            </div>

            {/* Content */}
            <div className={wizStyles.wizContent}>
              <div className={wizStyles.wizContentInner}>
                {/* Step header — hide during generating and model step (ModelSelector has its own) */}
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
                              <svg width="16" height="16" viewBox="0 0 18 18" fill="#D4A82A"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
                              <span className={wizStyles.locationName}>{outputFolder.folderPath}</span>
                            </div>
                          ) : (
                            <div className={wizStyles.locationEmpty}>
                              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
                              <span>No location selected</span>
                            </div>
                          )}
                        </div>
                        <button className={wizStyles.locationBrowseBtn} onClick={() => setShowPicker(true)}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
                          {outputFolder ? 'Change' : 'Select folder'}
                        </button>
                      </div>
                    </div>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Model type</label>
                      <div className={styles.typeGrid}>
                        {([
                          { id: 'llm-finetune' as ModelType, title: 'LLM Fine-tune', desc: 'Language model on your domain' },
                          { id: 'classical' as ModelType, title: 'Classical ML', desc: 'Tabular classification / regression' },
                          { id: 'extraction' as ModelType, title: 'Extraction', desc: 'NER & field extraction' },
                        ]).map(opt => (
                          <div key={opt.id} className={`${styles.typeCard} ${modelType === opt.id ? styles.typeCardActive : ''}`}
                            onClick={() => { setModelType(opt.id); setSelectedModel(null); setClassicalModelId(null); }}>
                            <span className={styles.typeCardTitle}>{opt.title}</span>
                            <span className={styles.typeCardDesc}>{opt.desc}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* ── ML task type (only when classical) ── */}
                    {modelType === 'classical' && (
                      <div className={wizStyles.defFormGroup}>
                        <label className={wizStyles.defFormLabel}>ML task</label>
                        <div className={styles.typeGrid}>
                          {ML_TASKS.map(task => (
                            <div
                              key={task.id}
                              className={`${styles.typeCard} ${mlConfig.taskType === task.id ? styles.typeCardActive : ''}`}
                              onClick={() => setMlConfig(c => ({ ...c, taskType: task.id }))}
                            >
                              <span className={styles.typeCardTitle}>{task.label}</span>
                              <span className={styles.typeCardDesc}>{task.desc}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* ═══ STEP 2: Base Model — ModelSelector or Classical fallback ═══ */}
                {step === 'model' && (
                  modelType === 'classical' ? (
                    // Classical ML: simple inline list (no ModelSelector needed)
                    <>
                      <div className={wizStyles.wizStepLabel}>STEP 2</div>
                      <h2 className={wizStyles.wizStepTitle}>Select algorithm</h2>
                      <p className={wizStyles.wizStepDesc}>Choose the ML algorithm for your tabular data.</p>
                      <div className={styles.modelList}>
                        {CLASSICAL_MODELS.map(bm => (
                          <div key={bm.id} className={`${styles.modelItem} ${classicalModelId === bm.id ? styles.modelItemActive : ''}`}
                            onClick={() => setClassicalModelId(bm.id)}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                              <span className={styles.modelItemName}>{bm.name}</span>
                              <span className={styles.modelItemMeta}>{bm.meta}</span>
                            </div>
                            <span className={styles.modelItemProvider}>{bm.provider}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    // LLM Fine-tune & Extraction: full ModelSelector with 27 models
                    <ModelSelector
                      selectedModelId={selectedModel?.id || null}
                      onSelect={setSelectedModel}
                      modelType={modelType}
                    />
                  )
                )}

                {/* ═══ STEP 3: Training Data ═══ */}
                {step === 'data' && (
                  <>
                    <DataSourceSelector userId={userId} selected={selectedData} singleSelect={modelType === 'classical'} onSelectionChange={(sources) => {
                      setSelectedData(sources);
                      // Reset columns when dataset changes
                      if (modelType === 'classical') setAvailableColumns([]);
                    }} />

                    {/* ── ML: Target column picker (after dataset selected) ── */}
                    {modelType === 'classical' && selectedData.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
                        {ML_TASKS.find(t => t.id === mlConfig.taskType)?.needsTarget && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>
                              Target column
                            </label>
                            <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #9ca3af)' }}>
                              The column the model will predict.
                            </span>
                            {isLoadingColumns ? (
                              <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #9ca3af)', padding: '6px 0' }}>Loading columns…</span>
                            ) : availableColumns.length > 0 ? (
                              <select
                                className="mlc-select"
                                value={mlConfig.targetColumn}
                                onChange={e => setMlConfig(c => ({ ...c, targetColumn: e.target.value }))}
                              >
                                <option value="">Select target column</option>
                                {availableColumns.map(col => <option key={col} value={col}>{col}</option>)}
                              </select>
                            ) : (
                              <input className={wizStyles.defInput} placeholder="e.g. churn, price, category"
                                value={mlConfig.targetColumn} onChange={e => setMlConfig(c => ({ ...c, targetColumn: e.target.value }))} />
                            )}
                          </div>
                        )}
                        {mlConfig.taskType === 'forecasting' && (
                          <>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>Time column</label>
                              {availableColumns.length > 0 ? (
                                <select className="mlc-select" value={mlConfig.timeColumn}
                                  onChange={e => setMlConfig(c => ({ ...c, timeColumn: e.target.value }))}>
                                  <option value="">Select time column</option>
                                  {availableColumns.map(col => <option key={col} value={col}>{col}</option>)}
                                </select>
                              ) : (
                                <input className={wizStyles.defInput} placeholder="e.g. date, timestamp"
                                  value={mlConfig.timeColumn} onChange={e => setMlConfig(c => ({ ...c, timeColumn: e.target.value }))} />
                              )}
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>Frequency</label>
                                <select className="mlc-select" value={mlConfig.forecastFrequency}
                                  onChange={e => setMlConfig(c => ({ ...c, forecastFrequency: e.target.value as any }))}>
                                  <option value="daily">Daily</option>
                                  <option value="weekly">Weekly</option>
                                  <option value="monthly">Monthly</option>
                                  <option value="yearly">Yearly</option>
                                </select>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #6b7280)' }}>Horizon</label>
                                <input className={wizStyles.defInput} type="number" min={1} max={365}
                                  value={mlConfig.forecastHorizon}
                                  onChange={e => setMlConfig(c => ({ ...c, forecastHorizon: Math.max(1, parseInt(e.target.value) || 1) }))} />
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* ═══ STEP 4: Purpose (LLM/Extraction only — classical skips to review) ═══ */}
                {step === 'purpose' && modelType !== 'classical' && (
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
                            selectedModel?.provider || (modelType === 'classical' ? 'local' : undefined),
                            selectedModel?.id || classicalModelId || undefined,
                            darkMode,
                          );
                          return iconSrc ? <Image src={iconSrc} alt="" width={16} height={16} style={{ borderRadius: 2, flexShrink: 0 }} /> : null;
                        })()}
                        {modelDisplayName} · {modelProviderDisplay}
                      </span>
                    </div>
                    {modelType !== 'classical' && selectedModel && (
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
                    {modelType === 'classical' ? (
                      <>
                        <div className={styles.reviewRow}>
                          <span className={styles.reviewLabel}>Task</span>
                          <span className={styles.reviewValue}>{ML_TASKS.find(t => t.id === mlConfig.taskType)?.label || mlConfig.taskType}</span>
                        </div>
                        {mlConfig.targetColumn && (
                          <div className={styles.reviewRow}>
                            <span className={styles.reviewLabel}>Target</span>
                            <span className={styles.reviewValue}>{mlConfig.targetColumn}</span>
                          </div>
                        )}
                        {mlConfig.taskType === 'forecasting' && (
                          <>
                            <div className={styles.reviewRow}>
                              <span className={styles.reviewLabel}>Time column</span>
                              <span className={styles.reviewValue}>{mlConfig.timeColumn || '—'}</span>
                            </div>
                            <div className={styles.reviewRow}>
                              <span className={styles.reviewLabel}>Horizon</span>
                              <span className={styles.reviewValue}>{mlConfig.forecastHorizon} {mlConfig.forecastFrequency}</span>
                            </div>
                          </>
                        )}
                      </>
                    ) : (
                      <>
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
                      </>
                    )}
                    {desc && (
                      <div className={styles.reviewRow}>
                        <span className={styles.reviewLabel}>Description</span>
                        <span className={styles.reviewValue}>{desc}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* ═══ STEP 6: GENERATING (post-creation) ═══ */}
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
                    {modelType === 'classical' ? 'Training model — this may take a moment…' : 'Generating training pairs — this may take a minute…'}
                  </div>
                ) : (
                  <>
                    {stepIndex > 0 && (
                      <button className={wizStyles.wizFooterBtn} onClick={() => setStep(steps[stepIndex - 1])} style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
                        Back
                      </button>
                    )}
                    {step === 'review' ? (
                      <button className={wizStyles.wizFooterBtnPrimary} onClick={handleCreate} disabled={isCreating} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isCreating ? <><div className={styles.spinner} style={{ width: 14, height: 14 }} /> Creating…</> : (
                          <><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>Create training</>
                        )}
                      </button>
                    ) : (
                      <button className={wizStyles.wizFooterBtnPrimary} onClick={() => setStep(steps[stepIndex + 1])} disabled={!canAdvance()} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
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