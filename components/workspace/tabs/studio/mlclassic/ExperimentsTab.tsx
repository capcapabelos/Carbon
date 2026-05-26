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
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────
// Layout primitives — minimal inline styles (Phase 4.5 polish moves
// to the CSS module if the patterns stabilise).
// ─────────────────────────────────────────────────────────────────

const stylePage: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '240px 1fr',
  gap: 16,
  alignItems: 'flex-start',
};

const styleSidebar: React.CSSProperties = {
  background: '#fff',
  border: '1px solid #dce0e5',
  borderRadius: 6,
  padding: 12,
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
  background: '#fff',
  border: '1px solid #dce0e5',
  borderRadius: 6,
  overflow: 'hidden',
};

const styleCardHeader: React.CSSProperties = {
  padding: '12px 16px',
  borderBottom: '1px solid #eff1f3',
  fontWeight: 600,
  fontSize: 13,
  color: '#1c2127',
};

const styleCardBody: React.CSSProperties = {
  padding: 16,
};

const styleSubtabs: React.CSSProperties = {
  display: 'flex',
  gap: 4,
  borderBottom: '1px solid #dce0e5',
};

const styleSubtab = (active: boolean): React.CSSProperties => ({
  padding: '8px 16px',
  fontSize: 13,
  fontWeight: active ? 600 : 500,
  color: active ? '#2d72d2' : '#5c7080',
  background: 'transparent',
  border: 'none',
  borderBottom: active ? '2px solid #2d72d2' : '2px solid transparent',
  marginBottom: -1,
  cursor: 'pointer',
});

const styleMetricGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: 12,
};

