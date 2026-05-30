'use client';

// components/workspace/tabs/studio/mlclassic/ExperimentsTab.tsx
//
// Phase 4.4 rebuild — Foundry-parity Experiments tab.
//
// Layout
// ──────
//   Sidebar (left)
//     · "Comparing experiments" header
//     · Selected run pill (de-selectable)
//     · "All experiments from {branch}" footer + workspace runs list
//
//   Main (right)
//     · Subtabs: Metrics | Plots | Tables
//     · Metrics:  Parameters table + purpose-aware metric cards
//                 + leaderboard preview (loaded from leaderboard.json)
//     · Plots:    feature_importance (data-driven, bar chart) +
//                 purpose-specific plot placeholders (Phase 4.5 plotly)
//     · Tables:   artifacts list with size + download links
//
// Data flow
// ─────────
//   useWorkspaceRuns()              → sidebar list
//   useRunDetail(selectedRunId)     → run row + params + metrics + artifacts
//   useRunArtifactJson(runId, ...)  → leaderboard.json, feature_importance.json
//                                     (lazy-fetched per subtab)
//
// Purpose-awareness comes from `purpose-catalogs.ts`:
//   - METRICS_BY_PURPOSE drives the metric card grid
//   - PLOTS_BY_PURPOSE drives the plot slots
// Adding a new metric / plot kind is one diff to the catalog.

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Purpose } from '@/lib/ml/contracts/train-v2';
import { useRunArtifactJson } from '@/lib/ml/runs/use-run-artifact';
import { useRunDetail } from '@/lib/ml/runs/use-run-detail';
import type { RunDetailResponse, RunSummaryWire } from '@/lib/ml/runs/types-detail';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import {
  findArtifactByKind,
  parseFeatureImportanceArtifact,
  parseLeaderboardArtifact,
  parseMetricsArtifact,
  type FeatureImportanceEntry,
  type LeaderboardRow,
  type MetricsArtifact,
} from '@/lib/ml/ui/artifact-parsers';
import { formatFileSize } from '@/lib/ml/ui/overview-derivations';
import {
  formatMetric,
  getPlotsForPurpose,
  groupMetricsByPurpose,
  type MetricSpec,
  type PlotSpec,
} from '@/lib/ml/ui/purpose-catalogs';
import PlotShell from './experiments/PlotShell';
import {
  ConfusionMatrixChart,
  PredictedVsActualChart,
  ResidualsDiagnosticsChart,
  ROCCurveChart,
} from './experiments/PurposePlots';
import {
  ScoreVsFitTimeChart,
  ScoreVsLatencyChart,
  ModelTypeDistributionChart,
  OverfittingDiagnosticChart,
  ModelEnsembleChart,
  ForecastVsActualChart,
  QuantileBandsChart,
} from './experiments/LeaderboardPlots';
import AISummaryModal from './experiments/AISummaryModal';
import { useRunSummary } from './experiments/use-run-summary';
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────
// Layout primitives — minimal inline styles (Phase 4.5 polish moves
// to the CSS module if the patterns stabilise).
// ─────────────────────────────────────────────────────────────────

// Page wrapper. ExperimentsTab renders directly inside `.detailBody`
// (a flex row with NO padding and NO justify-content), unlike Overview
// which lives inside `.detailMain` (centered + padded). So we have to
// self-center via margin-inline:auto AND provide our own padding so the
// content doesn't sit flush against the sidebar of the workspace shell.
const stylePage: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '240px 1fr',
  gap: 24,
  alignItems: 'flex-start',
  width: '100%',
  maxWidth: 1400,
  marginInline: 'auto',
  alignSelf: 'stretch',
  padding: '32px 48px',
  overflowY: 'auto',
  minHeight: 0,
  boxSizing: 'border-box',
};

// Sidebar / card visuals borrowed from the wizard's wizCard tokens:
// border 1px #dce0e5, radius 4, background #fff. No internal header
// separator — the title carries its own bottom margin instead.
const styleSidebar: React.CSSProperties = {
  background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

const styleMain: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
};

const styleCard: React.CSSProperties = {
  background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  padding: 24,
};

// Section title inside a wizCard-shaped block. Same typography as
// wiz.wizCardHeading — 14px / 600 / margin-bottom 16.
const styleCardHeader: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ws-text)',
  marginBottom: 16,
};

// The card already owns the 24px padding. styleCardBody stays as an
// empty object so the existing JSX (`<div style={styleCardBody}>…`)
// keeps working while contributing no extra padding.
const styleCardBody: React.CSSProperties = {};

const styleSubtabs: React.CSSProperties = {
  display: 'flex',
  gap: 4,
  borderBottom: '1px solid var(--ws-border-light)',
};

const styleSubtab = (active: boolean): React.CSSProperties => ({
  padding: '8px 16px',
  fontSize: 13,
  fontWeight: active ? 600 : 500,
  color: active ? 'var(--ws-accent-primary)' : 'var(--ws-text-secondary)',
  background: 'transparent',
  border: 'none',
  borderBottom: active ? '2px solid var(--ws-accent-primary)' : '2px solid transparent',
  marginBottom: -1,
  cursor: 'pointer',
});

const styleMetricGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 16,
};

