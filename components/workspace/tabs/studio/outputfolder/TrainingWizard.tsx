// components/workspace/tabs/studio/outputfolder/TrainingWizard.tsx — FINAL v4
/**
 * Training Wizard — Sidebar steps, lifted purpose state.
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
import wizStyles from '../../modelmanager/modelmanager.module.css';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type ModelType = 'llm-finetune' | 'classical' | 'extraction';

interface TrainingRunMetadata {
  base_model: string;
  provider: string;
  model_type: ModelType;
  status: 'queued';
  progress: 0;
  data_sources: Array<{ id: string; name: string; type: string; sourceType?: string; rows?: number }>;
  purposes: Array<{ id: string; title: string; taskType: string; systemPrompt: string; inputTemplate: string; outputFormat: string; source: string }>;
  config: { epochs: number; learning_rate: string; batch_size: number };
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

const BASE_MODELS: Record<ModelType, Array<{ id: string; name: string; provider: string; meta: string }>> = {
  'llm-finetune': [
    { id: 'gpt-4o-mini', name: 'GPT-4o mini', provider: 'openai', meta: 'OpenAI · Fast · ~$8/M tokens' },
    { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai', meta: 'OpenAI · Powerful · ~$25/M tokens' },
    { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', provider: 'google', meta: 'Google · Fast · Cost-efficient' },
    { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', provider: 'google', meta: 'Google · Advanced reasoning' },
    { id: 'claude-haiku', name: 'Claude Haiku', provider: 'anthropic', meta: 'Anthropic · Fast · Efficient' },
    { id: 'llama-3.1-8b', name: 'Llama 3.1 8B', provider: 'meta', meta: 'Meta · Open source · Self-hosted' },
    { id: 'mistral-7b', name: 'Mistral 7B', provider: 'mistral', meta: 'Mistral · Open source · Efficient' },
  ],
  classical: [
    { id: 'xgboost', name: 'XGBoost', provider: 'local', meta: 'Gradient boosting · Tabular data' },
    { id: 'random-forest', name: 'Random Forest', provider: 'local', meta: 'Ensemble · Robust · Interpretable' },
    { id: 'lightgbm', name: 'LightGBM', provider: 'local', meta: 'Microsoft · Fast · Large datasets' },
    { id: 'linear', name: 'Linear / Logistic', provider: 'local', meta: 'Simple · Baseline · Interpretable' },
  ],
  extraction: [
    { id: 'gpt-4o-mini', name: 'GPT-4o mini', provider: 'openai', meta: 'OpenAI · Good for extraction' },
    { id: 'llama-3.1-8b', name: 'Llama 3.1 8B', provider: 'meta', meta: 'Meta · Good for NER' },
    { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash', provider: 'google', meta: 'Google · Fast extraction' },
  ],
};

const STEPS: WizardStep[] = ['name', 'model', 'data', 'purpose', 'review'];
const SIDEBAR_STEPS: WizardStep[] = ['name', 'model', 'data', 'purpose', 'review', 'generating'];

const STEP_LABELS: Record<WizardStep, string> = {
  name: 'Name & Location', model: 'Base Model', data: 'Training Data', purpose: 'Purpose', review: 'Review', generating: 'Generating',
};

const STEP_TITLES: Record<WizardStep, { title: string; desc: string }> = {
  name:       { title: 'Name & location', desc: 'Name your training run and select the output folder.' },
  model:      { title: 'Select base model', desc: 'Choose the foundation model to fine-tune.' },
  data:       { title: 'Select training data', desc: 'Choose datasets, knowledge, or twin graph data to train on.' },
  purpose:    { title: 'Define purpose', desc: 'Select and customize what your fine-tuned model will do.' },
  review:     { title: 'Review & create', desc: 'Confirm your configuration and start the training run.' },
  generating: { title: 'Generating pairs', desc: 'Creating training data from your sources and purposes.' },
};

function providerLabel(p: string) {
  return ({ openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic', meta: 'Meta', mistral: 'Mistral', local: 'Local' } as Record<string, string>)[p] || p;
}

function typeLabel(t: ModelType) {
  return t === 'llm-finetune' ? 'LLM Fine-tune' : t === 'classical' ? 'Classical ML' : 'Extraction / NER';
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function TrainingWizard({ userId, onCreated, onClose }: TrainingWizardProps) {
  const [step, setStep] = useState<WizardStep>('name');

  // ── Step 1 ──
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [modelType, setModelType] = useState<ModelType>('llm-finetune');
  const [outputFolder, setOutputFolder] = useState<LocationSelection | null>(null);
  const [folderName, setFolderName] = useState('');
  const [showPicker, setShowPicker] = useState(false);

  // ── Step 2 ──
  const [baseModel, setBaseModel] = useState<string | null>(null);

  // ── Step 3 ──
  const [selectedData, setSelectedData] = useState<SelectedDataSource[]>([]);

  // ── Step 4: LIFTED STATE — survives PurposeConfigurator unmount ──
  const [selectedPurposes, setSelectedPurposes] = useState<PurposeSuggestion[]>([]);
  const [purposeSuggestions, setPurposeSuggestions] = useState<PurposeAPIResponse | null>(null);
  const [manualPurposes, setManualPurposes] = useState<PurposeSuggestion[]>([]);

  // ── Digest (Capa 1) ──
  const [digest, setDigest] = useState<string | null>(null);
  const [isLoadingDigest, setIsLoadingDigest] = useState(false);

  // ── Creation ──
  const [isCreating, setIsCreating] = useState(false);
  const [pairJobId, setPairJobId] = useState<string | null>(null);
  const [createdRunId, setCreatedRunId] = useState<string | null>(null);

  const stepIndex = STEPS.indexOf(step);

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

  useEffect(() => { if (step === 'purpose' && !digest && !isLoadingDigest) fetchDigest(); }, [step, digest, isLoadingDigest, fetchDigest]);

  // ── Validation ──
  const canAdvance = () => {
    switch (step) {
      case 'name': return !!name.trim() && !!outputFolder;
      case 'model': return !!baseModel;
      case 'data': return true;
      case 'purpose': return selectedPurposes.length > 0;
      case 'review': return true;
    }
  };

  // ── Navigate ──
  const goToStep = (target: WizardStep) => {
    const targetIdx = STEPS.indexOf(target);
    if (targetIdx < stepIndex) setStep(target);
  };

  // ── Create ──
  const handleCreate = useCallback(async () => {
    if (!name.trim() || !baseModel || !outputFolder) return;
    setIsCreating(true);
    const bm = BASE_MODELS[modelType].find(b => b.id === baseModel);
    const trimmedName = name.trim();
    const actualFolderName = folderName.trim() || trimmedName;
    try {
      const fResp = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, projectId: outputFolder.projectId, parentId: outputFolder.folderId, name: actualFolderName, fileType: 'folder', metadata: { is_training_folder: true, model_type: modelType } }) });
      if (!fResp.ok) throw new Error((await fResp.json().catch(() => ({}))).error || 'Failed to create folder');
      const fId = (await fResp.json()).file?.id;
      if (!fId) throw new Error('No folder ID');

      const metadata: TrainingRunMetadata = {
        base_model: bm?.name || baseModel, provider: bm?.provider || 'unknown', model_type: modelType, status: 'queued', progress: 0,
        data_sources: selectedData.map(d => ({ id: d.id, name: d.name, type: d.type, sourceType: d.sourceType, rows: d.count })),
        purposes: selectedPurposes.map(p => ({ id: p.id, title: p.title, taskType: p.taskType, systemPrompt: p.systemPrompt, inputTemplate: p.inputTemplate, outputFormat: p.outputFormat, source: p.source || 'auto' })),
        config: { epochs: modelType === 'classical' ? 100 : 5, learning_rate: modelType === 'classical' ? '0.1' : '2e-5', batch_size: modelType === 'classical' ? 32 : 16 },
        metrics: {}, description: desc.trim(), started_at: null, completed_at: null,
        output_folder: { ...outputFolder, folderId: fId, folderPath: `${outputFolder.folderPath}/${actualFolderName}` },
      };
      const rResp = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, projectId: outputFolder.projectId, parentId: fId, name: trimmedName, fileType: 'training_run', metadata }) });
      if (!rResp.ok) throw new Error((await rResp.json().catch(() => ({}))).error || 'Failed');
      const runData = await rResp.json();
      const runId = runData.file?.id;

      toast.success(`Training "${trimmedName}" created`);

      // ── Trigger pair generation if we have data + purposes ──
      if (runId && selectedData.length > 0 && selectedPurposes.length > 0) {
        try {
          const pairResp = await fetch('/api/studio/pairs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              trainingRunId: runId,
              purposes: selectedPurposes.map(p => ({
                id: p.id, title: p.title, taskType: p.taskType,
                systemPrompt: p.systemPrompt, inputTemplate: p.inputTemplate, outputFormat: p.outputFormat,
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
  }, [userId, name, desc, folderName, modelType, baseModel, outputFolder, selectedData, selectedPurposes, onCreated]);

  const titleMeta = STEP_TITLES[step];

  // ══════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════

  return (
    <>
      <div className={wizStyles.wizOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={wizStyles.wizModal} style={{ width: 920, height: 640 }}>

          {/* Header */}
          <div className={wizStyles.wizHeader}>
            <div className={wizStyles.wizHeaderTitle}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round">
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
                {/* Step header — hide during generating */}
                {step !== 'generating' && (
                  <>
                    <div className={wizStyles.wizStepLabel}>STEP {stepIndex + 1}</div>
                    <h2 className={wizStyles.wizStepTitle}>{titleMeta.title}</h2>
                    <p className={wizStyles.wizStepDesc}>{titleMeta.desc}</p>
                  </>
                )}

                {/* ═══ STEP 1 ═══ */}
                {step === 'name' && (
                  <>
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Training name</label>
                      <input className={wizStyles.defInput} placeholder="e.g. Customer Intent Classifier" value={name}
                        onChange={e => { setName(e.target.value); if (!folderName || folderName === name) setFolderName(e.target.value); }} autoFocus />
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
                    {outputFolder && (
                      <div className={wizStyles.defFormGroup}>
                        <label className={wizStyles.defFormLabel}>Folder name</label>
                        <input className={wizStyles.defInput} placeholder="e.g. customer-intent-v1" value={folderName} onChange={e => setFolderName(e.target.value)} />
                        <span className={wizStyles.adFieldHint}>{outputFolder.folderPath}/{folderName.trim() || name.trim() || '…'}</span>
                      </div>
                    )}
                    <div className={wizStyles.defFormGroup}>
                      <label className={wizStyles.defFormLabel}>Model type</label>
                      <div className={styles.typeGrid}>
                        {([
                          { id: 'llm-finetune' as ModelType, title: 'LLM Fine-tune', desc: 'Language model on your domain' },
                          { id: 'classical' as ModelType, title: 'Classical ML', desc: 'Tabular classification / regression' },
                          { id: 'extraction' as ModelType, title: 'Extraction', desc: 'NER & field extraction' },
                        ]).map(opt => (
                          <div key={opt.id} className={`${styles.typeCard} ${modelType === opt.id ? styles.typeCardActive : ''}`} onClick={() => { setModelType(opt.id); setBaseModel(null); }}>
                            <span className={styles.typeCardTitle}>{opt.title}</span>
                            <span className={styles.typeCardDesc}>{opt.desc}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* ═══ STEP 2 ═══ */}
                {step === 'model' && (
                  <div className={styles.modelList}>
                    {BASE_MODELS[modelType].map(bm => (
                      <div key={bm.id} className={`${styles.modelItem} ${baseModel === bm.id ? styles.modelItemActive : ''}`} onClick={() => setBaseModel(bm.id)}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
                          <span className={styles.modelItemName}>{bm.name}</span>
                          <span className={styles.modelItemMeta}>{bm.meta}</span>
                        </div>
                        <span className={styles.modelItemProvider}>{providerLabel(bm.provider)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* ═══ STEP 3 ═══ */}
                {step === 'data' && <DataSourceSelector userId={userId} selected={selectedData} onSelectionChange={setSelectedData} />}

                {/* ═══ STEP 4: Purpose (lifted state) ═══ */}
                {step === 'purpose' && (
                  <PurposeConfigurator
                    userId={userId}
                    digest={digest || ''}
                    baseModel={BASE_MODELS[modelType].find(b => b.id === baseModel)?.name || baseModel || ''}
                    modelType={modelType}
                    provider={BASE_MODELS[modelType].find(b => b.id === baseModel)?.provider || ''}
                    selected={selectedPurposes}
                    onSelectionChange={setSelectedPurposes}
                    suggestions={purposeSuggestions}
                    onSuggestionsChange={setPurposeSuggestions}
                    manualPurposes={manualPurposes}
                    onManualPurposesChange={setManualPurposes}
                  />
                )}

                {/* ═══ STEP 5 ═══ */}
                {step === 'review' && (
                  <div className={styles.reviewSection}>
                    <div className={styles.reviewRow}><span className={styles.reviewLabel}>Name</span><span className={styles.reviewValue}>{name}</span></div>
                    <div className={styles.reviewRow}><span className={styles.reviewLabel}>Type</span><span className={styles.reviewValue}>{typeLabel(modelType)}</span></div>
                    <div className={styles.reviewRow}><span className={styles.reviewLabel}>Base model</span><span className={styles.reviewValue}>{BASE_MODELS[modelType].find(b => b.id === baseModel)?.name || '—'} · {providerLabel(BASE_MODELS[modelType].find(b => b.id === baseModel)?.provider || '')}</span></div>
                    <div className={styles.reviewRow}><span className={styles.reviewLabel}>Output</span><span className={styles.reviewValue}>{outputFolder?.folderPath || '—'}/{folderName.trim() || name.trim()}</span></div>
                    <div className={styles.reviewRow}><span className={styles.reviewLabel}>Data</span><span className={styles.reviewValue}>{selectedData.length > 0 ? [selectedData.filter(s => s.sourceType === 'dataset').length > 0 && `${selectedData.filter(s => s.sourceType === 'dataset').length} datasets`, selectedData.filter(s => s.sourceType === 'knowledge').length > 0 && `${selectedData.filter(s => s.sourceType === 'knowledge').length} knowledge`, selectedData.filter(s => s.sourceType === 'twin').length > 0 && `${selectedData.filter(s => s.sourceType === 'twin').length} twin types`].filter(Boolean).join(' · ') : 'None'}</span></div>
                    <div className={styles.reviewRow}>
                      <span className={styles.reviewLabel}>Purpose</span>
                      <span className={styles.reviewValue}>
                        {selectedPurposes.length > 0 ? selectedPurposes.map(p => p.title).join(', ') : 'None'}
                        {selectedPurposes.length > 0 && (
                          <span style={{ opacity: 0.5, marginLeft: 6, fontSize: 11 }}>
                            ({[selectedPurposes.filter(p => p.source === 'auto').length > 0 && `${selectedPurposes.filter(p => p.source === 'auto').length} AI`, selectedPurposes.filter(p => p.source === 'manual').length > 0 && `${selectedPurposes.filter(p => p.source === 'manual').length} custom`].filter(Boolean).join(' + ')})
                          </span>
                        )}
                      </span>
                    </div>
                    {selectedPurposes.length > 0 && <div className={styles.reviewRow}><span className={styles.reviewLabel}>Task</span><span className={styles.reviewValue}>{selectedPurposes.map(p => p.taskType).join(', ')}</span></div>}
                    {desc && <div className={styles.reviewRow}><span className={styles.reviewLabel}>Description</span><span className={styles.reviewValue}>{desc}</span></div>}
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
                      <button className={wizStyles.wizFooterBtnPrimary} onClick={handleCreate} disabled={isCreating} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isCreating ? <><div className={styles.spinner} style={{ width: 14, height: 14 }} /> Creating…</> : (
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