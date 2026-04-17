// components/workspace/tabs/studio/StudioTab.tsx — v6.0
/**
 * Training Studio Tab — LLM Fine-tuning + Classical ML.
 *
 * LIST VIEW: Models table with stats, filters, search.
 * DETAIL VIEW (dynamic tabs per model_type):
 *   LLM:      Overview, Training Data, Purposes, Training, Playground, API & Export
 *   Classical: Overview, Data Preview, Training, Results, Deploy
 *
 * Wizard lives in ./outputfolder/TrainingWizard.tsx
 * LLM components: ./data/, ./training/, ./playground/, ./export/
 * ML components:  ./classical/
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '../../WorkspaceShell';
import TrainingWizard from './outputfolder/TrainingWizard';
import type { ModelType } from './outputfolder/TrainingWizard';
import TrainingDataTab from './data/TrainingDataTab';
import TrainingPanel from './training/TrainingPanel';
import { PlaygroundTab } from './playground';
import { ApiExportTab } from './export';
import ClassicalOverview from './classical/ClassicalOverview';
import DataPreviewTab from './classical/DataPreviewTab';
import ClassicalTrainingPanel from './classical/ClassicalTrainingPanel';
import ResultsTab from './classical/ResultsTab';
import DeployTab from './classical/DeployTab';
import Image from 'next/image';
import styles from './studio.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { getModelIconPath } from './modelIcons';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'models' | 'runs' | 'endpoints' | 'playground';
type FilterTab = 'all' | 'ready' | 'training' | 'failed';
type DetailTab = 'overview' | 'training-data' | 'purposes' | 'training' | 'playground' | 'api'
              | 'data-preview' | 'results' | 'deploy';
type TrainingStatus = 'queued' | 'training' | 'ready' | 'failed';

interface PurposeMetadata {
  id: string;
  title: string;
  taskType: string;
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
  source: string;
}

interface TrainingJobMetadata {
  externalJobId?: string;
  fineTunedModelId?: string;
  provider?: string;
  status?: string;
  startedAt?: string;
  completedAt?: string;
  config?: { baseModel?: string; [key: string]: any };
  costEstimate?: number;
  pairCount?: number;
  estimatedTokens?: number;
  metrics?: { trainingLoss?: number; stepNumber?: number; totalSteps?: number };
}

interface TrainingRunMetrics {
  accuracy?: number;
  loss?: number;
  f1?: number;
  epochs_completed?: number;
  total_pairs?: number;
  total_tokens?: number;
  avg_quality?: number;
  generation_duration_ms?: number;
  phase_breakdown?: { seed: number; expand: number; diversify: number };
  fine_tuned_model_id?: string;
  training_loss?: number;
  validation_loss?: number;
  // Classical ML metrics
  rmse?: number;
  cluster_count?: number;
  anomaly_count?: number;
  feature_importance?: Array<{ name: string; score: number }>;
}

interface TrainingRunMetadata {
  base_model: string;
  base_model_name?: string;
  provider: string;
  provider_label?: string;
  model_family?: string;
  model_type: ModelType;
  status: TrainingStatus;
  progress: number;
  data_sources: Array<{ id: string; name: string; type: string; sourceType?: string; rows?: number }>;
  purposes: PurposeMetadata[];
  config: { epochs: number; learning_rate: string; batch_size: number };
  metrics: TrainingRunMetrics;
  description: string;
  started_at: string | null;
  completed_at: string | null;
  output_folder: { projectId: string; projectName: string; folderId: string | null; folderPath: string };
  training_job?: TrainingJobMetadata;
}

interface TrainingRun {
  id: string;
  name: string;
  type: string;
  project_id: string;
  parent_id: string | null;
  metadata: TrainingRunMetadata;
  created_at: string;
  updated_at: string;
  user_projects?: { name: string; space: string };
}

// ============================================================================
// HELPERS
// ============================================================================

function formatDate(d: string) {
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatDateShort(d: string) {
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function typeLabel(t: ModelType) {
  return t === 'llm-finetune' ? 'LLM Fine-tune' : t === 'classical' ? 'Classical ML' : 'Extraction / NER';
}

function typeStyle(t: ModelType) {
  return t === 'llm-finetune' ? styles.modelIconLLM : t === 'classical' ? styles.modelIconClassical : styles.modelIconExtraction;
}

function providerLabel(p: string) {
  return ({ openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic', meta: 'Meta', mistral: 'Mistral', local: 'Local' } as Record<string, string>)[p] || p;
}

function TypeIcon({ type, size = 18 }: { type: ModelType; size?: number }) {
  const s = { width: size, height: size };
  if (type === 'llm-finetune') return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 2v14M5 5l4-3 4 3M5 13l4 3 4-3" /><circle cx="9" cy="9" r="2" /></svg>;
  if (type === 'classical') return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 14l4-5 3 3 5-7" /><path d="M12 5h3v3" /></svg>;
  return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M5 7h8M5 10h5" /><path d="M14 10l-2 2-2-2" strokeWidth="1.5" /></svg>;
}

function BrandIcon({ meta, size = 16, darkMode }: { meta: { base_model?: string; provider?: string; model_family?: string; base_model_name?: string }; size?: number; darkMode?: boolean }) {
  const iconSrc = getModelIconPath(meta.model_family, meta.provider, meta.base_model, darkMode);
  if (!iconSrc) return null;
  return <Image src={iconSrc} alt="" width={size} height={size} style={{ borderRadius: 2, flexShrink: 0 }} />;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

// Detail tab config — dynamic per model type
const ICON = {
  overview:  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>,
  table:     <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M6 6v7" /></svg>,
  target:    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="3" /><circle cx="8" cy="8" r="0.5" fill="currentColor" /></svg>,
  training:  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 12l3-4 3 2 4-6" /><path d="M10 4h4v4" /></svg>,
  play:      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 13V3l10 5-10 5z" /></svg>,
  code:      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 4l-2 4 2 4M12 4l2 4-2 4M9 2l-2 12" /></svg>,
  results:   <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 14V8h3v6H2zM7 14V5h3v9H7zM12 14V2h3v12h-3z" /></svg>,
  deploy:    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 5l3-3 3 3" /></svg>,
};

function getDetailTabs(mt: ModelType): Array<{ id: DetailTab; label: string; icon: React.ReactNode }> {
  if (mt === 'classical') {
    return [
      { id: 'overview',      label: 'Overview',      icon: ICON.overview },
      { id: 'data-preview',  label: 'Data',          icon: ICON.table },
      { id: 'training',      label: 'Training',      icon: ICON.training },
      { id: 'results',       label: 'Results',       icon: ICON.results },
      { id: 'deploy',        label: 'Deploy',        icon: ICON.deploy },
    ];
  }
  // LLM fine-tune & extraction
  return [
    { id: 'overview',       label: 'Overview',      icon: ICON.overview },
    { id: 'training-data',  label: 'Training Data', icon: ICON.table },
    { id: 'purposes',       label: 'Purposes',      icon: ICON.target },
    { id: 'training',       label: 'Training',      icon: ICON.training },
    { id: 'playground',     label: 'Playground',     icon: ICON.play },
    { id: 'api',            label: 'API & Export',   icon: ICON.code },
  ];
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function StudioTab({ deepState }: { deepState?: Record<string, any> }) {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent } = useWorkspace();
  const { darkMode } = useDarkMode();

  // ── List view state ──
  const [topTab, setTopTab] = useState<TopTab>('models');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [runs, setRuns] = useState<TrainingRun[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // ── Detail view state ──
  const [selectedRun, setSelectedRun] = useState<TrainingRun | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [showWizard, setShowWizard] = useState(false);

  // ── Purpose editing ──
  const [editingPurposeId, setEditingPurposeId] = useState<string | null>(null);
  const [editPurposeData, setEditPurposeData] = useState<Partial<PurposeMetadata>>({});
  const [isSavingPurpose, setIsSavingPurpose] = useState(false);

  // ── Fetch ──
  const fetchRuns = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const r = await fetch(`/api/projects?userId=${userId}&scope=training_runs`);
      const d = r.ok ? await r.json() : { runs: [] };
      setRuns(d.runs || []);
    } catch { setRuns([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { if (isLoaded && userId) fetchRuns(); }, [isLoaded, userId, fetchRuns]);

  // ── Auto-refresh while training is active ──
  useEffect(() => {
    if (!selectedRun) return;
    const tj = selectedRun.metadata?.training_job;
    const isActive = tj?.status === 'running' || tj?.status === 'queued' || tj?.status === 'validating';
    if (!isActive) return;
    const interval = setInterval(() => fetchRuns(), 15000);
    return () => clearInterval(interval);
  }, [selectedRun, fetchRuns]);

  // ── Handlers ──
  const handleWizardCreated = useCallback((run: any) => {
    setShowWizard(false);
    fetchRuns();
    if (run?.id) {
      const mt = run.metadata?.model_type || 'llm-finetune';
      const initialTab: DetailTab = mt === 'classical' ? 'overview' : 'training-data';
      const enrichedRun = runs.find(r => r.id === run.id);
      if (enrichedRun) {
        setSelectedRun(enrichedRun);
        setDetailTab(initialTab);
      } else {
        setTimeout(async () => {
          const r = await fetch(`/api/projects?userId=${userId}&scope=training_runs`);
          const d = r.ok ? await r.json() : { runs: [] };
          const freshRuns = d.runs || [];
          setRuns(freshRuns);
          const created = freshRuns.find((rr: TrainingRun) => rr.id === run.id);
          if (created) {
            setSelectedRun(created);
            setDetailTab(initialTab);
          }
        }, 500);
      }
      trackRecent({
        key: `training:${run.id}`,
        iconType: 'studio',
        label: run.name || 'Training run',
        path: `Studio > ${run.name || 'Training'}`,
        color: '#8B5CF6',
        nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } },
      });
    }
  }, [fetchRuns, trackRecent, runs, userId]);

  const selectRun = useCallback((run: TrainingRun) => {
    setSelectedRun(run);
    const mt = run.metadata?.model_type || 'llm-finetune';
    const tj = run.metadata?.training_job;
    const isTraining = tj?.status === 'running' || tj?.status === 'queued' || tj?.status === 'validating';

    if (mt === 'classical') {
      const hasResults = run.metadata?.metrics?.accuracy !== undefined || run.metadata?.metrics?.loss !== undefined
            || run.metadata?.metrics?.rmse !== undefined || run.metadata?.metrics?.cluster_count !== undefined
            || run.metadata?.metrics?.anomaly_count !== undefined || (run.metadata?.metrics?.feature_importance || []).length > 0;
      if (isTraining) setDetailTab('training');
      else if (hasResults) setDetailTab('results');
      else setDetailTab('overview');
    } else {
      const hasPairs = (run.metadata?.metrics?.total_pairs || 0) > 0;
      const hasModel = tj?.fineTunedModelId || run.metadata?.metrics?.fine_tuned_model_id;
      if (isTraining) setDetailTab('training');
      else if (hasModel) setDetailTab('training');
      else if (hasPairs) setDetailTab('training-data');
      else setDetailTab('overview');
    }

    trackRecent({
      key: `training:${run.id}`,
      iconType: 'studio',
      label: run.name,
      path: `Studio > ${run.name}`,
      color: '#8B5CF6',
      nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } },
    });
  }, [trackRecent]);

  // ── Deep state: auto-select a run when navigated from Files or recents ──
  useEffect(() => {
    if (!deepState?.runId || runs.length === 0) return;
    const target = runs.find(r => r.id === deepState.runId);
    if (target && selectedRun?.id !== deepState.runId) {
      selectRun(target);
    }
  }, [deepState?.runId, runs, selectedRun?.id, selectRun]);

  // ── Purpose editing ──
  const startEditPurpose = useCallback((purpose: PurposeMetadata) => {
    setEditingPurposeId(purpose.id);
    setEditPurposeData({
      title: purpose.title,
      systemPrompt: purpose.systemPrompt,
      inputTemplate: purpose.inputTemplate,
      outputFormat: purpose.outputFormat,
      taskType: purpose.taskType,
    });
  }, []);

  const cancelEditPurpose = useCallback(() => {
    setEditingPurposeId(null);
    setEditPurposeData({});
  }, []);

  const savePurpose = useCallback(async () => {
    if (!selectedRun || !editingPurposeId) return;
    setIsSavingPurpose(true);
    try {
      const updates: Record<string, any> = {};
      if (editPurposeData.title !== undefined) updates.title = editPurposeData.title;
      if (editPurposeData.systemPrompt !== undefined) updates.system_prompt = editPurposeData.systemPrompt;
      if (editPurposeData.inputTemplate !== undefined) updates.input_template = editPurposeData.inputTemplate;
      if (editPurposeData.outputFormat !== undefined) updates.output_format = editPurposeData.outputFormat;
      if (editPurposeData.taskType !== undefined) updates.task_type = editPurposeData.taskType;

      const res = await fetch('/api/studio/purpose', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          purposeId: editingPurposeId,
          trainingRunId: selectedRun.id,
          updates,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save');
      }

      const m = runs.find(r => r.id === selectedRun.id) || selectedRun;
      const meta = { ...m.metadata };
      meta.purposes = (meta.purposes || []).map(p =>
        p.id === editingPurposeId ? { ...p, ...editPurposeData } : p
      );

      setRuns(prev => prev.map(r =>
        r.id === m.id ? { ...r, metadata: meta } : r
      ));
      setEditingPurposeId(null);
      setEditPurposeData({});
      toast.success('Purpose updated');
    } catch (err: any) {
      toast.error(err.message || 'Failed to save purpose');
    } finally {
      setIsSavingPurpose(false);
    }
  }, [selectedRun, editingPurposeId, editPurposeData, userId, runs]);

  // ── Derived ──
  const filtered = runs.filter(r => {
    if (filterTab !== 'all' && r.metadata?.status !== filterTab) return false;
    if (searchQuery && !r.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  const listStats = {
    total: runs.length,
    ready: runs.filter(r => r.metadata?.status === 'ready').length,
    training: runs.filter(r => r.metadata?.status === 'training' || r.metadata?.status === 'queued').length,
    datasets: runs.reduce((s, r) => s + (r.metadata?.data_sources?.length || 0), 0),
  };

  if (!isLoaded) {
    return (
      <div className={styles.container}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}>
          <div className={styles.spinner} /> Loading…
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // DETAIL VIEW
  // ══════════════════════════════════════════════════════════════

  if (selectedRun) {
    const m = runs.find(r => r.id === selectedRun.id) || selectedRun;
    const meta = m.metadata || {} as TrainingRunMetadata;
    const st = meta.status || 'queued';
    const metrics = meta.metrics || {};
    const purposes = meta.purposes || [];

    return (
      <div className={styles.container}>

        {/* ═══ HEADER ═══ */}
        <div className={styles.detailHeader}>
          <button className={styles.detailBackBtn} onClick={() => { setSelectedRun(null); fetchRuns(); }}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 3L5 8l5 5" /></svg>
          </button>
          {(() => {
            const brandSrc = getModelIconPath(meta.model_family, meta.provider, meta.base_model, darkMode);
            return brandSrc ? (
              <div className={styles.modelIcon} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <Image src={brandSrc} alt="" width={20} height={20} style={{ borderRadius: 2 }} />
              </div>
            ) : (
              <div className={`${styles.modelIcon} ${typeStyle(meta.model_type || 'llm-finetune')}`}>
                <TypeIcon type={meta.model_type || 'llm-finetune'} />
              </div>
            );
          })()}
          <div className={styles.detailTitleGroup}>
            <h2 className={styles.detailTitle}>{m.name}</h2>
            <span className={styles.detailMeta}>
              {typeLabel(meta.model_type || 'llm-finetune')} · {meta.base_model_name || meta.base_model || '—'} · {providerLabel(meta.provider || '')} · {formatDateShort(m.created_at)}
            </span>
          </div>
          <div className={styles.detailActions}>
            {(() => {
              const isClassical = (meta.model_type || 'llm-finetune') === 'classical';
              const tj = meta.training_job;
              const isTraining = tj?.status === 'running' || tj?.status === 'queued' || tj?.status === 'validating';

              if (isClassical) {
                const hasResults = metrics.accuracy !== undefined || metrics.loss !== undefined
                  || metrics.rmse !== undefined || metrics.cluster_count !== undefined
                  || metrics.anomaly_count !== undefined || (metrics.feature_importance || []).length > 0;
                if (isTraining) {
                  return (
                    <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('training')} style={{ gap: 8 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fbbf24', animation: 'pulse 1.5s ease-in-out infinite', boxShadow: '0 0 6px rgba(251,191,36,0.4)' }} />
                      Training {Math.round(meta.progress || 0)}%
                    </button>
                  );
                }
                if (hasResults) {
                  return (
                    <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('results')}>
                      View Results
                    </button>
                  );
                }
                return (
                  <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('training')}>
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" stroke="none"><path d="M4 2l10 6-10 6V2z" /></svg>
                    Start Training
                  </button>
                );
              }

              // LLM / extraction
              const hasModel = tj?.fineTunedModelId || metrics.fine_tuned_model_id;
              if (hasModel) {
                return (
                  <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('playground')}>
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 13V3l10 5-10 5z" /></svg>
                    Test Model
                  </button>
                );
              }
              if (isTraining) {
                return (
                  <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('training')} style={{ gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fbbf24', animation: 'pulse 1.5s ease-in-out infinite', boxShadow: '0 0 6px rgba(251,191,36,0.4)' }} />
                    Training {Math.round(meta.progress || 0)}%
                  </button>
                );
              }
              if ((metrics.total_pairs || 0) > 0 && !tj?.externalJobId) {
                return (
                  <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('training')}>
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" stroke="none"><path d="M4 2l10 6-10 6V2z" /></svg>
                    Start Fine-tuning
                  </button>
                );
              }
              return null;
            })()}
            <button className={styles.detailActionBtn} onClick={() => setDetailTab((meta.model_type || 'llm-finetune') === 'classical' ? 'deploy' : 'api')}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 5l3-3 3 3" /></svg>
              {(meta.model_type || 'llm-finetune') === 'classical' ? 'Deploy' : 'Export'}
            </button>
          </div>
        </div>

        {/* ═══ TABS ═══ */}
        <div className={styles.detailTabs}>
          {getDetailTabs(meta.model_type || 'llm-finetune').map((tab: { id: DetailTab; label: string; icon: React.ReactNode }) => (
            <span
              key={tab.id}
              className={`${styles.detailTab} ${detailTab === tab.id ? styles.detailTabActive : ''}`}
              onClick={() => setDetailTab(tab.id)}
            >
              {tab.icon}
              {tab.label}
              {tab.id === 'training-data' && metrics.total_pairs ? (
                <span className={styles.detailTabBadge}>{metrics.total_pairs.toLocaleString()}</span>
              ) : null}
              {tab.id === 'training' && meta.training_job?.status === 'running' ? (
                <span className={styles.detailTabBadge} style={{ background: 'rgba(251,191,36,0.12)', color: '#fbbf24' }}>
                  {Math.round(meta.progress || 0)}%
                </span>
              ) : tab.id === 'training' && meta.training_job?.status === 'succeeded' ? (
                <span className={styles.detailTabBadge} style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>✓</span>
              ) : null}
              {tab.id === 'results' && metrics.accuracy !== undefined ? (
                <span className={styles.detailTabBadge} style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>
                  {(metrics.accuracy * 100).toFixed(0)}%
                </span>
              ) : null}
            </span>
          ))}
        </div>

        {/* ═══ TAB CONTENT ═══ */}

        {/* ── 1. OVERVIEW ── */}
        {detailTab === 'overview' && (meta.model_type || 'llm-finetune') === 'classical' && (
          <ClassicalOverview
            metadata={meta}
            runName={m.name}
            createdAt={m.created_at}
            onNavigate={(tab) => setDetailTab(tab as DetailTab)}
          />
        )}
        {detailTab === 'overview' && (meta.model_type || 'llm-finetune') !== 'classical' && (
          <div className={styles.detailContent}>
            {metrics.total_pairs !== undefined && (
              <div className={styles.statsBar} style={{ padding: '0 0 20px' }}>
                <div className={styles.statCard}>
                  <span className={styles.statValue}>{(metrics.total_pairs || 0).toLocaleString()}</span>
                  <span className={styles.statLabel}>Pairs</span>
                </div>
                <div className={styles.statCard}>
                  <span className={styles.statValue}>{((metrics.total_tokens || 0) / 1000).toFixed(1)}K</span>
                  <span className={styles.statLabel}>Tokens</span>
                </div>
                <div className={styles.statCard}>
                  <span className={styles.statValue}>{Math.round((metrics.avg_quality || 0) * 100)}%</span>
                  <span className={styles.statLabel}>Avg Quality</span>
                </div>
                {metrics.generation_duration_ms && (
                  <div className={styles.statCard}>
                    <span className={styles.statValue}>{formatDuration(metrics.generation_duration_ms)}</span>
                    <span className={styles.statLabel}>Gen. Time</span>
                  </div>
                )}
                {metrics.phase_breakdown && (
                  <>
                    <div className={styles.statCard} style={{ borderColor: 'rgba(139,92,246,0.15)' }}>
                      <span className={styles.statValue} style={{ color: '#8B5CF6' }}>{metrics.phase_breakdown.seed}</span>
                      <span className={styles.statLabel}>Seed</span>
                    </div>
                    <div className={styles.statCard} style={{ borderColor: 'rgba(59,130,246,0.15)' }}>
                      <span className={styles.statValue} style={{ color: '#60a5fa' }}>{metrics.phase_breakdown.expand}</span>
                      <span className={styles.statLabel}>Expand</span>
                    </div>
                    <div className={styles.statCard} style={{ borderColor: 'rgba(34,197,94,0.15)' }}>
                      <span className={styles.statValue} style={{ color: '#4ade80' }}>{metrics.phase_breakdown.diversify}</span>
                      <span className={styles.statLabel}>Diversify</span>
                    </div>
                  </>
                )}
              </div>
            )}

            <div className={styles.overviewGrid}>
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Configuration</h4>
                <div className={styles.overviewRow}>
                  <span className={styles.overviewLabel}>Model type</span>
                  <span className={styles.overviewValue}>{typeLabel(meta.model_type || 'llm-finetune')}</span>
                </div>
                <div className={styles.overviewRow}>
                  <span className={styles.overviewLabel}>Base model</span>
                  <span className={styles.overviewValue} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <BrandIcon meta={meta} size={14} darkMode={darkMode} />
                    {meta.base_model_name || meta.base_model || '—'}
                  </span>
                </div>
                <div className={styles.overviewRow}>
                  <span className={styles.overviewLabel}>Provider</span>
                  <span className={styles.overviewValue} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <BrandIcon meta={{ ...meta, model_family: undefined, base_model: undefined }} size={14} darkMode={darkMode} />
                    {providerLabel(meta.provider || '')}
                  </span>
                </div>
                {[
                  ['Learning rate', meta.config?.learning_rate || '—'],
                  ['Epochs', String(meta.config?.epochs || '—')],
                  ['Batch size', String(meta.config?.batch_size || '—')],
                ].map(([l, v]) => (
                  <div key={l} className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>{l}</span>
                    <span className={styles.overviewValue}>{v}</span>
                  </div>
                ))}

                <div className={styles.overviewRow}>
                  <span className={styles.overviewLabel}>Data sources</span>
                  <span className={styles.overviewValue}>{meta.data_sources?.length || 0}</span>
                </div>
                {meta.data_sources?.map(ds => (
                  <div key={ds.id} className={styles.overviewRow} style={{ paddingLeft: 16 }}>
                    <span className={styles.overviewLabel} style={{ fontSize: 12 }}>
                      {ds.sourceType === 'twin' || ds.type === 'object_type' ? '◆' : ds.sourceType === 'knowledge' ? '📄' : '▤'} {ds.name}
                    </span>
                    <span className={styles.overviewValue} style={{ fontSize: 12 }}>
                      {ds.rows?.toLocaleString() || '—'} rows
                    </span>
                  </div>
                ))}
                {meta.description && (
                  <div className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>Description</span>
                    <span className={styles.overviewValue}>{meta.description}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className={styles.overviewSection}>
                  <h4 className={styles.overviewSectionTitle}>Status</h4>
                  <div className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>State</span>
                    <span className={`${styles.statusBadge} ${styles[`status${st.charAt(0).toUpperCase() + st.slice(1)}` as keyof typeof styles]}`}>
                      <span className={`${styles.statusDot} ${st === 'training' ? styles.statusDotPulse : ''}`} />
                      {st.charAt(0).toUpperCase() + st.slice(1)}
                    </span>
                  </div>
                  <div className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>Output</span>
                    <span className={styles.overviewValue}>{meta.output_folder?.folderPath || '—'}</span>
                  </div>
                  <div className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>Created</span>
                    <span className={styles.overviewValue}>{formatDate(m.created_at)}</span>
                  </div>
                  {meta.started_at && (
                    <div className={styles.overviewRow}>
                      <span className={styles.overviewLabel}>Started</span>
                      <span className={styles.overviewValue}>{formatDate(meta.started_at)}</span>
                    </div>
                  )}
                  {meta.completed_at && (
                    <div className={styles.overviewRow}>
                      <span className={styles.overviewLabel}>Completed</span>
                      <span className={styles.overviewValue}>{formatDate(meta.completed_at)}</span>
                    </div>
                  )}
                  {purposes.length > 0 && (
                    <div className={styles.overviewRow}>
                      <span className={styles.overviewLabel}>Purposes</span>
                      <span className={styles.overviewValue}>
                        {purposes.length} ({purposes.filter(p => p.source === 'auto').length} AI + {purposes.filter(p => p.source === 'manual').length} custom)
                      </span>
                    </div>
                  )}
                </div>

                {metrics.accuracy !== undefined && (
                  <div className={styles.overviewSection}>
                    <h4 className={styles.overviewSectionTitle}>Performance</h4>
                    <div className={styles.overviewRow}>
                      <span className={styles.overviewLabel}>Accuracy</span>
                      <span className={styles.overviewValue}>{(metrics.accuracy * 100).toFixed(1)}%</span>
                    </div>
                    {metrics.loss !== undefined && (
                      <div className={styles.overviewRow}>
                        <span className={styles.overviewLabel}>Loss</span>
                        <span className={styles.overviewValue}>{metrics.loss.toFixed(4)}</span>
                      </div>
                    )}
                    {metrics.f1 !== undefined && (
                      <div className={styles.overviewRow}>
                        <span className={styles.overviewLabel}>F1 Score</span>
                        <span className={styles.overviewValue}>{metrics.f1.toFixed(3)}</span>
                      </div>
                    )}
                    {metrics.epochs_completed !== undefined && (
                      <div className={styles.overviewRow}>
                        <span className={styles.overviewLabel}>Epochs completed</span>
                        <span className={styles.overviewValue}>{metrics.epochs_completed}</span>
                      </div>
                    )}
                  </div>
                )}

                {metrics.total_pairs !== undefined && metrics.total_pairs > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {!meta.training_job?.externalJobId && (
                      <button
                        className={styles.newTrainingBtn}
                        style={{ alignSelf: 'stretch', justifyContent: 'center' }}
                        onClick={() => setDetailTab('training')}
                      >
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M4 2l10 6-10 6V2z" fill="currentColor" stroke="none" />
                        </svg>
                        Start Fine-tuning
                      </button>
                    )}
                    <button
                      className={styles.detailActionBtn}
                      style={{ alignSelf: 'stretch', justifyContent: 'center' }}
                      onClick={() => setDetailTab('training-data')}
                    >
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <rect x="2" y="3" width="12" height="10" rx="1.5" />
                        <path d="M2 6h12M6 6v7" />
                      </svg>
                      Review {(metrics.total_pairs || 0).toLocaleString()} training pairs
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── 2. TRAINING DATA ── */}
        {detailTab === 'training-data' && (
          <TrainingDataTab
            userId={userId}
            trainingRunId={m.id}
            purposes={(purposes || []).map(p => ({
              id: p.id,
              title: p.title,
              taskType: p.taskType,
              systemPrompt: p.systemPrompt,
            }))}
            runName={m.name}
            onEditPurpose={() => setDetailTab('purposes')}
          />
        )}

        {/* ── 3. PURPOSES ── */}
        {detailTab === 'purposes' && (
          <div className={styles.detailContent}>
            {purposes.length === 0 ? (
              <div className={styles.playgroundEmpty}>
                <span>No purposes defined for this training run.</span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {purposes.map((p, i) => {
                  const isEditing = editingPurposeId === p.id;
                  return (
                    <div key={p.id || i} className={styles.overviewSection}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
                        <h4 className={styles.overviewSectionTitle} style={{ margin: 0, flex: 1, textTransform: 'none', fontSize: 14, letterSpacing: 0 }}>
                          {isEditing ? (
                            <input
                              style={{
                                background: 'var(--ws-bg)', border: '1px solid var(--ws-accent)',
                                borderRadius: 5, padding: '5px 10px', color: 'var(--ws-text)',
                                fontSize: 14, fontWeight: 600, width: '100%', outline: 'none',
                              }}
                              value={editPurposeData.title || ''}
                              onChange={e => setEditPurposeData(prev => ({ ...prev, title: e.target.value }))}
                            />
                          ) : p.title}
                        </h4>
                        <span style={{
                          padding: '2px 8px', borderRadius: 10, fontSize: 10.5, fontWeight: 600,
                          textTransform: 'uppercase', letterSpacing: '0.3px',
                          background: p.source === 'auto' ? 'rgba(108,158,255,0.1)' : 'rgba(251,191,36,0.1)',
                          color: p.source === 'auto' ? '#60a5fa' : '#fbbf24',
                        }}>
                          {p.source === 'auto' ? 'AI' : 'Custom'}
                        </span>
                        <span style={{
                          padding: '2px 8px', borderRadius: 10, fontSize: 10.5, fontWeight: 500,
                          background: 'rgba(255,255,255,0.04)', color: 'var(--ws-text-tertiary)',
                          border: '1px solid var(--ws-border)',
                        }}>
                          {isEditing ? editPurposeData.taskType : p.taskType}
                        </span>
                        {isEditing ? (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              onClick={cancelEditPurpose}
                              style={{
                                padding: '5px 12px', fontSize: 12, fontWeight: 500,
                                color: 'var(--ws-text-secondary)', background: 'none',
                                border: '1px solid var(--ws-border)', borderRadius: 5,
                                cursor: 'pointer',
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              onClick={savePurpose}
                              disabled={isSavingPurpose}
                              style={{
                                padding: '5px 14px', fontSize: 12, fontWeight: 500,
                                color: '#fff', background: 'var(--ws-accent)',
                                border: 'none', borderRadius: 5, cursor: 'pointer',
                                opacity: isSavingPurpose ? 0.5 : 1,
                              }}
                            >
                              {isSavingPurpose ? 'Saving…' : 'Save'}
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => startEditPurpose(p)}
                            title="Edit purpose"
                            style={{
                              width: 30, height: 30, display: 'flex', alignItems: 'center',
                              justifyContent: 'center', border: '1px solid var(--ws-border)',
                              background: 'none', borderRadius: 6, cursor: 'pointer',
                              color: 'var(--ws-text-tertiary)', transition: 'all 0.12s',
                            }}
                            onMouseEnter={e => {
                              (e.currentTarget as HTMLButtonElement).style.color = 'var(--ws-text)';
                              (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.2)';
                            }}
                            onMouseLeave={e => {
                              (e.currentTarget as HTMLButtonElement).style.color = 'var(--ws-text-tertiary)';
                              (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--ws-border)';
                            }}
                          >
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                              <path d="M11.5 1.5l3 3L5 14H2v-3L11.5 1.5z" />
                              <path d="M9.5 3.5l3 3" />
                            </svg>
                          </button>
                        )}
                      </div>

                      {[
                        { label: 'System prompt', key: 'systemPrompt' as const, value: p.systemPrompt, mono: false },
                        { label: 'Input template', key: 'inputTemplate' as const, value: p.inputTemplate, mono: true },
                        { label: 'Output format', key: 'outputFormat' as const, value: p.outputFormat, mono: true },
                      ].filter(f => isEditing || f.value).map(field => (
                        <div key={field.label} style={{ marginBottom: 14 }}>
                          <div style={{
                            fontSize: 11.5, fontWeight: 500, color: 'var(--ws-text-tertiary)',
                            marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px',
                          }}>
                            {field.label}
                          </div>
                          {isEditing ? (
                            <textarea
                              style={{
                                width: '100%', padding: '9px 12px',
                                background: 'var(--ws-bg)', border: '1px solid var(--ws-border)',
                                borderRadius: 6, color: 'var(--ws-text)', fontSize: 12.5,
                                lineHeight: '1.55', fontFamily: field.mono ? 'monospace' : 'inherit',
                                resize: 'vertical', outline: 'none', minHeight: 60,
                                boxSizing: 'border-box' as const,
                              }}
                              value={(editPurposeData as any)[field.key] || ''}
                              onChange={e => setEditPurposeData(prev => ({ ...prev, [field.key]: e.target.value }))}
                              rows={3}
                              onFocus={e => { e.target.style.borderColor = 'var(--ws-accent)'; }}
                              onBlur={e => { e.target.style.borderColor = 'var(--ws-border)'; }}
                            />
                          ) : (
                            <div style={{
                              fontSize: 12.5, color: 'var(--ws-text)', lineHeight: 1.55,
                              fontFamily: field.mono ? 'monospace' : 'inherit',
                              whiteSpace: 'pre-wrap' as const, wordBreak: 'break-word' as const,
                            }}>
                              {field.value}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── 4. TRAINING ── */}
        {detailTab === 'training' && (meta.model_type || 'llm-finetune') === 'classical' && (
          <ClassicalTrainingPanel
            userId={userId}
            trainingRunId={m.id}
            metadata={meta as any}
            onStatusChange={() => fetchRuns()}
          />
        )}
        {detailTab === 'training' && (meta.model_type || 'llm-finetune') !== 'classical' && (
          <TrainingPanel
            userId={userId}
            trainingRunId={m.id}
            metadata={meta as any}
            onStatusChange={() => fetchRuns()}
            onNavigate={(tab) => setDetailTab(tab as DetailTab)}
          />
        )}

        {/* ── ML: DATA PREVIEW ── */}
        {detailTab === 'data-preview' && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <DataPreviewTab userId={userId} metadata={meta as any} />
          </div>
        )}

        {/* ── ML: RESULTS ── */}
        {detailTab === 'results' && (
          <ResultsTab metadata={meta as any} onNavigate={(tab) => setDetailTab(tab as DetailTab)} />
        )}

        {/* ── ML: DEPLOY ── */}
        {detailTab === 'deploy' && (
          <DeployTab userId={userId} trainingRunId={m.id} runName={m.name} metadata={meta as any} />
        )}

        {/* ── 5. PLAYGROUND ── */}
        {detailTab === 'playground' && (
          <PlaygroundTab
            trainingRunId={m.id}
            userId={userId}
            metadata={meta as any}
            onSwitchTab={(idx) => {
              const tabs = getDetailTabs(meta.model_type || 'llm-finetune');
              setDetailTab(tabs[idx]?.id || 'training');
            }}
          />
        )}

        {/* ── 6. API & EXPORT ── */}
        {detailTab === 'api' && (
          <ApiExportTab
            userId={userId}
            trainingRunId={m.id}
            runName={m.name}
            metadata={meta as any}
            onNavigate={(tab) => setDetailTab(tab as DetailTab)}
          />
        )}
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // LIST VIEW
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      <div className={styles.topNav}>
        <span className={styles.topNavLogo}>{renderIconByName('layers', 22, '#8B5CF6')}</span>
        {([
          { id: 'models' as TopTab, label: 'Models' },
          { id: 'runs' as TopTab, label: 'Training Runs' },
          { id: 'endpoints' as TopTab, label: 'Endpoints' },
          { id: 'playground' as TopTab, label: 'Playground' },
        ]).map(tab => (
          <span
            key={tab.id}
            className={`${styles.topNavLink} ${topTab === tab.id ? styles.topNavLinkActive : ''}`}
            onClick={() => setTopTab(tab.id)}
          >
            {tab.label}
          </span>
        ))}
        <span className={styles.topNavSpacer} />
      </div>

      <div className={styles.heroSection}>
        <h1 className={styles.heroTitle}>Training Studio</h1>
        <p className={styles.heroSubtitle}>Fine-tune LLMs and train ML models with your data.</p>
      </div>

      <div className={styles.statsBar}>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{listStats.total}</span>
          <span className={styles.statLabel}>Total</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{listStats.ready}</span>
          <span className={styles.statLabel}>Ready</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{listStats.training}</span>
          <span className={styles.statLabel}>Training</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{listStats.datasets}</span>
          <span className={styles.statLabel}>Sources</span>
        </div>
      </div>

      {topTab === 'models' && (
        <>
          <div className={styles.toolbar}>
            <div className={styles.filterGroup}>
              {(['all', 'ready', 'training', 'failed'] as FilterTab[]).map(f => (
                <button
                  key={f}
                  className={`${styles.filterBtn} ${filterTab === f ? styles.filterBtnActive : ''}`}
                  onClick={() => setFilterTab(f)}
                >
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            <div className={styles.searchInput}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="7" cy="7" r="5" />
                <path d="M11 11l3 3" />
              </svg>
              <input placeholder="Search models…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <span className={styles.toolbarSpacer} />
            <button className={styles.newTrainingBtn} onClick={() => setShowWizard(true)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 3v10M3 8h10" />
              </svg>
              New training
            </button>
          </div>

          <div className={styles.table}>
            <div className={styles.tableInner}>
              <div className={styles.tableHead}>
                <span className={styles.tableHeadCell}>Name</span>
                <span className={styles.tableHeadCell}>Status</span>
                <span className={styles.tableHeadCell}>Type</span>
                <span className={styles.tableHeadCell}>Updated</span>
                <span className={styles.tableHeadCell}>Description</span>
                <span className={styles.tableHeadCell}></span>
              </div>

              {isLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}>
                  <div className={styles.spinner} /> Loading…
                </div>
              ) : filtered.length === 0 ? (
                <div className={styles.emptyState}>
                  <svg className={styles.emptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M24 6L6 15l18 9 18-9L24 6z" />
                    <path d="M6 33l18 9 18-9" />
                    <path d="M6 24l18 9 18-9" />
                  </svg>
                  <h3 className={styles.emptyTitle}>
                    {searchQuery ? `No results for "${searchQuery}"` : 'No models yet'}
                  </h3>
                  <p className={styles.emptyDesc}>
                    {searchQuery ? 'Try a different search.' : 'Create your first training to get started.'}
                  </p>
                  {!searchQuery && (
                    <button className={styles.newTrainingBtn} onClick={() => setShowWizard(true)}>
                      New training
                    </button>
                  )}
                </div>
              ) : filtered.map(run => {
                const runMeta = run.metadata || {} as TrainingRunMetadata;
                const runSt = runMeta.status || 'queued';
                const runMetrics = runMeta.metrics || {};

                return (
                  <div key={run.id} className={styles.tableRow} onClick={() => selectRun(run)}>
                    <div className={styles.modelName}>
                      {(() => {
                        const brandSrc = getModelIconPath(runMeta.model_family, runMeta.provider, runMeta.base_model, darkMode);
                        return brandSrc ? (
                          <div className={styles.modelIcon} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                            <Image src={brandSrc} alt="" width={20} height={20} style={{ borderRadius: 2 }} />
                          </div>
                        ) : (
                          <div className={`${styles.modelIcon} ${typeStyle(runMeta.model_type || 'llm-finetune')}`}>
                            <TypeIcon type={runMeta.model_type || 'llm-finetune'} />
                          </div>
                        );
                      })()}
                      <div className={styles.modelInfo}>
                        <span className={styles.modelTitle}>{run.name}</span>
                        <span className={styles.modelBase}>
                          {runMeta.base_model_name || runMeta.base_model || '—'} · {providerLabel(runMeta.provider || '')}
                        </span>
                      </div>
                    </div>

                    <div>
                      <span className={`${styles.statusBadge} ${styles[`status${runSt.charAt(0).toUpperCase() + runSt.slice(1)}` as keyof typeof styles]}`}>
                        <span className={`${styles.statusDot} ${runSt === 'training' ? styles.statusDotPulse : ''}`} />
                        {runSt === 'training' ? `${Math.round(runMeta.progress || 0)}%` : runSt.charAt(0).toUpperCase() + runSt.slice(1)}
                      </span>
                      {runSt === 'training' && (
                        <div className={styles.progressBar} style={{ marginTop: 6, width: 80 }}>
                          <div className={styles.progressFill} style={{ width: `${runMeta.progress || 0}%` }} />
                        </div>
                      )}
                    </div>

                    <span className={styles.tableCell}>
                      {typeLabel(runMeta.model_type || 'llm-finetune')}
                    </span>

                    <span className={styles.tableCell}>{formatDate(run.updated_at)}</span>

                    <span className={`${styles.tableCell} ${styles.descriptionCell}`}>
                      {runMeta.description || '—'}
                    </span>

                    <div className={styles.actionsCell}>
                      <button className={styles.actionBtn} onClick={e => { e.stopPropagation(); toast.info('Menu coming soon'); }}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                          <circle cx="8" cy="3" r="1.5" />
                          <circle cx="8" cy="8" r="1.5" />
                          <circle cx="8" cy="13" r="1.5" />
                        </svg>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {topTab === 'runs' && (
        <div className={styles.emptyState} style={{ flex: 1 }}>
          <h3 className={styles.emptyTitle}>Training Runs</h3>
          <p className={styles.emptyDesc}>Detailed logs of all jobs.</p>
        </div>
      )}
      {topTab === 'endpoints' && (
        <div className={styles.emptyState} style={{ flex: 1 }}>
          <h3 className={styles.emptyTitle}>Endpoints</h3>
          <p className={styles.emptyDesc}>Deploy models as REST APIs.</p>
        </div>
      )}
      {topTab === 'playground' && (
        <div className={styles.emptyState} style={{ flex: 1 }}>
          <h3 className={styles.emptyTitle}>Playground</h3>
          <p className={styles.emptyDesc}>Test models from their detail view.</p>
        </div>
      )}

      {showWizard && (
        <TrainingWizard
          userId={userId}
          onCreated={handleWizardCreated}
          onClose={() => setShowWizard(false)}
        />
      )}
    </div>
  );
}