const styleMetricCard: React.CSSProperties = {
  background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  padding: 20,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const styleMetricCardHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
};

const styleMetricCardTitle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: 'var(--ws-text)',
  letterSpacing: 0.1,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

const styleExpandBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 24,
  height: 24,
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'var(--ws-text-secondary)',
  cursor: 'pointer',
  borderRadius: 3,
  flexShrink: 0,
};

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

type Subtab = 'metrics' | 'images' | 'plots' | 'tables';
type MetricLayout = 'grid' | 'wide';

interface ExperimentsTabProps {
  branchName?: string;
  /**
   * Phase 7.4 — model id whose runs populate the sidebar. When
   * omitted (or empty string), the sidebar shows every workspace
   * run (pre-7.4 behaviour). Production callers (MLModelDetail)
   * always pass a real id so the user sees only this model's
   * history.
   */
  modelNameOrId?: string;
}

// ─────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────

export default function ExperimentsTab({
  branchName = 'master',
  modelNameOrId,
}: ExperimentsTabProps) {
  // Resolve canonical ml_registered_models.id. Under the new paradigm
  // modelNameOrId is the project_files.id passed from MLModelDetail;
  // runs are stored with model_id = ml_registered_models.id. Without
  // this hop the workspace-runs filter never matches anything and the
  // sidebar list stays empty even though the runs exist.
  const configurationsQuery = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', modelNameOrId, 'configurations'],
    enabled: !!modelNameOrId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelNameOrId!)}/configurations?limit=1`);
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  const canonicalModelId =
    configurationsQuery.data?.configurations?.[0]?.modelId ?? modelNameOrId;
  const { runs, isLoading: runsLoading, isError: runsError } = useWorkspaceRuns({
    limit: 50,
    modelId: canonicalModelId,
  });
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [subtab, setSubtab] = useState<Subtab>('metrics');
  const [metricLayout, setMetricLayout] = useState<MetricLayout>('grid');

  const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
  const terminalRuns = runs.filter((r) => TERMINAL.has(r.status));
  const effectiveSelectedId = selectedRunId ?? terminalRuns[0]?.id ?? null;
  const selectedSummary = runs.find((r) => r.id === effectiveSelectedId) ?? null;

  return (
    <div style={stylePage}>
      <ComparingExperimentsSidebar
        runs={runs}
        loading={runsLoading}
        error={runsError}
        branchName={branchName}
        selectedId={effectiveSelectedId}
        onSelect={setSelectedRunId}
      />
      <main style={styleMain}>
        {effectiveSelectedId == null ? (
          <EmptyMainState />
        ) : (
          <SelectedRunPanel
            runId={effectiveSelectedId}
            summary={selectedSummary}
            subtab={subtab}
            onSubtab={setSubtab}
            metricLayout={metricLayout}
            onMetricLayout={setMetricLayout}
          />
        )}
      </main>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Sidebar
// ─────────────────────────────────────────────────────────────────

function ComparingExperimentsSidebar({
  runs, loading, error, branchName, selectedId, onSelect,
}: {
  runs: RunSummaryWire[];
  loading: boolean;
  error: boolean;
  branchName: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  return (
    <aside style={styleSidebar}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text)' }}>
          Comparing experiments
        </div>
        <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
          Click a run to inspect its metrics, plots, and artifacts.
        </div>
      </div>

      <div style={{ height: 1, background: 'var(--ws-bg-subtle)', margin: '4px 0' }} />

      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)', letterSpacing: 0.4 }}>
        ALL EXPERIMENTS FROM
      </div>
      <button
        type="button"
        className={e.expBranchPill}
        style={{ cursor: 'default', alignSelf: 'flex-start' }}
        title="Branch picker arrives in Phase 4.6"
      >
        <BranchIcon />
        <span>{branchName}</span>
      </button>

      <div style={{ height: 1, background: 'var(--ws-bg-subtle)', margin: '4px 0' }} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 480, overflowY: 'auto' }}>
        {loading && (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 4px' }}>Loading runs…</div>
        )}
        {error && (
          <div style={{ fontSize: 12, color: 'var(--ws-accent-error)', padding: '8px 4px' }}>Failed to load runs.</div>
        )}
        {!loading && !error && runs.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 4px', fontStyle: 'italic' }}>
            No runs in this workspace yet.
          </div>
        )}
        {runs.map((r) => (
          <SidebarRunRow
            key={r.id}
            run={r}
            active={r.id === selectedId}
            onClick={() => onSelect(r.id === selectedId ? null : r.id)}
          />
        ))}
      </div>
    </aside>
  );
}

function SidebarRunRow({
  run, active, onClick,
}: {
  run: RunSummaryWire;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        textAlign: 'left',
        padding: '8px 10px',
        border: '1px solid',
        borderColor: active ? 'var(--ws-accent-primary)' : 'transparent',
        borderRadius: 4,
        background: active ? 'var(--ws-accent-primary-softer)' : 'transparent',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      <span style={{ fontSize: 12.5, color: 'var(--ws-text)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
        <StatusDot status={run.status} error={run.error} />
        {run.name}
      </span>
      {run.status === 'failed' && run.error && (
        <span style={{ fontSize: 10.5, color: 'var(--ws-accent-error)', lineHeight: 1.3, marginTop: 1 }}>
          {humanizeRunError(run.error).replace('Training failed: ', '')}
        </span>
      )}
      <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)' }}>
        {formatSidebarDate(run.created_at)}
      </span>
      <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', display: 'flex', alignItems: 'center', gap: 5 }}>
        <BranchIcon />
        <span>master</span>
        <span style={{ margin: '0 1px' }}>·</span>
        <span>Node</span>
      </span>
    </button>
  );
}

function StatusDot({ status, error }: { status: RunSummaryWire['status']; error?: string | null }) {
  const color = {
    pending: 'var(--ws-text-tertiary)',
    running: 'var(--ws-accent-warning)',
    succeeded: 'var(--ws-accent-success)',
    failed: 'var(--ws-accent-error)',
    cancelled: 'var(--ws-text-secondary)',
  }[status] ?? 'var(--ws-text-tertiary)';

  const tooltip = status === 'failed' && error
    ? humanizeRunError(error)
    : status === 'running' ? 'Training in progress…'
    : status === 'pending' ? 'Queued — waiting to start'
    : status === 'cancelled' ? 'Cancelled by user'
    : status === 'succeeded' ? 'Completed successfully'
    : undefined;

  return (
    <span
      title={tooltip}
      style={{
        width: 8, height: 8, borderRadius: '50%',
        background: color, display: 'inline-block', flexShrink: 0,
        cursor: tooltip ? 'help' : undefined,
      }}
    />
  );
}

function humanizeRunError(raw: string): string {
  if (raw.includes('No models were trained successfully'))
    return 'Training failed: No models could be trained. This usually means the dataset is too small or the target column has too few valid values. Try a larger dataset.';
  if (raw.includes('Object not found') || raw.includes('does not exist'))
    return 'Training failed: The dataset file was not found in storage. Try creating a new version.';
  if (raw.includes('ignored_columns'))
    return 'Training failed: Internal configuration error with column mapping. Please update the runner.';
  if (raw.includes('timeout') || raw.includes('TIMEOUT'))
    return 'Training failed: The training job exceeded the time limit. Increase the time_limit or use a smaller dataset.';
  if (raw.includes('out of memory') || raw.includes('OOM'))
    return 'Training failed: Ran out of memory. Try reducing the dataset size or increasing compute resources.';
  if (raw.includes('PERSIST_ERROR') || raw.includes('tracking insert'))
    return 'Training completed but results could not be saved. This is a database issue — please retry.';
  if (raw.length > 120)
    return `Training failed: ${raw.slice(0, 120)}…`;
  return `Training failed: ${raw}`;
}

function formatSidebarDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
    }) + ', ' + d.toLocaleTimeString(undefined, {
      hour: 'numeric', minute: '2-digit',
    });
  } catch { return iso; }
}

// ─────────────────────────────────────────────────────────────────
// Main panel — selected run
// ─────────────────────────────────────────────────────────────────

function EmptyMainState() {
  return (
    <div style={{ ...styleCard, padding: 48, textAlign: 'center' }}>
      <div style={{ fontSize: 14, color: 'var(--ws-text)', fontWeight: 600, marginBottom: 8 }}>
        No run selected
      </div>
      <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>
        Pick a run from the sidebar to compare metrics, plots, and artifacts.
      </div>
    </div>
  );
}

function SelectedRunPanel({
  runId, summary, subtab, onSubtab, metricLayout, onMetricLayout,
}: {
  runId: string;
  summary: RunSummaryWire | null;
  subtab: Subtab;
  onSubtab: (s: Subtab) => void;
  metricLayout: MetricLayout;
  onMetricLayout: (l: MetricLayout) => void;
}) {
  const { data: detail, isLoading, isError, error } = useRunDetail(runId);
  const purpose: Purpose | null = detail?.run.purpose ?? null;
  const [summaryOpen, setSummaryOpen] = React.useState(false);
  // Shared React Query cache with AISummaryModal — when the modal
  // POSTs and writes the result, this hook's data flips, the button
  // label re-renders, and the modal can reopen as read-only by
  // receiving `existingSummary={aiSummary}`.
  const { summary: aiSummary, hasSummary } = useRunSummary(runId, {
    enabled: detail?.run.status === 'succeeded',
  });

  if (isLoading && !detail) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
        Loading run details…
      </div>
    );
  }
  if (isError) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: 'var(--ws-accent-error)', fontSize: 13 }}>
        {error?.message ?? 'Failed to load run.'}
      </div>
    );
  }
  if (!detail) return null;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', borderBottom: '1px solid var(--ws-border-light)' }}>
        <div style={{ ...styleSubtabs, borderBottom: 'none' }}>
          <button type="button" style={styleSubtab(subtab === 'metrics')} onClick={() => onSubtab('metrics')}>Metrics</button>
          <button type="button" style={styleSubtab(subtab === 'images')}  onClick={() => onSubtab('images')}>Images</button>
          <button type="button" style={styleSubtab(subtab === 'plots')}   onClick={() => onSubtab('plots')}>Plots</button>
          <button type="button" style={styleSubtab(subtab === 'tables')}  onClick={() => onSubtab('tables')}>Tables</button>
        </div>
        <div style={{ paddingBottom: 8 }}>
          <ActionBar
            subtab={subtab}
            metricLayout={metricLayout}
            onMetricLayout={onMetricLayout}
            onSummarize={() => setSummaryOpen(true)}
            canSummarize={detail.run.status === 'succeeded'}
            hasSummary={hasSummary}
          />
        </div>
      </div>

      {detail.run.status === 'failed' && detail.run.error && (
        <div style={{
          padding: '12px 16px', background: 'var(--ws-accent-error-soft)',
          border: '1px solid var(--ws-accent-error-border)', borderRadius: 4,
          display: 'flex', gap: 10, alignItems: 'flex-start',
        }}>
          <span style={{ color: 'var(--ws-accent-error)', fontSize: 16, lineHeight: 1, flexShrink: 0 }}>⚠</span>
          <div style={{ fontSize: 13, color: 'var(--ws-accent-error)', lineHeight: 1.5 }}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>Run failed</div>
            {humanizeRunError(detail.run.error)}
          </div>
        </div>
      )}

      {subtab === 'metrics' && <MetricsSubtab detail={detail} purpose={purpose} summary={summary} layout={metricLayout} />}
      {subtab === 'images'  && <ImagesSubtab />}
      {subtab === 'plots'   && <PlotsSubtab   detail={detail} purpose={purpose} />}
      {subtab === 'tables'  && <TablesSubtab  detail={detail} />}

      {summaryOpen && (
        <AISummaryModal
          runId={detail.run.id}
          runLabel={detail.run.name || detail.run.id.slice(0, 8)}
          existingSummary={aiSummary}
          onClose={() => setSummaryOpen(false)}
        />
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────
// Action bar — "Summarize with AI", "+ Add", Grid/Wide toggle
// ─────────────────────────────────────────────────────────────────

const styleActionBar: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
};

const styleActionBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '5px 12px',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

const styleToggleGroup: React.CSSProperties = {
  display: 'inline-flex',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  overflow: 'hidden',
};

const styleToggleBtn = (active: boolean): React.CSSProperties => ({
  padding: '5px 10px',
  border: 'none',
  background: active ? 'var(--ws-bg-hover)' : 'var(--ws-bg-elevated)',
  color: active ? 'var(--ws-text)' : 'var(--ws-text-secondary)',
  fontSize: 12,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
});

function ActionBar({
  subtab, metricLayout, onMetricLayout, onSummarize, canSummarize, hasSummary,
}: {
  subtab: Subtab;
  metricLayout: MetricLayout;
  onMetricLayout: (l: MetricLayout) => void;
  /** Opens the AI summary modal. The parent owns the open/close
   *  state so the modal mounts at a stable position in the tree. */
  onSummarize?: () => void;
  /** Disables the CTA when the run isn't in a terminal succeeded state
   *  — the endpoint rejects non-succeeded runs anyway, so we surface
   *  the gate at the click target instead of triggering a 409. */
  canSummarize?: boolean;
  /** True when the run already has a persisted summary (kind='summary'
   *  artifact on file). Flips the CTA from "Summarize with AI" →
   *  "View summary" and skips the disabled state since reading is
   *  always allowed. */
  hasSummary?: boolean;
}) {
  // hasSummary overrides canSummarize: even on a non-succeeded snapshot
  // the user should be able to read a summary that was generated before
  // re-running flipped the row out of 'succeeded'. canSummarize only
  // gates generating a new one.
  const summarizeDisabled = !onSummarize || (!hasSummary && !canSummarize);
  return (
    <div style={styleActionBar}>
      <button
        type="button"
        onClick={summarizeDisabled ? undefined : onSummarize}
        disabled={summarizeDisabled}
        title={
          summarizeDisabled
            ? 'Summary is only available for succeeded runs.'
            : hasSummary
              ? 'Open the AI-generated summary for this run.'
              : undefined
        }
        style={{
          ...styleActionBtn,
          color: summarizeDisabled ? 'var(--ws-text-tertiary)' : 'var(--ws-accent-primary)',
          borderColor: summarizeDisabled ? 'var(--ws-border-light)' : 'var(--ws-accent-primary)',
          cursor: summarizeDisabled ? 'not-allowed' : 'pointer',
        }}
      >
        <SummarizeIcon />
        {hasSummary ? 'View summary' : 'Summarize with AI'}
      </button>
      <button type="button" style={styleActionBtn}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>+</span>
        Add
      </button>
      {subtab === 'metrics' && (
        <div style={styleToggleGroup}>
          <button
            type="button"
            style={styleToggleBtn(metricLayout === 'grid')}
            onClick={() => onMetricLayout('grid')}
          >
            Grid
          </button>
          <button
            type="button"
            style={styleToggleBtn(metricLayout === 'wide')}
            onClick={() => onMetricLayout('wide')}
          >
            Wide
          </button>
        </div>
      )}
    </div>
  );
}

function SummarizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2v2M8 12v2M2 8h2M12 8h2M4.2 4.2l1.4 1.4M10.4 10.4l1.4 1.4M11.8 4.2l-1.4 1.4M5.6 10.4l-1.4 1.4" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// Images subtab (placeholder — Foundry parity)
// ─────────────────────────────────────────────────────────────────

function ImagesSubtab() {
  return (
    <div style={{ ...styleCard, padding: 48, textAlign: 'center' }}>
      <div style={{ fontSize: 14, color: 'var(--ws-text)', fontWeight: 600, marginBottom: 8 }}>
        No images logged
      </div>
      <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>
        Images logged during training will appear here.
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Metrics subtab
// ─────────────────────────────────────────────────────────────────

function MetricsSubtab({
  detail, purpose, summary, layout,
}: {
  detail: RunDetailResponse;
  purpose: Purpose | null;
  summary: RunSummaryWire | null;
  layout: MetricLayout;
}) {
  return (
    <>
      <ParametersCard detail={detail} purpose={purpose} summary={summary} />
      {purpose && <MetricCardsGrid detail={detail} purpose={purpose} layout={layout} />}
    </>
  );
}

function ParametersCard({
  detail, purpose, summary,
}: {
  detail: RunDetailResponse;
  purpose: Purpose | null;
  summary: RunSummaryWire | null;
}) {
  // Extract the user-facing parameters from the persisted config blob.
  const cfg = (detail.run.config ?? {}) as any;
  const evalMetric =
    cfg.regressionTrainingConfig?.evaluation_metric ??
    cfg.classificationTrainingConfig?.evaluation_metric ??
    cfg.forecastTrainingConfig?.evaluation_metric ??
    '—';
  const preset =
    cfg.regressionTrainingConfig?.training_preset ??
    cfg.classificationTrainingConfig?.training_preset ??
    cfg.forecastTrainingConfig?.training_preset ??
    '—';
  const timeLimit =
    cfg.regressionTrainingConfig?.training_time_limit_seconds ??
    cfg.classificationTrainingConfig?.training_time_limit_seconds ??
    cfg.forecastTrainingConfig?.time_limit_seconds ??
    null;
  const bestModelParam = detail.params.find((p) => p.key === 'best_model')?.value ?? '—';
  const problemType = purpose ?? '—';

  return (
    <div style={styleCard}>
      <div style={styleCardHeader}>Parameters</div>
      <div style={{ ...styleCardBody, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--ws-text-tertiary)', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
              <th style={{ ...tableTh, width: 24 }}></th>
              <th style={tableTh}>Experiment name</th>
              <th style={tableTh}>presets</th>
              <th style={tableTh}>eval_metric</th>
              <th style={tableTh}>time_limit</th>
              <th style={tableTh}>best_model</th>
              <th style={tableTh}>problem_type</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ ...tableTd, width: 24, paddingRight: 0 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--ws-accent-primary)', display: 'inline-block' }} />
              </td>
              <td style={tableTd}><span style={{ color: 'var(--ws-text)', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{summary?.name ?? detail.run.name}</span></td>
              <td style={tableTd}>{preset}</td>
              <td style={tableTd}>{evalMetric}</td>
              <td style={tableTd}>{timeLimit != null ? `${timeLimit}` : '—'}</td>
              <td style={tableTd}><span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{bestModelParam}</span></td>
              <td style={tableTd}>{problemType}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

const tableTh: React.CSSProperties = { padding: '0 12px 8px 0', borderBottom: '1px solid var(--ws-bg-subtle)' };
const tableTd: React.CSSProperties = { padding: '10px 12px 10px 0', color: 'var(--ws-text)' };

function metricsFromArtifact(artifact: MetricsArtifact | null): { key: string; value: number; step: number }[] {
  if (!artifact) return [];
  const rows: { key: string; value: number; step: number }[] = [];
  for (const [k, v] of Object.entries(artifact.val)) {
    rows.push({ key: `val.${k}`, value: v, step: 0 });
  }
  for (const [k, v] of Object.entries(artifact.test)) {
    rows.push({ key: `test.${k}`, value: v, step: 0 });
  }
  return rows;
}

function MetricCardsGrid({ detail, purpose, layout }: { detail: RunDetailResponse; purpose: Purpose; layout: MetricLayout }) {
  // Try table metrics first
  const tableGrouped = useMemo(
    () => groupMetricsByPurpose(purpose, detail.metrics),
    [detail.metrics, purpose],
  );

  // If table metrics don't produce catalog matches, fall back to metrics.json artifact
  const metricsArtifactId =
    findArtifactByKind(detail.artifacts, 'metrics') ??
    findArtifactByKind(detail.artifacts, 'metric');
  const needsFallback = tableGrouped.length === 0 && metricsArtifactId != null;
  const { data: rawMetricsJson, isLoading: artifactLoading, isError: artifactError, error: artifactErrObj } = useRunArtifactJson<unknown>(
    detail.run.id,
    needsFallback ? metricsArtifactId : null,
  );
  const parsedArtifact = useMemo(
    () => (needsFallback ? parseMetricsArtifact(rawMetricsJson) : null),
    [rawMetricsJson, needsFallback],
  );

  const fallbackGrouped = useMemo(
    () => needsFallback ? groupMetricsByPurpose(purpose, metricsFromArtifact(parsedArtifact)) : [],
    [parsedArtifact, purpose, needsFallback],
  );

  const grouped = tableGrouped.length > 0 ? tableGrouped : fallbackGrouped;

  if (grouped.length === 0) {
    return (
      <div style={styleCard}>
        <div style={styleCardHeader}>Metrics</div>
        <div style={{ ...styleCardBody, color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
          No metrics persisted yet.
        </div>
      </div>
    );
  }

  const gridStyle: React.CSSProperties = layout === 'wide'
    ? { display: 'flex', flexDirection: 'column', gap: 16 }
    : styleMetricGrid;

  return (
    <div style={gridStyle}>
      {grouped.map((g) => (
        <MetricCard key={g.spec.key} spec={g.spec} val={g.val} test={g.test} />
      ))}
    </div>
  );
}

// Compute a "nice" upper bound + tick set that brackets the value
// without ever clipping the bar. Mirrors what plotly's auto-scaler does
// for a single-value axis. Returns (max, ticks-from-top-to-bottom).
function niceScale(value: number): { max: number; ticks: number[] } {
  const abs = Math.abs(value);
  if (abs === 0) return { max: 1, ticks: [1, 0.8, 0.6, 0.4, 0.2, 0] };
  // Pick a step that gives ~5 segments above value.
  const magnitude = Math.pow(10, Math.floor(Math.log10(abs)));
  const normalized = abs / magnitude; // 1..10
  let step: number;
  if (normalized <= 2) step = 0.4 * magnitude;
  else if (normalized <= 5) step = magnitude;
  else step = 2 * magnitude;
  const max = Math.ceil(abs / step) * step;
  const ticks: number[] = [];
  for (let t = max; t >= -0.0001; t -= step / 5 || max / 5) {
    ticks.push(Number(t.toFixed(6)));
  }
  // Fallback: 6 evenly-spaced ticks 0..max.
  if (ticks.length < 4) {
    ticks.length = 0;
    for (let i = 5; i >= 0; i -= 1) ticks.push((max * i) / 5);
  }
  return { max, ticks };
}

function MetricBarChart({
  value, format,
}: { value: number; format: (v: number) => string }) {
  const { max, ticks } = niceScale(value);
  // Pick 5-tick visualisation (top to bottom). Use the coarser of the
  // two — niceScale gives us 5-step OR 25-step depending on path.
  const visibleTicks = ticks.length > 6
    ? [ticks[0], ticks[Math.floor(ticks.length * 0.2)], ticks[Math.floor(ticks.length * 0.4)],
       ticks[Math.floor(ticks.length * 0.6)], ticks[Math.floor(ticks.length * 0.8)], ticks[ticks.length - 1]]
    : ticks;
  const heightPct = max === 0 ? 0 : (value / max) * 100;

  return (
    <div style={{ display: 'flex', gap: 8, height: 200 }}>
      {/* Y-axis tick labels */}
      <div style={{
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        fontSize: 11, color: 'var(--ws-text-tertiary)', textAlign: 'right', width: 40,
        fontVariantNumeric: 'tabular-nums',
      }}>
        {visibleTicks.map((t, i) => (
          <span key={i}>{t.toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
        ))}
      </div>
      {/* Chart area with gridlines and the bar */}
      <div style={{
        flex: 1, position: 'relative',
        borderLeft: '1px solid var(--ws-border-light)',
        borderBottom: '1px solid var(--ws-border-light)',
      }}>
        {/* Horizontal gridlines aligned to each tick */}
        {visibleTicks.map((_, i) => (
          <div
            key={i}
            style={{
              position: 'absolute', left: 0, right: 0,
              top: `${(i / (visibleTicks.length - 1)) * 100}%`,
              borderTop: '1px solid var(--ws-bg-subtle)',
            }}
          />
        ))}
        {/* Single bar — centered horizontally, height proportional to value */}
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: '15%',
            right: '15%',
            height: `${heightPct}%`,
            background: 'var(--ws-accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--ws-text-on-accent)',
            fontSize: 13,
            fontWeight: 500,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {format(value)}
        </div>
      </div>
    </div>
  );
}

function ExpandIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9v4h4" />
      <path d="M13 7V3H9" />
      <path d="M13 3L8 8M3 13l5-5" />
    </svg>
  );
}

function MetricCard({
  spec, val, test,
}: { spec: MetricSpec; val: number | null; test: number | null }) {
  // Highlight test if present, otherwise val. The Foundry capture
  // shows test/* prefixes prominently — we mirror that scope cue.
  const display = test != null
    ? { scope: 'test' as const, value: test }
    : { scope: 'val' as const, value: val };
  const formatted = (v: number) => formatMetric(spec, v);
  return (
    <div style={styleMetricCard}>
      <div style={styleMetricCardHeader}>
        <span style={styleMetricCardTitle}>{display.scope}/{spec.key}</span>
        <button type="button" style={styleExpandBtn} title="Expand">
          <ExpandIcon />
        </button>
      </div>
      {display.value == null ? (
        <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ws-text-tertiary)', fontSize: 12 }}>
          No value
        </div>
      ) : (
        <MetricBarChart value={display.value} format={formatted} />
      )}
    </div>
  );
}

function LeaderboardCard({ detail }: { detail: RunDetailResponse }) {
  const artifactId = findArtifactByKind(detail.artifacts, 'leaderboard');
  const { data: raw, isLoading, isError } = useRunArtifactJson<unknown>(
    detail.run.id, artifactId,
  );
  const rows: LeaderboardRow[] = useMemo(() => parseLeaderboardArtifact(raw), [raw]);

  if (artifactId == null) return null;
  return (
    <div style={styleCard}>
      <div style={styleCardHeader}>Leaderboard</div>
      <div style={{ ...styleCardBody, overflowX: 'auto' }}>
        {isLoading && <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Loading leaderboard…</div>}
        {isError && <div style={{ fontSize: 13, color: 'var(--ws-accent-error)' }}>Failed to fetch leaderboard.</div>}
        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Empty leaderboard.</div>
        )}
        {rows.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--ws-text-tertiary)', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
                <th style={tableTh}>MODEL</th>
                <th style={tableTh}>SCORE_VAL</th>
                <th style={tableTh}>SCORE_TEST</th>
                <th style={tableTh}>FIT_TIME</th>
                <th style={tableTh}>PRED_TIME</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.model} style={{ borderTop: '1px solid var(--ws-bg-subtle)' }}>
                  <td style={tableTd}><span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{r.model}</span></td>
                  <td style={tableTd}>{r.score_val != null ? r.score_val.toFixed(4) : '—'}</td>
                  <td style={tableTd}>{r.score_test != null ? r.score_test.toFixed(4) : '—'}</td>
                  <td style={tableTd}>{r.fit_time != null ? `${r.fit_time.toFixed(2)} s` : '—'}</td>
                  <td style={tableTd}>{r.pred_time_test != null ? `${(r.pred_time_test * 1000).toFixed(1)} ms` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Plots subtab
// ─────────────────────────────────────────────────────────────────

function PlotsSubtab({ detail, purpose }: { detail: RunDetailResponse; purpose: Purpose | null }) {
  if (!purpose) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
        Plots are available for v2 runs only (purpose-aware).
      </div>
    );
  }
  const plots = getPlotsForPurpose(purpose);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {plots.map((p) => (
        <PlotCard key={p.kind} plot={p} detail={detail} />
      ))}
    </div>
  );
}

function PlotCard({ plot, detail }: { plot: PlotSpec; detail: RunDetailResponse }) {
  // Same chrome as MetricCard: header row with title (left) + expand
  // icon (right), chart fills the rest. The plot.description (catalog
  // copy) used to render between title and chart — Foundry doesn't, so
  // we drop it for the canonical layout and surface it as the icon's
  // hover tooltip instead.
  return (
    <div style={styleCard}>
      <div style={styleMetricCardHeader}>
        <span style={styleMetricCardTitle}>{plot.label}</span>
        <button type="button" style={styleExpandBtn} title={plot.description}>
          <ExpandIcon />
        </button>
      </div>
      <PlotBody plot={plot} detail={detail} />
    </div>
  );
}

function PlotBody({ plot, detail }: { plot: PlotSpec; detail: RunDetailResponse }) {
  // Phase 4.4 — feature_importance (real, all purposes).
  // Phase 7.5 — purpose-specific plots driven by predictions.json
  //              (residuals + predicted_vs_actual for regression,
  //               confusion_matrix + roc_curve for classification).
  // Phase 8 — model_ensemble (donut from leaderboard.ensemble_weight) +
  //              forecast_vs_actual + quantile_bands (predictions.json
  //              forecast variant).
  switch (plot.kind) {
    case 'feature_importance':       return <FeatureImportanceBars detail={detail} />;
    case 'residuals_diagnostics':    return <ResidualsDiagnosticsChart detail={detail} />;
    case 'predicted_vs_actual':      return <PredictedVsActualChart detail={detail} />;
    case 'confusion_matrix':         return <ConfusionMatrixChart detail={detail} />;
    case 'roc_curve':                return <ROCCurveChart detail={detail} />;
    case 'score_vs_fit_time':        return <ScoreVsFitTimeChart detail={detail} />;
    case 'score_vs_latency':         return <ScoreVsLatencyChart detail={detail} />;
    case 'model_type_distribution':  return <ModelTypeDistributionChart detail={detail} />;
    case 'overfitting_diagnostic':   return <OverfittingDiagnosticChart detail={detail} />;
    case 'model_ensemble':           return <ModelEnsembleChart detail={detail} />;
    case 'forecast_vs_actual':       return <ForecastVsActualChart detail={detail} />;
    case 'quantile_bands':           return <QuantileBandsChart detail={detail} />;
    default:                         return <PlotPlaceholder kind={plot.kind} />;
  }
}

function FeatureImportanceBars({ detail }: { detail: RunDetailResponse }) {
  const artifactId = findArtifactByKind(detail.artifacts, 'feature_importance');
  const { data: raw, isLoading, isError } = useRunArtifactJson<unknown>(
    detail.run.id, artifactId,
  );
  const entries: FeatureImportanceEntry[] = useMemo(
    () => parseFeatureImportanceArtifact(raw),
    [raw],
  );

  if (artifactId == null) {
    return <PlotEmpty>Feature importance not emitted by this run — re-run training to populate.</PlotEmpty>;
  }
  if (isLoading) return <PlotEmpty>Loading feature importance…</PlotEmpty>;
  if (isError) return <PlotEmpty error>Failed to fetch feature importance.</PlotEmpty>;
  if (entries.length === 0) return <PlotEmpty>No features in the artifact.</PlotEmpty>;

  // Plotly horizontal bar — Foundry-parity look. We sort ascending so
  // the highest |importance| sits at the top (plotly draws from the
  // bottom up on a categorical y-axis).
  const sorted = [...entries].sort((a, b) => Math.abs(a.importance) - Math.abs(b.importance));
  const data = [
    {
      type: 'bar',
      orientation: 'h',
      x: sorted.map((s) => s.importance),
      y: sorted.map((s) => s.feature),
      marker: {
        color: sorted.map((s) => (s.importance >= 0 ? '#2d72d2' : '#d33')),
      },
      hovertemplate: '<b>%{y}</b><br>importance: %{x:.4f}<extra></extra>',
    },
  ];
  // Sizing — keep the chart compact for small feature counts, grow
  // ~20 px per row beyond 10 features so labels stay readable.
  const height = Math.max(220, 64 + sorted.length * 22);
  const layout = {
    xaxis: { title: { text: 'Importance' }, zeroline: true },
    yaxis: { automargin: true },
    margin: { l: 16, r: 24, t: 8, b: 40 },
  };

  return (
    <PlotShell
      ariaLabel="Feature importance"
      data={data}
      layout={layout}
      style={{ width: '100%', height }}
    />
  );
}

function PlotPlaceholder({ kind }: { kind: string }) {
  return (
    <div style={{
      height: 200,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'repeating-linear-gradient(45deg, var(--ws-bg-subtle), var(--ws-bg-subtle) 6px, var(--ws-bg-hover) 6px, var(--ws-bg-hover) 12px)',
      borderRadius: 4,
      textAlign: 'center',
      fontSize: 12.5,
      color: 'var(--ws-text-secondary)',
      lineHeight: 1.5,
    }}>
      <span>
        <code style={{ background: 'var(--ws-bg-elevated)', padding: '2px 6px', borderRadius: 3, marginRight: 6 }}>{kind}</code>
        plot pending — trainer-side data is captured but the visualisation isn't wired yet.
      </span>
    </div>
  );
}

function PlotEmpty({ children, error }: { children: React.ReactNode; error?: boolean }) {
  return (
    <div style={{
      height: 200,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: error ? 'var(--ws-accent-error-soft)' : 'var(--ws-bg-subtle)',
      borderRadius: 4,
      fontSize: 13,
      color: error ? 'var(--ws-accent-error)' : 'var(--ws-text-secondary)',
      textAlign: 'center',
      padding: 16,
    }}>
      {children}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Tables subtab
// ─────────────────────────────────────────────────────────────────

function TablesSubtab({ detail }: { detail: RunDetailResponse }) {
  return (
    <>
      <LeaderboardCard detail={detail} />
      {detail.artifacts.length === 0 ? (
        <div style={{ ...styleCard, ...styleCardBody, color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
          No artifacts uploaded for this run yet.
        </div>
      ) : (
    <div style={styleCard}>
      <div style={styleCardHeader}>Artifacts</div>
      <div style={{ ...styleCardBody, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--ws-text-tertiary)', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
              <th style={tableTh}>NAME</th>
              <th style={tableTh}>KIND</th>
              <th style={tableTh}>CONTENT-TYPE</th>
              <th style={tableTh}>SIZE</th>
              <th style={tableTh}>DOWNLOAD</th>
            </tr>
          </thead>
          <tbody>
            {detail.artifacts.map((a) => (
              <tr key={a.id} style={{ borderTop: '1px solid var(--ws-bg-subtle)' }}>
                <td style={tableTd}>
                  <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{a.name}</span>
                </td>
                <td style={tableTd}>{a.artifact_kind}</td>
                <td style={tableTd}>{a.content_type ?? '—'}</td>
                <td style={tableTd}>{formatFileSize(a.size_bytes)}</td>
                <td style={tableTd}>
                  <DownloadButton runId={detail.run.id} artifactId={a.id} fileName={a.name} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
      )}
    </>
  );
}

function DownloadButton({
  runId, artifactId, fileName,
}: { runId: string; artifactId: string; fileName: string }) {
  const [loading, setLoading] = useState(false);
  const handle = async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/ml/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}/download-url`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (typeof body?.url === 'string') {
        // Open in new tab — browser handles the bucket download.
        window.open(body.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      // Toast is not imported here to keep this component lean;
      // a future polish PR can surface the error to the user.
      console.error(`[ExperimentsTab] download ${fileName} failed:`, err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <button
      type="button"
      onClick={handle}
      disabled={loading}
      style={{
        fontSize: 12,
        padding: '4px 10px',
        border: '1px solid var(--ws-accent-primary)',
        background: 'transparent',
        color: 'var(--ws-accent-primary)',
        borderRadius: 4,
        cursor: loading ? 'wait' : 'pointer',
      }}
    >
      {loading ? '…' : 'Download'}
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────

function BranchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4" cy="3" r="1.5" />
      <circle cx="4" cy="13" r="1.5" />
      <circle cx="12" cy="6" r="1.5" />
      <path d="M4 5v6M4 11c0-3 8-3 8-5" />
    </svg>
  );
}
