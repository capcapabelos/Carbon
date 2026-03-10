// components/workspace/tabs/studio/StudioTab.tsx — v3.0
/**
 * Training Studio Tab — Clean version with extracted wizard.
 *
 * Wizard lives in ./outputfolder/TrainingWizard.tsx
 * This component handles: list view, detail view, playground, API tab.
 * All data comes from /api/projects?scope=training_runs (real persistence).
 */

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import TrainingWizard from './outputfolder/TrainingWizard';
import type { ModelType } from './outputfolder/TrainingWizard';
import styles from './studio.module.css';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'models' | 'runs' | 'endpoints' | 'playground';
type FilterTab = 'all' | 'ready' | 'training' | 'failed';
type DetailTab = 'overview' | 'metrics' | 'playground' | 'api';
type TrainingStatus = 'queued' | 'training' | 'ready' | 'failed';

interface TrainingRunMetadata {
  base_model: string;
  provider: string;
  model_type: ModelType;
  status: TrainingStatus;
  progress: number;
  data_sources: Array<{ id: string; name: string; type: string; rows?: number }>;
  config: { epochs: number; learning_rate: string; batch_size: number };
  metrics: { accuracy?: number; loss?: number; f1?: number; epochs_completed?: number };
  description: string;
  started_at: string | null;
  completed_at: string | null;
  output_folder: { projectId: string; projectName: string; folderId: string | null; folderPath: string };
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
function typeLabel(t: ModelType) { return t === 'llm-finetune' ? 'LLM Fine-tune' : t === 'classical' ? 'Classical ML' : 'Extraction / NER'; }
function typeStyle(t: ModelType) { return t === 'llm-finetune' ? styles.modelIconLLM : t === 'classical' ? styles.modelIconClassical : styles.modelIconExtraction; }
function providerLabel(p: string) { return ({ openai: 'OpenAI', google: 'Google', anthropic: 'Anthropic', meta: 'Meta', mistral: 'Mistral', local: 'Local' } as Record<string, string>)[p] || p; }

function TypeIcon({ type, size = 18 }: { type: ModelType; size?: number }) {
  const s = { width: size, height: size };
  if (type === 'llm-finetune') return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 2v14M5 5l4-3 4 3M5 13l4 3 4-3" /><circle cx="9" cy="9" r="2" /></svg>;
  if (type === 'classical') return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 14l4-5 3 3 5-7" /><path d="M12 5h3v3" /></svg>;
  return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M5 7h8M5 10h5" /><path d="M14 10l-2 2-2-2" strokeWidth="1.5" /></svg>;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function StudioTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent } = useWorkspace();

  const [topTab, setTopTab] = useState<TopTab>('models');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [runs, setRuns] = useState<TrainingRun[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedRun, setSelectedRun] = useState<TrainingRun | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [showWizard, setShowWizard] = useState(false);
  const [pgMessages, setPgMessages] = useState<PlaygroundMessage[]>([]);
  const [pgInput, setPgInput] = useState('');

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
    if (run) {
      trackRecent({ key: `training:${run.id}`, iconType: 'studio', label: run.name, path: `Studio > ${run.name}`, color: '#a78bfa', nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } } });
    }
  }, [fetchRuns, trackRecent]);

  const selectRun = useCallback((run: TrainingRun) => {
    setSelectedRun(run); setDetailTab('overview'); setPgMessages([]);
    trackRecent({ key: `training:${run.id}`, iconType: 'studio', label: run.name, path: `Studio > ${run.name}`, color: '#a78bfa', nav: { viewType: 'studio', viewLabel: 'Training Studio', deepState: { runId: run.id } } });
  }, [trackRecent]);

  const handlePgSend = useCallback(() => {
    if (!pgInput.trim() || !selectedRun) return;
    setPgMessages(prev => [...prev, { role: 'user', content: pgInput.trim() }]);
    setPgInput('');
    setTimeout(() => {
      setPgMessages(prev => [...prev, { role: 'assistant', content: `[${selectedRun.metadata.base_model}] Placeholder — fine-tuning API not yet connected. Model "${selectedRun.name}" will respond here once deployed.` }]);
    }, 800);
  }, [pgInput, selectedRun]);

  // ── Derived ──
  const filtered = runs.filter(r => {
    if (filterTab !== 'all' && r.metadata?.status !== filterTab) return false;
    if (searchQuery && !r.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });
  const stats = { total: runs.length, ready: runs.filter(r => r.metadata?.status === 'ready').length, training: runs.filter(r => r.metadata?.status === 'training' || r.metadata?.status === 'queued').length, datasets: runs.reduce((s, r) => s + (r.metadata?.data_sources?.length || 0), 0) };

  if (!isLoaded) return <div className={styles.container}><div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div></div>;

  // ══════════════════════════════════════════════════════════════
  // DETAIL VIEW
  // ══════════════════════════════════════════════════════════════

  if (selectedRun) {
    const m = runs.find(r => r.id === selectedRun.id) || selectedRun;
    const meta = m.metadata || {} as TrainingRunMetadata;
    const st = meta.status || 'queued';

    return (
      <div className={styles.container}>
        <div className={styles.detailHeader}>
          <button className={styles.detailBackBtn} onClick={() => setSelectedRun(null)}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M10 3L5 8l5 5" /></svg></button>
          <div className={`${styles.modelIcon} ${typeStyle(meta.model_type || 'llm-finetune')}`}><TypeIcon type={meta.model_type || 'llm-finetune'} /></div>
          <div className={styles.detailTitleGroup}>
            <h2 className={styles.detailTitle}>{m.name}</h2>
            <span className={styles.detailMeta}>{typeLabel(meta.model_type || 'llm-finetune')} · {meta.base_model || '—'} · {providerLabel(meta.provider || '')} · {formatDate(m.created_at)}</span>
          </div>
          <div className={styles.detailActions}>
            <button className={styles.detailActionBtn}>Export</button>
            <button className={styles.detailActionBtn}>Deploy endpoint</button>
            {st === 'ready' && <button className={`${styles.detailActionBtn} ${styles.detailActionBtnPrimary}`} onClick={() => setDetailTab('playground')}>Test model</button>}
          </div>
        </div>

        {(st === 'training' || st === 'queued') && (
          <div style={{ padding: '12px 32px', display: 'flex', alignItems: 'center', gap: 12, background: 'rgba(59,130,246,0.05)', borderBottom: '1px solid var(--ws-border)' }}>
            <div className={styles.spinner} />
            <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>{st === 'queued' ? 'Queued…' : `Training — ${Math.round(meta.progress || 0)}%`}</span>
            {st === 'training' && <div className={styles.progressBar} style={{ flex: 1, maxWidth: 300 }}><div className={styles.progressFill} style={{ width: `${meta.progress || 0}%` }} /></div>}
          </div>
        )}

        <div className={styles.detailTabs}>
          {(['overview', 'metrics', 'playground', 'api'] as DetailTab[]).map(t => (
            <span key={t} className={`${styles.detailTab} ${detailTab === t ? styles.detailTabActive : ''}`} onClick={() => setDetailTab(t)}>
              {t === 'api' ? 'API & Export' : t.charAt(0).toUpperCase() + t.slice(1)}
            </span>
          ))}
        </div>

        <div className={styles.detailContent}>
          {detailTab === 'overview' && (
            <div className={styles.overviewGrid}>
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Configuration</h4>
                {[
                  ['Model type', typeLabel(meta.model_type || 'llm-finetune')],
                  ['Base model', meta.base_model || '—'],
                  ['Provider', providerLabel(meta.provider || '')],
                  ['Learning rate', meta.config?.learning_rate || '—'],
                  ['Epochs', String(meta.config?.epochs || '—')],
                  ['Batch size', String(meta.config?.batch_size || '—')],
                ].map(([l, v]) => <div key={l} className={styles.overviewRow}><span className={styles.overviewLabel}>{l}</span><span className={styles.overviewValue}>{v}</span></div>)}
                <div className={styles.overviewRow}><span className={styles.overviewLabel}>Data sources</span><span className={styles.overviewValue}>{meta.data_sources?.length || 0}</span></div>
                {meta.data_sources?.map(ds => (
                  <div key={ds.id} className={styles.overviewRow} style={{ paddingLeft: 16 }}>
                    <span className={styles.overviewLabel} style={{ fontSize: 12 }}>{ds.type === 'object_type' ? '◆' : '▤'} {ds.name}</span>
                    <span className={styles.overviewValue} style={{ fontSize: 12 }}>{ds.rows?.toLocaleString() || '—'} rows</span>
                  </div>
                ))}
                {meta.description && <div className={styles.overviewRow}><span className={styles.overviewLabel}>Description</span><span className={styles.overviewValue}>{meta.description}</span></div>}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className={styles.overviewSection}>
                  <h4 className={styles.overviewSectionTitle}>Status</h4>
                  <div className={styles.overviewRow}>
                    <span className={styles.overviewLabel}>State</span>
                    <span className={`${styles.statusBadge} ${styles[`status${st.charAt(0).toUpperCase() + st.slice(1)}` as keyof typeof styles]}`}>
                      <span className={`${styles.statusDot} ${st === 'training' ? styles.statusDotPulse : ''}`} />{st.charAt(0).toUpperCase() + st.slice(1)}
                    </span>
                  </div>
                  <div className={styles.overviewRow}><span className={styles.overviewLabel}>Output</span><span className={styles.overviewValue}>{meta.output_folder?.folderPath || '—'}</span></div>
                  <div className={styles.overviewRow}><span className={styles.overviewLabel}>Created</span><span className={styles.overviewValue}>{formatDate(m.created_at)}</span></div>
                </div>
                {meta.metrics?.accuracy !== undefined && (
                  <div className={styles.overviewSection}>
                    <h4 className={styles.overviewSectionTitle}>Performance</h4>
                    <div className={styles.overviewRow}><span className={styles.overviewLabel}>Accuracy</span><span className={styles.overviewValue}>{(meta.metrics.accuracy * 100).toFixed(1)}%</span></div>
                    {meta.metrics.loss !== undefined && <div className={styles.overviewRow}><span className={styles.overviewLabel}>Loss</span><span className={styles.overviewValue}>{meta.metrics.loss.toFixed(4)}</span></div>}
                  </div>
                )}
              </div>
            </div>
          )}

          {detailTab === 'metrics' && (
            <div className={styles.overviewSection}>
              <h4 className={styles.overviewSectionTitle}>Training Metrics</h4>
              {meta.metrics?.accuracy !== undefined ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginTop: 8 }}>
                  <div className={styles.statCard}><span className={styles.statValue}>{(meta.metrics.accuracy * 100).toFixed(1)}%</span><span className={styles.statLabel}>Accuracy</span></div>
                  {meta.metrics.loss !== undefined && <div className={styles.statCard}><span className={styles.statValue}>{meta.metrics.loss.toFixed(4)}</span><span className={styles.statLabel}>Loss</span></div>}
                  {meta.metrics.epochs_completed !== undefined && <div className={styles.statCard}><span className={styles.statValue}>{meta.metrics.epochs_completed}</span><span className={styles.statLabel}>Epochs</span></div>}
                </div>
              ) : (
                <div className={styles.playgroundEmpty}><span>Metrics appear after training completes</span></div>
              )}
            </div>
          )}

          {detailTab === 'playground' && (
            <div className={styles.playgroundContainer}>
              <div className={styles.playgroundChat}>
                <div className={styles.playgroundMessages}>
                  {pgMessages.length === 0 ? (
                    <div className={styles.playgroundEmpty}>
                      <span style={{ fontSize: 14, fontWeight: 500 }}>Test your model</span>
                      <span>Send a message to <strong>{m.name}</strong></span>
                    </div>
                  ) : pgMessages.map((msg, i) => (
                    <div key={i} className={`${styles.playgroundMessage} ${msg.role === 'user' ? styles.playgroundMessageUser : styles.playgroundMessageAssistant}`}>{msg.content}</div>
                  ))}
                </div>
                <div className={styles.playgroundInputBar}>
                  <input className={styles.playgroundInput} placeholder={st === 'ready' ? 'Type a message…' : 'Model not ready…'} value={pgInput} onChange={e => setPgInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && handlePgSend()} disabled={st !== 'ready'} />
                  <button className={styles.playgroundSendBtn} onClick={handlePgSend} disabled={st !== 'ready' || !pgInput.trim()}>Send</button>
                </div>
              </div>
            </div>
          )}

          {detailTab === 'api' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>API Endpoint</h4>
                <div style={{ background: 'var(--ws-bg)', borderRadius: 6, padding: '12px 16px', fontFamily: 'monospace', fontSize: 12.5, color: 'var(--ws-text-secondary)', overflowX: 'auto', border: '1px solid var(--ws-border)' }}>
                  <div style={{ color: 'var(--ws-text-tertiary)', marginBottom: 8 }}># cURL</div>
                  <div>curl -X POST https://api.yourapp.com/v1/models/{m.id}/predict \</div>
                  <div style={{ paddingLeft: 16 }}>-H &quot;Authorization: Bearer YOUR_API_KEY&quot; \</div>
                  <div style={{ paddingLeft: 16 }}>-d &#39;{`{"input": "…"}`}&#39;</div>
                </div>
              </div>
              <div className={styles.overviewSection}>
                <h4 className={styles.overviewSectionTitle}>Export</h4>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {['Download weights', 'Export ONNX', 'HuggingFace', 'Connect to Workflow'].map(label => (
                    <button key={label} className={styles.detailActionBtn}>{label}</button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // LIST VIEW
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      <div className={styles.topNav}>
        <svg className={styles.topNavLogo} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" /></svg>
        {([
          { id: 'models' as TopTab, label: 'Models' },
          { id: 'runs' as TopTab, label: 'Training Runs' },
          { id: 'endpoints' as TopTab, label: 'Endpoints' },
          { id: 'playground' as TopTab, label: 'Playground' },
        ]).map(tab => (
          <span key={tab.id} className={`${styles.topNavLink} ${topTab === tab.id ? styles.topNavLinkActive : ''}`} onClick={() => setTopTab(tab.id)}>{tab.label}</span>
        ))}
        <span className={styles.topNavSpacer} />
      </div>

      <div className={styles.heroSection}>
        <h1 className={styles.heroTitle}>Training Studio</h1>
        <p className={styles.heroSubtitle}>Fine-tune AI models with your data. Train, test, deploy, and integrate into workflows.</p>
      </div>

      <div className={styles.statsBar}>
        <div className={styles.statCard}><span className={styles.statValue}>{stats.total}</span><span className={styles.statLabel}>Total</span></div>
        <div className={styles.statCard}><span className={styles.statValue}>{stats.ready}</span><span className={styles.statLabel}>Ready</span></div>
        <div className={styles.statCard}><span className={styles.statValue}>{stats.training}</span><span className={styles.statLabel}>Training</span></div>
        <div className={styles.statCard}><span className={styles.statValue}>{stats.datasets}</span><span className={styles.statLabel}>Sources</span></div>
      </div>

      {topTab === 'models' && (
        <>
          <div className={styles.toolbar}>
            <div className={styles.filterGroup}>
              {(['all', 'ready', 'training', 'failed'] as FilterTab[]).map(f => (
                <button key={f} className={`${styles.filterBtn} ${filterTab === f ? styles.filterBtnActive : ''}`} onClick={() => setFilterTab(f)}>{f.charAt(0).toUpperCase() + f.slice(1)}</button>
              ))}
            </div>
            <div className={styles.searchInput}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input placeholder="Search models…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <span className={styles.toolbarSpacer} />
            <button className={styles.newTrainingBtn} onClick={() => setShowWizard(true)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 3v10M3 8h10" /></svg>
              New training
            </button>
          </div>

          <div className={styles.table}>
            <div className={styles.tableInner}>
              <div className={styles.tableHead}>
                <span className={styles.tableHeadCell}>Model</span>
                <span className={styles.tableHeadCell}>Status</span>
                <span className={styles.tableHeadCell}>Type</span>
                <span className={styles.tableHeadCell}>Metrics</span>
                <span className={styles.tableHeadCell}>Updated</span>
                <span className={styles.tableHeadCell}></span>
              </div>
              {isLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
              ) : filtered.length === 0 ? (
                <div className={styles.emptyState}>
                  <svg className={styles.emptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M24 6L6 15l18 9 18-9L24 6z" /><path d="M6 33l18 9 18-9" /><path d="M6 24l18 9 18-9" /></svg>
                  <h3 className={styles.emptyTitle}>{searchQuery ? `No results for "${searchQuery}"` : 'No models yet'}</h3>
                  <p className={styles.emptyDesc}>{searchQuery ? 'Try a different search.' : 'Create your first training to get started.'}</p>
                  {!searchQuery && <button className={styles.newTrainingBtn} onClick={() => setShowWizard(true)}>New training</button>}
                </div>
              ) : filtered.map(run => {
                const meta = run.metadata || {} as TrainingRunMetadata;
                const st = meta.status || 'queued';
                return (
                  <div key={run.id} className={styles.tableRow} onClick={() => selectRun(run)}>
                    <div className={styles.modelName}>
                      <div className={`${styles.modelIcon} ${typeStyle(meta.model_type || 'llm-finetune')}`}><TypeIcon type={meta.model_type || 'llm-finetune'} /></div>
                      <div className={styles.modelInfo}>
                        <span className={styles.modelTitle}>{run.name}</span>
                        <span className={styles.modelBase}>{meta.base_model || '—'} · {providerLabel(meta.provider || '')}</span>
                      </div>
                    </div>
                    <div>
                      <span className={`${styles.statusBadge} ${styles[`status${st.charAt(0).toUpperCase() + st.slice(1)}` as keyof typeof styles]}`}>
                        <span className={`${styles.statusDot} ${st === 'training' ? styles.statusDotPulse : ''}`} />
                        {st === 'training' ? `${Math.round(meta.progress || 0)}%` : st.charAt(0).toUpperCase() + st.slice(1)}
                      </span>
                      {st === 'training' && <div className={styles.progressBar} style={{ marginTop: 6, width: 80 }}><div className={styles.progressFill} style={{ width: `${meta.progress || 0}%` }} /></div>}
                    </div>
                    <span className={styles.tableCell}>{typeLabel(meta.model_type || 'llm-finetune')}</span>
                    <div className={styles.metricsCell}>
                      {meta.metrics?.accuracy !== undefined ? (
                        <><span className={styles.metricRow}><span className={styles.metricLabel}>Acc:</span><span className={styles.metricValue}>{(meta.metrics.accuracy * 100).toFixed(1)}%</span></span>
                        {meta.metrics.loss !== undefined && <span className={styles.metricRow}><span className={styles.metricLabel}>Loss:</span><span className={styles.metricValue}>{meta.metrics.loss.toFixed(3)}</span></span>}</>
                      ) : <span className={styles.tableCell}>—</span>}
                    </div>
                    <span className={styles.tableCell}>{formatDate(run.updated_at)}</span>
                    <div className={styles.actionsCell}>
                      <button className={styles.actionBtn} onClick={e => { e.stopPropagation(); toast.info('Menu coming soon'); }}>
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="3" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="8" cy="13" r="1.5" /></svg>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {topTab === 'runs' && <div className={styles.emptyState} style={{ flex: 1 }}><h3 className={styles.emptyTitle}>Training Runs</h3><p className={styles.emptyDesc}>Detailed logs of all jobs.</p></div>}
      {topTab === 'endpoints' && <div className={styles.emptyState} style={{ flex: 1 }}><h3 className={styles.emptyTitle}>Endpoints</h3><p className={styles.emptyDesc}>Deploy models as REST APIs.</p></div>}
      {topTab === 'playground' && <div className={styles.emptyState} style={{ flex: 1 }}><h3 className={styles.emptyTitle}>Playground</h3><p className={styles.emptyDesc}>Test models from their detail view.</p></div>}

      {showWizard && <TrainingWizard userId={userId} onCreated={handleWizardCreated} onClose={() => setShowWizard(false)} />}
    </div>
  );
}