const styleMetricCard: React.CSSProperties = {
  background: '#fff',
  border: '1px solid #dce0e5',
  borderRadius: 6,
  padding: '12px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

type Subtab = 'metrics' | 'plots' | 'tables';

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
  const { runs, isLoading: runsLoading, isError: runsError } = useWorkspaceRuns({
    limit: 50,
    modelId: modelNameOrId,
  });
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [subtab, setSubtab] = useState<Subtab>('metrics');

  // Default-select the most recent run once the list loads.
  const effectiveSelectedId = selectedRunId ?? runs[0]?.id ?? null;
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
        <div style={{ fontSize: 12, fontWeight: 600, color: '#1c2127' }}>
          Comparing experiments
        </div>
        <div style={{ fontSize: 12, color: '#8a9ba8' }}>
          Click a run to inspect its metrics, plots, and artifacts.
        </div>
      </div>

      <div style={{ height: 1, background: '#eff1f3', margin: '4px 0' }} />

      <div style={{ fontSize: 11, fontWeight: 600, color: '#5c7080', letterSpacing: 0.4 }}>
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

      <div style={{ height: 1, background: '#eff1f3', margin: '4px 0' }} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 480, overflowY: 'auto' }}>
        {loading && (
          <div style={{ fontSize: 12, color: '#8a9ba8', padding: '8px 4px' }}>Loading runs…</div>
        )}
        {error && (
          <div style={{ fontSize: 12, color: '#d33', padding: '8px 4px' }}>Failed to load runs.</div>
        )}
        {!loading && !error && runs.length === 0 && (
          <div style={{ fontSize: 12, color: '#8a9ba8', padding: '8px 4px', fontStyle: 'italic' }}>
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
        borderColor: active ? '#2d72d2' : 'transparent',
        borderRadius: 4,
        background: active ? 'rgba(45, 114, 210, 0.06)' : 'transparent',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      <span style={{ fontSize: 12.5, color: '#1c2127', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {run.name}
      </span>
      <span style={{ fontSize: 11, color: '#8a9ba8', display: 'flex', alignItems: 'center', gap: 6 }}>
        <StatusDot status={run.status} />
        <span>{run.purpose ?? 'v1'}</span>
        <span>·</span>
        <span>{relativeTime(run.created_at)}</span>
      </span>
    </button>
  );
}

function StatusDot({ status }: { status: RunSummaryWire['status'] }) {
  const color = {
    pending: '#8a9ba8',
    running: '#f59e0b',
    succeeded: '#15b371',
    failed: '#d33',
    cancelled: '#5c7080',
  }[status] ?? '#8a9ba8';
  return (
    <span style={{
      width: 8, height: 8, borderRadius: '50%',
      background: color, display: 'inline-block', flexShrink: 0,
    }} />
  );
}

function relativeTime(iso: string): string {
  try {
    const then = new Date(iso).getTime();
    const diff = Date.now() - then;
    if (diff < 60_000) return 'just now';
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h ago`;
    return `${Math.floor(diff / 86_400_000)}d ago`;
  } catch { return iso; }
}

// ─────────────────────────────────────────────────────────────────
// Main panel — selected run
// ─────────────────────────────────────────────────────────────────

function EmptyMainState() {
  return (
    <div style={{ ...styleCard, padding: 48, textAlign: 'center' }}>
      <div style={{ fontSize: 14, color: '#1c2127', fontWeight: 600, marginBottom: 8 }}>
        No run selected
      </div>
      <div style={{ fontSize: 13, color: '#8a9ba8' }}>
        Pick a run from the sidebar to compare metrics, plots, and artifacts.
      </div>
    </div>
  );
}

function SelectedRunPanel({
  runId, summary, subtab, onSubtab,
}: {
  runId: string;
  summary: RunSummaryWire | null;
  subtab: Subtab;
  onSubtab: (s: Subtab) => void;
}) {
  const { data: detail, isLoading, isError, error } = useRunDetail(runId);
  const purpose: Purpose | null = detail?.run.purpose ?? null;

  if (isLoading && !detail) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: '#8a9ba8', fontSize: 13 }}>
        Loading run details…
      </div>
    );
  }
  if (isError) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: '#d33', fontSize: 13 }}>
        {error?.message ?? 'Failed to load run.'}
      </div>
    );
  }
  if (!detail) return null;

  return (
    <>
      <div style={styleSubtabs}>
        <button type="button" style={styleSubtab(subtab === 'metrics')} onClick={() => onSubtab('metrics')}>Metrics</button>
        <button type="button" style={styleSubtab(subtab === 'plots')}   onClick={() => onSubtab('plots')}>Plots</button>
        <button type="button" style={styleSubtab(subtab === 'tables')}  onClick={() => onSubtab('tables')}>Tables</button>
      </div>

      {subtab === 'metrics' && <MetricsSubtab detail={detail} purpose={purpose} summary={summary} />}
      {subtab === 'plots'   && <PlotsSubtab   detail={detail} purpose={purpose} />}
      {subtab === 'tables'  && <TablesSubtab  detail={detail} />}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────
// Metrics subtab
// ─────────────────────────────────────────────────────────────────

function MetricsSubtab({
  detail, purpose, summary,
}: {
  detail: RunDetailResponse;
  purpose: Purpose | null;
  summary: RunSummaryWire | null;
}) {
  return (
    <>
      <ParametersCard detail={detail} purpose={purpose} summary={summary} />
      {purpose && <MetricCardsGrid detail={detail} purpose={purpose} />}
      <LeaderboardCard detail={detail} />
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
            <tr style={{ textAlign: 'left', color: '#8a9ba8', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
              <th style={tableTh}>EXPERIMENT NAME</th>
              <th style={tableTh}>PRESETS</th>
              <th style={tableTh}>EVAL_METRIC</th>
              <th style={tableTh}>TIME_LIMIT</th>
              <th style={tableTh}>BEST_MODEL</th>
              <th style={tableTh}>PROBLEM_TYPE</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={tableTd}><span style={{ color: '#2d72d2', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{summary?.name ?? detail.run.name}</span></td>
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

const tableTh: React.CSSProperties = { padding: '0 12px 8px 0', borderBottom: '1px solid #eff1f3' };
const tableTd: React.CSSProperties = { padding: '10px 12px 10px 0', color: '#1c2127' };

function MetricCardsGrid({ detail, purpose }: { detail: RunDetailResponse; purpose: Purpose }) {
  const grouped = useMemo(
    () => groupMetricsByPurpose(purpose, detail.metrics),
    [detail.metrics, purpose],
  );

  if (grouped.length === 0) {
    return (
      <div style={styleCard}>
        <div style={styleCardHeader}>Metrics</div>
        <div style={{ ...styleCardBody, color: '#8a9ba8', fontSize: 13 }}>
          No metrics persisted yet. They'll appear here when the training run finishes.
        </div>
      </div>
    );
  }

  return (
    <div style={styleMetricGrid}>
      {grouped.map((g) => (
        <MetricCard key={g.spec.key} spec={g.spec} val={g.val} test={g.test} />
      ))}
    </div>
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
  return (
    <div style={styleMetricCard}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#5c7080', letterSpacing: 0.3 }}>
        {display.scope}/{spec.key}
      </div>
      <div style={{ fontSize: 22, fontWeight: 600, color: '#1c2127', fontVariantNumeric: 'tabular-nums' }}>
        {formatMetric(spec, display.value)}
      </div>
      <div style={{ fontSize: 11, color: '#8a9ba8' }}>
        {spec.label} · {spec.direction === 'higher_is_better' ? '↑ higher better' : '↓ lower better'}
      </div>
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
        {isLoading && <div style={{ fontSize: 13, color: '#8a9ba8' }}>Loading leaderboard…</div>}
        {isError && <div style={{ fontSize: 13, color: '#d33' }}>Failed to fetch leaderboard.</div>}
        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ fontSize: 13, color: '#8a9ba8' }}>Empty leaderboard.</div>
        )}
        {rows.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#8a9ba8', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
                <th style={tableTh}>MODEL</th>
                <th style={tableTh}>SCORE_VAL</th>
                <th style={tableTh}>SCORE_TEST</th>
                <th style={tableTh}>FIT_TIME</th>
                <th style={tableTh}>PRED_TIME</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.model} style={{ borderTop: '1px solid #eff1f3' }}>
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
      <div style={{ ...styleCard, ...styleCardBody, color: '#8a9ba8', fontSize: 13 }}>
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
  return (
    <div style={styleCard}>
      <div style={styleCardHeader}>{plot.label}</div>
      <div style={styleCardBody}>
        <div style={{ fontSize: 12, color: '#8a9ba8', marginBottom: 12 }}>
          {plot.description}
        </div>
        <PlotBody plot={plot} detail={detail} />
      </div>
    </div>
  );
}

function PlotBody({ plot, detail }: { plot: PlotSpec; detail: RunDetailResponse }) {
  // Phase 4.4 — feature_importance (real, all purposes).
  // Phase 7.5 — purpose-specific plots driven by predictions.json
  //              (residuals + predicted_vs_actual for regression,
  //               confusion_matrix + roc_curve for classification).
  // The remaining catalog entries (model_ensemble, forecast_vs_actual,
  // quantile_bands) still placeholder until their data is persisted.
  switch (plot.kind) {
    case 'feature_importance':    return <FeatureImportanceBars detail={detail} />;
    case 'residuals_diagnostics': return <ResidualsDiagnosticsChart detail={detail} />;
    case 'predicted_vs_actual':   return <PredictedVsActualChart detail={detail} />;
    case 'confusion_matrix':      return <ConfusionMatrixChart detail={detail} />;
    case 'roc_curve':             return <ROCCurveChart detail={detail} />;
    default:                       return <PlotPlaceholder kind={plot.kind} />;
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
    return <div style={{ fontSize: 13, color: '#8a9ba8' }}>Feature importance not emitted by this run.</div>;
  }
  if (isLoading) return <div style={{ fontSize: 13, color: '#8a9ba8' }}>Loading feature importance…</div>;
  if (isError) return <div style={{ fontSize: 13, color: '#d33' }}>Failed to fetch feature importance.</div>;
  if (entries.length === 0) return <div style={{ fontSize: 13, color: '#8a9ba8' }}>No features in the artifact.</div>;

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
      padding: 32,
      background: 'repeating-linear-gradient(45deg, #f6f7f9, #f6f7f9 6px, #eff1f3 6px, #eff1f3 12px)',
      borderRadius: 4,
      textAlign: 'center',
      fontSize: 12,
      color: '#5c7080',
    }}>
      <code style={{ background: '#fff', padding: '2px 6px', borderRadius: 3 }}>{kind}</code>
      {' '}plot lands in Phase 4.5 (plotly integration). The trainer-side data is already persisted.
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Tables subtab
// ─────────────────────────────────────────────────────────────────

function TablesSubtab({ detail }: { detail: RunDetailResponse }) {
  if (detail.artifacts.length === 0) {
    return (
      <div style={{ ...styleCard, ...styleCardBody, color: '#8a9ba8', fontSize: 13 }}>
        No artifacts uploaded for this run yet.
      </div>
    );
  }
  return (
    <div style={styleCard}>
      <div style={styleCardHeader}>Artifacts</div>
      <div style={{ ...styleCardBody, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#8a9ba8', fontWeight: 600, fontSize: 11, letterSpacing: 0.4 }}>
              <th style={tableTh}>NAME</th>
              <th style={tableTh}>KIND</th>
              <th style={tableTh}>CONTENT-TYPE</th>
              <th style={tableTh}>SIZE</th>
              <th style={tableTh}>DOWNLOAD</th>
            </tr>
          </thead>
          <tbody>
            {detail.artifacts.map((a) => (
              <tr key={a.id} style={{ borderTop: '1px solid #eff1f3' }}>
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
        border: '1px solid #2d72d2',
        background: 'transparent',
        color: '#2d72d2',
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
