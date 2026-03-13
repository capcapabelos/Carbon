// components/workspace/tabs/studio/StudioTab.tsx — v5.0
/**
 * Training Studio Tab — Complete with fine-tuning command center.
 *
 * LIST VIEW: Models table with stats, filters, search.
 * DETAIL VIEW (6 tabs):
 *   1. Overview      — Config + status + pair generation metrics
 *   2. Training Data — Full data explorer (TrainingDataTab)
 *   3. Purposes      — View/edit training purposes
 *   4. Training      — ★ Fine-tuning command center (TrainingPanel) ★
 *   5. Playground    — Test the fine-tuned model
 *   6. API & Export  — Endpoints, export, deploy
 *
 * Wizard lives in ./outputfolder/TrainingWizard.tsx
 * Data explorer lives in ./data/TrainingDataTab.tsx
 * Training panel lives in ./training/TrainingPanel.tsx
 *
 * Backend:
 *   POST/GET/DELETE /api/studio/train  → orchestrates fine-tuning jobs
 *   lib/training/providers.ts          → OpenAI, Vertex AI, Together AI adapters
 *   lib/workers/studio/training-status-worker.ts → background polling
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import TrainingWizard from './outputfolder/TrainingWizard';
import type { ModelType } from './outputfolder/TrainingWizard';
import TrainingDataTab from './data/TrainingDataTab';
import TrainingPanel from './training/TrainingPanel';
import styles from './studio.module.css';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'models' | 'runs' | 'endpoints' | 'playground';
type FilterTab = 'all' | 'ready' | 'training' | 'failed';
type DetailTab = 'overview' | 'training-data' | 'purposes' | 'training' | 'playground' | 'api';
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
}

interface TrainingRunMetadata {
  base_model: string;
  provider: string;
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
  training_job?: {
    status?: string;
    fineTunedModelId?: string;
    externalJobId?: string;
  };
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

interface PlaygroundMessage { role: 'user' | 'assistant'; content: string; }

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

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

// Detail tab config
const DETAIL_TABS: Array<{ id: DetailTab; label: string; icon: React.ReactNode }> = [
  {
    id: 'overview', label: 'Overview',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>,
  },
  {
    id: 'training-data', label: 'Training Data',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M6 6v7" /></svg>,
  },
  {
    id: 'purposes', label: 'Purposes',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="3" /><circle cx="8" cy="8" r="0.5" fill="currentColor" /></svg>,
  },
  {
    id: 'training', label: 'Training',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2 12l3-4 3 2 4-6" /><path d="M10 4h4v4" /></svg>,
  },
  {
    id: 'playground', label: 'Playground',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 13V3l10 5-10 5z" /></svg>,
  },
  {
    id: 'api', label: 'API & Export',
    icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 4l-2 4 2 4M12 4l2 4-2 4M9 2l-2 12" /></svg>,
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function StudioTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent } = useWorkspace();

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

  // ── Playground ──
  const [pgMessages, setPgMessages] = useState<PlaygroundMessage[]>([]);
  const [pgInput, setPgInput] = useState('');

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

  // ── Handlers ──
  const handleWizardCreated = useCallback((run: any) => {
    setShowWizard(false);
    fetchRuns();
    if (run?.id) {
      // After wizard completes with pair generation, open detail view on Training Data tab
      const enrichedRun = runs.find(r => r.id === run.id);
      if (enrichedRun) {
        setSelectedRun(enrichedRun);
        setDetailTab('training-data');
      } else {
        // Run might not be in the list yet — fetch and then select
        setTimeout(async () => {
          const r = await fetch(`/api/projects?userId=${userId}&scope=training_runs`);
          const d = r.ok ? await r.json() : { runs: [] };
          const freshRuns = d.runs || [];
          setRuns(freshRuns);
          const created = freshRuns.find((rr: TrainingRun) => rr.id === run.id);
          if (created) {
            setSelectedRun(created);
            setDetailTab('training-data');
          }
        }, 500);
      }
      trackRecent({
        key: `training:${run.id}`,
        iconType: 'studio',
        label: run.name || 'Training run',
        path: `Studio > ${run.name || 'Training'}`,
        color: '#a78bfa',
        nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } },
      });
    }
  }, [fetchRuns, trackRecent, runs, userId]);

  const selectRun = useCallback((run: TrainingRun) => {
    setSelectedRun(run);
    // Smart default tab based on run state
    const tj = run.metadata?.training_job;
    const hasPairs = (run.metadata?.metrics?.total_pairs || 0) > 0;
    const isTraining = tj?.status === 'running' || tj?.status === 'queued' || tj?.status === 'validating';
    const hasModel = tj?.fineTunedModelId || run.metadata?.metrics?.fine_tuned_model_id;

    if (isTraining) setDetailTab('training');
    else if (hasModel) setDetailTab('training');  // show completed results
    else if (hasPairs) setDetailTab('training-data');
    else setDetailTab('overview');

    setPgMessages([]);
    trackRecent({
      key: `training:${run.id}`,
      iconType: 'studio',
      label: run.name,
      path: `Studio > ${run.name}`,
      color: '#a78bfa',
      nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } },
    });
  }, [trackRecent]);

  const handlePgSend = useCallback(() => {
    if (!pgInput.trim() || !selectedRun) return;
    setPgMessages(prev => [...prev, { role: 'user', content: pgInput.trim() }]);
    setPgInput('');
    setTimeout(() => {
      setPgMessages(prev => [...prev, {
        role: 'assistant',
        content: `[${selectedRun.metadata.base_model}] Placeholder — fine-tuning API not yet connected. Model "${selectedRun.name}" will respond here once deployed.`,
      }]);
    }, 800);
  }, [pgInput, selectedRun]);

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
      // Map camelCase editPurposeData to snake_case for the API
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

      // Update local state — apply camelCase edits to the run's metadata.purposes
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
  // DETAIL VIEW — Centro de mando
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
          <div className={`${styles.modelIcon} ${typeStyle(meta.model_type || 'llm-finetune')}`}>
            <TypeIcon type={meta.model_type || 'llm-finetune'} />
          </div>
          <div className={styles.detailTitleGroup}>
            <h2 className={styles.detailTitle}>{m.name}</h2>
            <span className={styles.detailMeta}>
              {typeLabel(meta.model_type || 'llm-finetune')} · {meta.base_model || '—'} · {providerLabel(meta.provider || '')} · {formatDateShort(m.created_at)}
            </span>
          </div>
          <div className={styles.detailActions}>
            {/* Context-aware primary action */}
            {(() => {
              const tj = meta.training_job;
              const hasModel = tj?.fineTunedModelId || meta.metrics?.fine_tuned_model_id;
              const isTraining = tj?.status === 'running' || tj?.status === 'queued' || tj?.status === 'validating';

              if (hasModel) {
                // Post-training: Test Model → Playground
                return (
                  <button
                    className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`}
                    onClick={() => setDetailTab('playground')}
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 13V3l10 5-10 5z" /></svg>
                    Test Model
                  </button>
                );
              }
              if (isTraining) {
                // Active training: pulsing badge → Training tab
                return (
                  <button
                    className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`}
                    onClick={() => setDetailTab('training')}
                    style={{ gap: 8 }}
                  >
                    <span style={{
                      width: 8, height: 8, borderRadius: '50%', background: '#fbbf24',
                      animation: 'pulse 1.5s ease-in-out infinite',
                      boxShadow: '0 0 6px rgba(251,191,36,0.4)',
                    }} />
                    Training {Math.round(meta.progress || 0)}%
                  </button>
                );
              }
              if ((meta.metrics?.total_pairs || 0) > 0 && !tj?.externalJobId) {
                // Has pairs, not trained yet: Start Training
                return (
                  <button
                    className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`}
                    onClick={() => setDetailTab('training')}
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M4 2l10 6-10 6V2z" fill="currentColor" stroke="none" />
                    </svg>
                    Start Training
                  </button>
                );
              }
              return null;
            })()}
            <button className={styles.detailActionBtn} onClick={() => setDetailTab('api')}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 5l3-3 3 3" /></svg>
              Export
            </button>
          </div>
        </div>

        {/* ═══ TABS ═══ */}
        <div className={styles.detailTabs}>
          {DETAIL_TABS.map(tab => (
            <span
              key={tab.id}
              className={`${styles.detailTab} ${detailTab === tab.id ? styles.detailTabActive : ''}`}
              onClick={() => setDetailTab(tab.id)}
            >
              {tab.icon}
              {tab.label}
              {/* Badge: pair count on Training Data tab */}
              {tab.id === 'training-data' && metrics.total_pairs ? (
                <span className={styles.detailTabBadge}>{metrics.total_pairs.toLocaleString()}</span>
              ) : null}
              {/* Badge: training status */}
              {tab.id === 'training' && meta.training_job?.status === 'running' ? (
                <span className={styles.detailTabBadge} style={{ background: 'rgba(251,191,36,0.12)', color: '#fbbf24' }}>
                  {Math.round(meta.progress || 0)}%
                </span>
              ) : tab.id === 'training' && meta.training_job?.status === 'succeeded' ? (
                <span className={styles.detailTabBadge} style={{ background: 'rgba(34,197,94,0.12)', color: '#4ade80' }}>✓</span>
              ) : null}
            </span>
          ))}
        </div>

        {/* ═══ TAB CONTENT ═══ */}

        {/* ── 1. OVERVIEW ── */}
        {detailTab === 'overview' && (
          <div className={styles.detailContent}>
            {/* Quick stats row */}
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
                      <span className={styles.statValue} style={{ color: '#a78bfa' }}>{metrics.phase_breakdown.seed}</span>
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
              {/* Left: Configuration */}
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Configuration</h4>
                {[
                  ['Model type', typeLabel(meta.model_type || 'llm-finetune')],
                  ['Base model', meta.base_model || '—'],
                  ['Provider', providerLabel(meta.provider || '')],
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

              {/* Right: Status + Performance */}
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

                {/* Performance (post-training) */}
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

                {/* CTA buttons */}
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

        {/* ── 2. TRAINING DATA (full-screen data explorer) ── */}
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
                      {/* Header row */}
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
                        {/* Pencil / Save / Cancel */}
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

                      {/* Fields — label on top, value below, left-aligned */}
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

        {/* ── 4. TRAINING (fine-tuning command center) ── */}
        {detailTab === 'training' && (
          <TrainingPanel
            userId={userId}
            trainingRunId={m.id}
            metadata={meta as any}
            onStatusChange={() => fetchRuns()}
            onNavigate={(tab) => setDetailTab(tab as DetailTab)}
          />
        )}

        {/* ── 5. PLAYGROUND ── */}
        {detailTab === 'playground' && (
          <div className={styles.detailContent}>
            <div className={styles.playgroundContainer}>
              <div className={styles.playgroundChat}>
                <div className={styles.playgroundMessages}>
                  {pgMessages.length === 0 ? (
                    <div className={styles.playgroundEmpty}>
                      <svg width="32" height="32" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" style={{ opacity: 0.4, marginBottom: 8 }}>
                        <path d="M3 13V3l10 5-10 5z" />
                      </svg>
                      <span style={{ fontSize: 14, fontWeight: 500 }}>Test your model</span>
                      <span>Send a message to <strong>{m.name}</strong></span>
                      {st !== 'ready' && (
                        <span style={{ fontSize: 12, marginTop: 4, color: 'var(--ws-text-quaternary)' }}>
                          Model is {st} — playground available after training completes
                        </span>
                      )}
                    </div>
                  ) : pgMessages.map((msg, i) => (
                    <div
                      key={i}
                      className={`${styles.playgroundMessage} ${msg.role === 'user' ? styles.playgroundMessageUser : styles.playgroundMessageAssistant}`}
                    >
                      {msg.content}
                    </div>
                  ))}
                </div>
                <div className={styles.playgroundInputBar}>
                  <input
                    className={styles.playgroundInput}
                    placeholder={st === 'ready' ? 'Type a message…' : 'Model not ready…'}
                    value={pgInput}
                    onChange={e => setPgInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handlePgSend()}
                    disabled={st !== 'ready'}
                  />
                  <button
                    className={styles.playgroundSendBtn}
                    onClick={handlePgSend}
                    disabled={st !== 'ready' || !pgInput.trim()}
                  >
                    Send
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── 5. API & EXPORT ── */}
        {detailTab === 'api' && (
          <div className={styles.detailContent}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>API Endpoint</h4>
                <div style={{
                  background: 'var(--ws-bg)',
                  borderRadius: 6,
                  padding: '12px 16px',
                  fontFamily: 'monospace',
                  fontSize: 12.5,
                  color: 'var(--ws-text-secondary)',
                  overflowX: 'auto',
                  border: '1px solid var(--ws-border)',
                  lineHeight: 1.7,
                }}>
                  <div style={{ color: 'var(--ws-text-tertiary)', marginBottom: 8 }}># cURL</div>
                  <div>curl -X POST https://api.yourapp.com/v1/models/{m.id}/predict \</div>
                  <div style={{ paddingLeft: 16 }}>-H &quot;Authorization: Bearer YOUR_API_KEY&quot; \</div>
                  <div style={{ paddingLeft: 16 }}>-d &#39;{`{"input": "…"}`}&#39;</div>
                </div>
              </div>

              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Export Training Data</h4>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className={styles.detailActionBtn}
                    onClick={async () => {
                      try {
                        const url = `/api/studio/pairs?userId=${userId}&trainingRunId=${m.id}&format=jsonl`;
                        const res = await fetch(url);
                        if (!res.ok) throw new Error('Export failed');
                        const blob = await res.blob();
                        const a = document.createElement('a');
                        a.href = URL.createObjectURL(blob);
                        a.download = `training_${m.name}.jsonl`;
                        a.click();
                        URL.revokeObjectURL(a.href);
                        toast.success('JSONL exported');
                      } catch { toast.error('Export failed'); }
                    }}
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2M8 2v9M5 5l3-3 3 3" /></svg>
                    Export JSONL
                  </button>
                  {['Download weights', 'Export ONNX', 'HuggingFace', 'Connect to Workflow'].map(label => (
                    <button key={label} className={styles.detailActionBtn}>{label}</button>
                  ))}
                </div>
              </div>

              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Deploy</h4>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`}>
                    Deploy endpoint
                  </button>
                  <button className={styles.detailActionBtn}>Schedule retraining</button>
                </div>
              </div>
            </div>
          </div>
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
        <svg className={styles.topNavLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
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
        <p className={styles.heroSubtitle}>Fine-tune AI models with your data. Train, test, deploy, and integrate into workflows.</p>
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
                <span className={styles.tableHeadCell}>Model</span>
                <span className={styles.tableHeadCell}>Status</span>
                <span className={styles.tableHeadCell}>Type</span>
                <span className={styles.tableHeadCell}>Training Data</span>
                <span className={styles.tableHeadCell}>Updated</span>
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
                      <div className={`${styles.modelIcon} ${typeStyle(runMeta.model_type || 'llm-finetune')}`}>
                        <TypeIcon type={runMeta.model_type || 'llm-finetune'} />
                      </div>
                      <div className={styles.modelInfo}>
                        <span className={styles.modelTitle}>{run.name}</span>
                        <span className={styles.modelBase}>
                          {runMeta.base_model || '—'} · {providerLabel(runMeta.provider || '')}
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

                    {/* Changed from "Metrics" to "Training Data" — shows pair count + quality */}
                    <div className={styles.metricsCell}>
                      {runMetrics.total_pairs !== undefined ? (
                        <>
                          <span className={styles.metricRow}>
                            <span className={styles.metricLabel}>Pairs:</span>
                            <span className={styles.metricValue}>{(runMetrics.total_pairs || 0).toLocaleString()}</span>
                          </span>
                          {runMetrics.avg_quality !== undefined && (
                            <span className={styles.metricRow}>
                              <span className={styles.metricLabel}>Quality:</span>
                              <span className={styles.metricValue}>{Math.round((runMetrics.avg_quality || 0) * 100)}%</span>
                            </span>
                          )}
                        </>
                      ) : runMetrics.accuracy !== undefined ? (
                        <>
                          <span className={styles.metricRow}>
                            <span className={styles.metricLabel}>Acc:</span>
                            <span className={styles.metricValue}>{(runMetrics.accuracy * 100).toFixed(1)}%</span>
                          </span>
                          {runMetrics.loss !== undefined && (
                            <span className={styles.metricRow}>
                              <span className={styles.metricLabel}>Loss:</span>
                              <span className={styles.metricValue}>{runMetrics.loss.toFixed(3)}</span>
                            </span>
                          )}
                        </>
                      ) : (
                        <span className={styles.tableCell}>—</span>
                      )}
                    </div>

                    <span className={styles.tableCell}>{formatDate(run.updated_at)}</span>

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