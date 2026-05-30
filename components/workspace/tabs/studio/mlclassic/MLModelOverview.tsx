'use client';

import React, { useState } from 'react';
import type { BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { getPurpose, type MLPurpose } from './mlPurposes';
import type { CreatedMLModel } from './CreateMLModelModal';
import type { ColumnMapping } from './TrainingDatasetCard';
import type { ForecastTrainingConfig, RegressionTrainingConfig, ClassificationTrainingConfig } from './TrainingConfigStep';
import type { ResourceConfig } from './ResourceConfigStep';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// TrainingRun snapshot — captured at submission time and frozen so that
// the overview can render the historical run even if the wizard's
// current state has diverged. Backend will replace local state with a
// fetched list once the submission endpoint is wired.
// ─────────────────────────────────────────────────────────────────────

export type TrainingRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface TrainingRun {
  id: string;
  versionName: string;
  description: string;
  startedAt: string;          // ISO
  status: TrainingRunStatus;
  configurationVersion: number;
  /** BullMQ job id — null on placeholder runs the configurations
   *  endpoint creates on Save. The Start-training gating reads this:
   *  status='queued' + bullmqJobId=null means "placeholder, user
   *  hasn't actually started training yet, button stays enabled". */
  bullmqJobId?: string | null;

  // Frozen snapshot
  purpose: MLPurpose;
  trainingDataset: BrowsedItem | null;
  secondaryDataset: BrowsedItem | null; // static (forecast) or test (regression/classif.)
  columnMapping: ColumnMapping;
  forecastConfig?: ForecastTrainingConfig;
  regressionConfig?: RegressionTrainingConfig;
  classificationConfig?: ClassificationTrainingConfig;
  resourceConfig: ResourceConfig;
}

// ─────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────

function formatRunTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function Chevron({ up }: { up: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'rotate(180deg)' : undefined, transition: 'transform .15s ease', color: 'var(--ws-text-tertiary)' }}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function StatusBadge({ status }: { status: TrainingRunStatus }) {
  const cls = {
    queued:    s.statusBadgeQueued,
    running:   s.statusBadgeRunning,
    succeeded: s.statusBadgeSucceeded,
    failed:    s.statusBadgeFailed,
  }[status];
  const icon = {
    queued: (
      <svg width="8" height="8" viewBox="0 0 24 24" fill="var(--ws-text-on-accent)"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
    ),
    running: (
      <svg width="8" height="8" viewBox="0 0 24 24" fill="var(--ws-text-on-accent)"><path d="M6 4l14 8-14 8V4z" /></svg>
    ),
    succeeded: (
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
    ),
    failed: (
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="3.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
    ),
  }[status];
  const label = { queued: 'Queued', running: 'Running', succeeded: 'Succeeded', failed: 'Failed' }[status];
  return (
    <span className={`${s.statusBadge} ${cls}`}>
      <span className={s.statusBadgeIcon}>{icon}</span>
      <span>{label}</span>
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Right sidebar — run details with 4 tabs (Inputs / Parameters / Resources / Changelog)
// ─────────────────────────────────────────────────────────────────────

type DetailTab = 'inputs' | 'parameters' | 'resources' | 'changelog';

function RunDetailSidebar({
  model, run,
}: {
  model: CreatedMLModel;
  run: TrainingRun;
}) {
  const [activeTab, setActiveTab] = useState<DetailTab>('inputs');
  const [trainExpanded, setTrainExpanded] = useState(true);
  const [secondaryExpanded, setSecondaryExpanded] = useState(false);
  const purposeDef = getPurpose(run.purpose);

  const secondaryLabel = run.purpose === 'forecast' ? 'Static data' : 'Test dataset';

  return (
    <aside className={s.overviewSidebar}>
      <div className={s.overviewSidebarHeader}>
        <h2 className={s.overviewSidebarTitle}>{run.versionName}</h2>
        <p className={s.overviewSidebarTimestamp}>{formatRunTimestamp(run.startedAt)}</p>
        <div className={s.overviewSidebarBadges}>
          <span className={s.overviewSidebarBadge}>
            {renderIconByName('learning', 14, 'var(--ws-accent-info)')}
            <span>{model.name}</span>
          </span>
          <span className={s.overviewSidebarBadge}>
            <span style={{ color: purposeDef.color, display: 'flex' }}>{purposeDef.icon}</span>
            <span>{purposeDef.title}</span>
          </span>
        </div>
      </div>

      <div className={s.overviewSidebarTabs}>
        {(['inputs', 'parameters', 'resources', 'changelog'] as DetailTab[]).map(t => (
          <button
            key={t}
            type="button"
            className={`${s.overviewSidebarTab} ${activeTab === t ? s.overviewSidebarTabActive : ''}`}
            onClick={() => setActiveTab(t)}
          >
            {t === 'inputs' && 'Inputs'}
            {t === 'parameters' && 'Parameters'}
            {t === 'resources' && 'Resources'}
            {t === 'changelog' && 'Changelog'}
          </button>
        ))}
      </div>

      <div className={s.overviewSidebarBody}>

        {activeTab === 'inputs' && (
          <>
            <h4 className={s.overviewSidebarSectionTitle}>Training datasets</h4>
            <div className={s.overviewDatasetCard}>
              <div
                className={s.overviewDatasetHeader}
                onClick={() => setTrainExpanded(e => !e)}
                role="button"
                tabIndex={0}
              >
                <span className={s.overviewDatasetIcon}>{renderDatasetIcon(14)}</span>
                <span className={s.overviewDatasetLabel}>Training dataset</span>
                <span className={s.flexSpacer} />
                <span className={s.overviewDatasetValue}>
                  {run.trainingDataset?.displayName || run.trainingDataset?.name || '—'}
                </span>
                <Chevron up={trainExpanded} />
              </div>
              {trainExpanded && (
                <div className={s.overviewDatasetBody}>
                  <h5 className={s.overviewMappingTitle}>Column mapping</h5>
                  <RunInputsMapping mapping={run.columnMapping} purpose={run.purpose} />
                </div>
              )}
            </div>

            <h4 className={s.overviewSidebarSectionTitle} style={{ marginTop: 16 }}>Other datasets</h4>
            <div className={s.overviewDatasetCard}>
              <div
                className={s.overviewDatasetHeader}
                onClick={() => setSecondaryExpanded(e => !e)}
                role="button"
                tabIndex={0}
              >
                <span className={s.overviewDatasetIcon}>{renderDatasetIcon(14)}</span>
                <span className={s.overviewDatasetLabel}>{secondaryLabel}</span>
                <span className={s.flexSpacer} />
                <span className={`${s.overviewDatasetValue} ${!run.secondaryDataset ? s.overviewDatasetValueMuted : ''}`}>
                  {run.secondaryDataset?.displayName || run.secondaryDataset?.name || 'No dataset mapped'}
                </span>
                <Chevron up={secondaryExpanded} />
              </div>
              {secondaryExpanded && run.secondaryDataset && (
                <div className={s.overviewDatasetBody}>
                  <p className={s.overviewSidebarMuted}>{run.secondaryDataset.displayName || run.secondaryDataset.name}</p>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'parameters' && <RunParametersTab run={run} />}
        {activeTab === 'resources'  && <RunResourcesTab  run={run} />}
        {activeTab === 'changelog'  && <RunChangelogTab  run={run} />}

      </div>
    </aside>
  );
}

// Compact list of column mapping rows for the Inputs tab.
function RunInputsMapping({ mapping, purpose }: { mapping: ColumnMapping; purpose: MLPurpose }) {
  const rows: Array<{ label: string; value: string | null }> = [];

  rows.push({ label: 'Target column', value: mapping.targetCol });
  if (purpose === 'forecast') {
    rows.push({ label: 'Timestamp column', value: mapping.timestampCol });
    if (mapping.itemIdCol) rows.push({ label: 'Item ID column', value: mapping.itemIdCol });
    if (mapping.knownCovariates.length) rows.push({ label: 'Known covariates', value: mapping.knownCovariates.join(', ') });
  } else {
    if (mapping.excludedFromTraining.length) rows.push({ label: 'Excluded from training', value: mapping.excludedFromTraining.join(', ') });
  }

  return (
    <div className={s.overviewKvList}>
      {rows.map((r) => (
        <div key={r.label} className={s.overviewKvRow}>
          <span className={s.overviewKvLabel}>{r.label}</span>
          <span className={s.overviewKvValue}>{r.value || '—'}</span>
        </div>
      ))}
    </div>
  );
}

function RunParametersTab({ run }: { run: TrainingRun }) {
  const kv: Array<{ label: string; value: string | number | boolean | null }> = [];

  if (run.purpose === 'forecast' && run.forecastConfig) {
    const c = run.forecastConfig;
    kv.push(
      { label: 'Forecast horizon',    value: c.forecastHorizon },
      { label: 'Evaluation metric',   value: c.evaluationMetric },
      { label: 'Time limit',          value: c.timeLimitSeconds ? `${c.timeLimitSeconds}s` : '—' },
      { label: 'Training preset',     value: c.trainingPreset },
      { label: 'Ensemble enabled',    value: c.enableEnsemble ? 'Yes' : 'No' },
      { label: 'Excluded models',     value: c.excludedModelTypes.length ? c.excludedModelTypes.join(', ') : '—' },
    );
  } else if (run.purpose === 'regression' && run.regressionConfig) {
    const c = run.regressionConfig;
    kv.push(
      { label: 'Evaluation metric',   value: c.evaluationMetric },
      { label: 'Training preset',     value: c.trainingPreset },
      { label: 'Training time limit', value: c.trainingTimeLimitSeconds ? `${c.trainingTimeLimitSeconds}s` : '—' },
      { label: 'Inference time limit',value: c.inferenceTimeLimitSeconds ? `${c.inferenceTimeLimitSeconds}s` : '—' },
      { label: 'Excluded models',     value: c.excludedModelTypes.length ? c.excludedModelTypes.join(', ') : '—' },
      { label: 'Prediction column',   value: c.predictionColumnName || '—' },
      { label: 'Refit on full data',  value: c.refitOnFullData ? 'Yes' : 'No' },
    );
  } else if (run.purpose === 'classification' && run.classificationConfig) {
    const c = run.classificationConfig;
    kv.push(
      { label: 'Evaluation metric',   value: c.evaluationMetric },
      { label: 'Training preset',     value: c.trainingPreset },
      { label: 'Training time limit', value: c.trainingTimeLimitSeconds ? `${c.trainingTimeLimitSeconds}s` : '—' },
      { label: 'Inference time limit',value: c.inferenceTimeLimitSeconds ? `${c.inferenceTimeLimitSeconds}s` : '—' },
      { label: 'Excluded models',     value: c.excludedModelTypes.length ? c.excludedModelTypes.join(', ') : '—' },
      { label: 'Prediction column',   value: c.predictionColumnName || '—' },
      { label: 'Refit on full data',  value: c.refitOnFullData ? 'Yes' : 'No' },
      { label: 'Predict probabilities', value: c.predictProbabilities ? 'Yes' : 'No' },
    );
  }

  return (
    <div className={s.overviewKvList}>
      {kv.map((r) => (
        <div key={r.label} className={s.overviewKvRow}>
          <span className={s.overviewKvLabel}>{r.label}</span>
          <span className={s.overviewKvValue}>{String(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

function RunResourcesTab({ run }: { run: TrainingRun }) {
  return (
    <div className={s.overviewKvList}>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>vCPU</span>
        <span className={s.overviewKvValue}>{run.resourceConfig.vcpuCores} cores</span>
      </div>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>Memory</span>
        <span className={s.overviewKvValue}>{run.resourceConfig.memoryGb} GB</span>
      </div>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>GPU</span>
        <span className={s.overviewKvValue}>{run.resourceConfig.enableGpu ? 'Enabled' : 'Disabled'}</span>
      </div>
    </div>
  );
}

function RunChangelogTab({ run }: { run: TrainingRun }) {
  return (
    <div className={s.overviewKvList}>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>Version name</span>
        <span className={s.overviewKvValue}>{run.versionName}</span>
      </div>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>Started at</span>
        <span className={s.overviewKvValue}>{formatRunTimestamp(run.startedAt)}</span>
      </div>
      <div className={s.overviewKvRow}>
        <span className={s.overviewKvLabel}>Configuration version</span>
        <span className={s.overviewKvValue}>{run.configurationVersion}</span>
      </div>
      {run.description && (
        <div className={`${s.overviewKvRow} ${s.overviewKvRowStacked}`}>
          <span className={s.overviewKvLabel}>Description</span>
          <span className={s.overviewKvValue} style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{run.description}</span>
        </div>
      )}
      {!run.description && (
        <div className={s.overviewKvRow}>
          <span className={s.overviewKvLabel}>Description</span>
          <span className={`${s.overviewKvValue} ${s.overviewDatasetValueMuted}`}>No description provided</span>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────

interface Props {
  model: CreatedMLModel;
  runs: TrainingRun[];
  onEditConfiguration: () => void;
  /** Blue button. Parent submits the run directly using the latest saved
   *  configuration — no modal in between. */
  onStartNewRun: () => void;
  /** While the parent's POST /api/ml/runs is in flight. Disables the
   *  button and swaps the label to "Starting…" so the user knows the
   *  click registered. */
  startingRun?: boolean;
  /** When false the blue button is disabled (no configuration saved or
   *  another submission in flight). */
  canStartRun?: boolean;
  /** Synthesised TrainingRun-shaped view-model built from the latest
   *  saved configuration. Used by the right sidebar when there are no
   *  real runs yet, so the user can still inspect what they just saved
   *  (inputs/parameters/resources/changelog tabs stay populated). */
  configPreview?: TrainingRun | null;
  /** Called when the user clicks "View model" — parent swaps the
   *  overview for the model-artifact detail page. */
  onViewModel?: () => void;
}

export default function MLModelOverview({
  model, runs,
  onEditConfiguration, onStartNewRun,
  startingRun = false, canStartRun = true,
  configPreview = null,
  onViewModel,
}: Props) {
  const [selectedRunId, setSelectedRunId] = useState<string | null>(runs[0]?.id ?? null);
  // Sidebar source of truth: a real selected run when one exists, the
  // first run as a fallback, otherwise the latest saved configuration
  // rendered as a preview so the right pane is never empty.
  const selectedRun = runs.find(r => r.id === selectedRunId) || runs[0] || configPreview || null;
  const purposeDef = getPurpose(model.purpose);
  const modelPath = `${model.location.folderPath || ''}/${model.name}`.replace(/\/+/g, '/');

  return (
    <div className={s.overviewWrap}>
      {/* ── Main column ── */}
      <main className={s.overviewMain}>

        {/* Model header card */}
        <div className={s.overviewHeaderCard}>
          <span className={s.overviewHeaderIcon} style={{ background: purposeDef.bgColor, color: purposeDef.color }}>
            {purposeDef.icon}
          </span>
          <div className={s.overviewHeaderTextGroup}>
            <span className={s.overviewHeaderName}>{model.name}</span>
            <span className={s.overviewHeaderPath}>{modelPath}</span>
          </div>
          <button type="button" className={s.overviewHeaderBtn} onClick={onViewModel}>
            View model
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 6 }}>
              <path d="M3 13L13 3M7 3h6v6" />
            </svg>
          </button>
        </div>

        {/* Recent training runs */}
        <div className={s.overviewRunsSection}>
          <div className={s.overviewRunsHeader}>
            <h3 className={s.overviewRunsTitle}>Recent training runs</h3>
            <div className={s.overviewRunsActions}>
              <button type="button" className={s.overviewBtnSecondary} onClick={onEditConfiguration}>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 6 }}>
                  <path d="M12 2l2 2-9 9H3v-2l9-9z" />
                </svg>
                Edit configuration
              </button>
              <button
                type="button"
                className={s.overviewBtnPrimary}
                onClick={onStartNewRun}
                disabled={!canStartRun || startingRun}
                style={startingRun ? { opacity: 0.85, cursor: 'not-allowed' } : undefined}
              >
                {startingRun ? (
                  <>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginRight: 6, animation: 'spin 1s linear infinite' }}>
                      <path d="M8 1a7 7 0 1 0 7 7" strokeLinecap="round" />
                    </svg>
                    Training in progress…
                  </>
                ) : (
                  <>
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" style={{ marginRight: 6 }}>
                      <path d="M4 2l10 6-10 6V2z" />
                    </svg>
                    Start training run
                  </>
                )}
              </button>
              <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
            </div>
          </div>

          <div className={s.overviewRunsTable}>
            <div className={s.overviewRunsTableHead}>
              <span>NAME</span>
              <span>STARTED AT</span>
              <span>STATUS</span>
              <span>CONFIGURATION VERSION</span>
              <span>BUILD</span>
            </div>
            {runs.length === 0 ? (
              <div className={s.overviewRunsEmpty}>No training runs yet.</div>
            ) : (
              runs.map((run) => (
                <div
                  key={run.id}
                  className={`${s.overviewRunsRow} ${selectedRunId === run.id ? s.overviewRunsRowActive : ''}`}
                  onClick={() => setSelectedRunId(run.id)}
                >
                  <span className={s.overviewRunsCellName}>{run.versionName}</span>
                  <span className={s.overviewRunsCell}>{formatRunTimestamp(run.startedAt)}</span>
                  <span className={s.overviewRunsCell}><StatusBadge status={run.status} /></span>
                  <span className={s.overviewRunsCell}>{run.configurationVersion}</span>
                  <span className={s.overviewRunsCell}>
                    <button
                      type="button"
                      className={s.overviewBuildLink}
                      onClick={(e) => { e.stopPropagation(); /* TODO open build log */ }}
                    >
                      View build
                      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 4 }}>
                        <path d="M3 13L13 3M7 3h6v6" />
                      </svg>
                    </button>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

      </main>

      {/* ── Right sidebar ── */}
      {selectedRun && <RunDetailSidebar model={model} run={selectedRun} />}
    </div>
  );
}
