'use client';

import React, { useMemo } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useRunArtifactJson } from '@/lib/ml/runs/use-run-artifact';
import {
  findArtifactByKind,
  parseForecastPredictionsArtifact,
  parseLeaderboardArtifact,
  type ForecastPredictionsArtifact,
  type LeaderboardRow,
} from '@/lib/ml/ui/artifact-parsers';
import type { RunDetailResponse } from '@/lib/ml/runs/types-detail';
import PlotShell from './PlotShell';

function useLeaderboard(detail: RunDetailResponse): {
  rows: LeaderboardRow[];
  isLoading: boolean;
  hasArtifact: boolean;
} {
  const artifactId = findArtifactByKind(detail.artifacts, 'leaderboard');
  const { data: raw, isLoading } = useRunArtifactJson<unknown>(
    detail.run.id, artifactId,
  );
  const rows = useMemo(() => parseLeaderboardArtifact(raw), [raw]);
  return { rows, isLoading, hasArtifact: artifactId != null };
}

const EMPTY = { height: 200, display: 'flex' as const, alignItems: 'center' as const, justifyContent: 'center' as const, color: 'var(--ws-text-tertiary)', fontSize: 13 };
const BLUE = '#2d72d2';
const COLORS = ['#2d72d2', '#15b371', '#f59e0b', '#d33', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];

function modelColor(idx: number): string {
  return COLORS[idx % COLORS.length];
}

function plotInk(darkMode: boolean): string {
  return darkMode ? '#f5f5f7' : '#1c2127';
}
function plotRefLine(darkMode: boolean): string {
  return darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';
}

function shortModelName(name: string): string {
  return name.replace(/(_BAG)?(_L\d+)$/i, '');
}

// ─────────────────────────────────────────────────────────────────
// 1. Score vs Fit Time — Pareto frontier scatter
// ─────────────────────────────────────────────────────────────────

export function ScoreVsFitTimeChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Leaderboard not available.</div>;
  if (isLoading) return <div style={EMPTY}>Loading leaderboard…</div>;
  if (rows.length === 0) return <div style={EMPTY}>No models in leaderboard.</div>;

  const valid = rows.filter(r => r.fit_time != null && r.score_test != null);
  if (valid.length === 0) return <div style={EMPTY}>No fit_time / score_test data available.</div>;

  const data = [{
    type: 'scatter' as const,
    mode: 'markers+text' as const,
    x: valid.map(r => r.fit_time),
    y: valid.map(r => r.score_test),
    text: valid.map(r => shortModelName(r.model)),
    textposition: 'top center' as const,
    textfont: { size: 10, color: plotInk(darkMode) },
    marker: {
      size: 10,
      color: valid.map((_, i) => modelColor(i)),
    },
    hovertemplate: '<b>%{text}</b><br>fit_time: %{x:.1f}s<br>score: %{y:.4f}<extra></extra>',
  }];

  return (
    <PlotShell
      ariaLabel="Score vs Fit Time"
      data={data}
      layout={{
        xaxis: { title: { text: 'Fit time (seconds)' }, zeroline: false },
        yaxis: { title: { text: 'Test score' }, zeroline: false },
        margin: { l: 60, r: 24, t: 8, b: 48 },
      }}
      style={{ width: '100%', height: 360 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// 2. Score vs Latency — speed/accuracy tradeoff
// ─────────────────────────────────────────────────────────────────

export function ScoreVsLatencyChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Leaderboard not available.</div>;
  if (isLoading) return <div style={EMPTY}>Loading leaderboard…</div>;
  if (rows.length === 0) return <div style={EMPTY}>No models in leaderboard.</div>;

  const valid = rows.filter(r => r.pred_time_test != null && r.score_test != null);
  if (valid.length === 0) return <div style={EMPTY}>No pred_time / score_test data available.</div>;

  const data = [{
    type: 'scatter' as const,
    mode: 'markers+text' as const,
    x: valid.map(r => (r.pred_time_test! * 1000)),
    y: valid.map(r => r.score_test),
    text: valid.map(r => shortModelName(r.model)),
    textposition: 'top center' as const,
    textfont: { size: 10, color: plotInk(darkMode) },
    marker: {
      size: 10,
      color: valid.map((_, i) => modelColor(i)),
    },
    hovertemplate: '<b>%{text}</b><br>latency: %{x:.1f}ms<br>score: %{y:.4f}<extra></extra>',
  }];

  return (
    <PlotShell
      ariaLabel="Score vs Prediction Latency"
      data={data}
      layout={{
        xaxis: { title: { text: 'Prediction latency (ms per 1k samples)' }, zeroline: false },
        yaxis: { title: { text: 'Test score' }, zeroline: false },
        margin: { l: 60, r: 24, t: 8, b: 48 },
      }}
      style={{ width: '100%', height: 360 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// 3. Model Type Distribution — bar chart
// ─────────────────────────────────────────────────────────────────

function extractModelType(name: string): string {
  const clean = name.replace(/(_BAG)?(_L\d+)$/i, '');
  if (clean.startsWith('WeightedEnsemble')) return 'Ensemble';
  if (clean.startsWith('LightGBM')) return 'LightGBM';
  if (clean.startsWith('CatBoost')) return 'CatBoost';
  if (clean.startsWith('XGBoost')) return 'XGBoost';
  if (clean.startsWith('RandomForest')) return 'Random Forest';
  if (clean.startsWith('ExtraTrees')) return 'Extra Trees';
  if (clean.startsWith('KNeighbors')) return 'KNN';
  if (clean.startsWith('NeuralNetFastAI')) return 'FastAI NN';
  if (clean.startsWith('NeuralNetTorch')) return 'Torch NN';
  if (clean.startsWith('LinearModel')) return 'Linear';
  if (clean.startsWith('FT_Transformer')) return 'FT Transformer';
  return clean;
}

export function ModelTypeDistributionChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);

  if (!hasArtifact) return <div style={EMPTY}>Leaderboard not available.</div>;
  if (isLoading) return <div style={EMPTY}>Loading leaderboard…</div>;
  if (rows.length === 0) return <div style={EMPTY}>No models in leaderboard.</div>;

  const freq = new Map<string, number>();
  for (const r of rows) {
    const t = extractModelType(r.model);
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }
  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1]);

  const data = [{
    type: 'bar' as const,
    x: sorted.map(([t]) => t),
    y: sorted.map(([, c]) => c),
    marker: { color: sorted.map((_, i) => modelColor(i)) },
    hovertemplate: '<b>%{x}</b><br>models: %{y}<extra></extra>',
  }];

  return (
    <PlotShell
      ariaLabel="Model Type Distribution"
      data={data}
      layout={{
        xaxis: { title: { text: 'Model type' } },
        yaxis: { title: { text: 'Count' }, dtick: 1 },
        margin: { l: 48, r: 24, t: 8, b: 80 },
      }}
      style={{ width: '100%', height: 320 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// 4. Overfitting Diagnostic — val vs test scatter
// ─────────────────────────────────────────────────────────────────

export function OverfittingDiagnosticChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Leaderboard not available.</div>;
  if (isLoading) return <div style={EMPTY}>Loading leaderboard…</div>;
  if (rows.length === 0) return <div style={EMPTY}>No models in leaderboard.</div>;

  const valid = rows.filter(r => r.score_val != null && r.score_test != null);
  if (valid.length === 0) return <div style={EMPTY}>No val/test scores available.</div>;

  const allScores = valid.flatMap(r => [r.score_val!, r.score_test!]);
  const minS = Math.min(...allScores);
  const maxS = Math.max(...allScores);
  const pad = (maxS - minS) * 0.05 || 0.1;

  const data = [
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: [minS - pad, maxS + pad],
      y: [minS - pad, maxS + pad],
      line: { color: plotRefLine(darkMode), width: 1, dash: 'dash' as const },
      showlegend: false,
      hoverinfo: 'skip' as const,
    },
    {
      type: 'scatter' as const,
      mode: 'markers+text' as const,
      x: valid.map(r => r.score_val),
      y: valid.map(r => r.score_test),
      text: valid.map(r => shortModelName(r.model)),
      textposition: 'top center' as const,
      textfont: { size: 10, color: plotInk(darkMode) },
      marker: {
        size: 10,
        color: valid.map((_, i) => modelColor(i)),
      },
      hovertemplate: '<b>%{text}</b><br>val: %{x:.4f}<br>test: %{y:.4f}<extra></extra>',
      showlegend: false,
    },
  ];

  return (
    <PlotShell
      ariaLabel="Overfitting Diagnostic"
      data={data}
      layout={{
        xaxis: { title: { text: 'Validation score' }, zeroline: false },
        yaxis: { title: { text: 'Test score' }, zeroline: false },
        margin: { l: 60, r: 24, t: 8, b: 48 },
        annotations: [{
          x: maxS, y: minS,
          text: 'overfit zone',
          showarrow: false,
          font: { size: 10, color: '#d33' },
          opacity: 0.5,
        }],
      }}
      style={{ width: '100%', height: 360 }}
    />
  );
}


// ─────────────────────────────────────────────────────────────────
// 5. Model Ensemble — donut of weights inside the best WeightedEnsemble
//
// Reads the same leaderboard.json artifact but filters to rows with a
// non-null ``ensemble_weight``. Each contributing model gets a slice
// proportional to its weight share. Empty state when no model declared
// a weight (legacy artifacts, standalone models, or engines that don't
// expose ensemble composition).
// ─────────────────────────────────────────────────────────────────

export function ModelEnsembleChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Leaderboard not available.</div>;
  if (isLoading) return <div style={EMPTY}>Loading leaderboard…</div>;
  if (rows.length === 0) return <div style={EMPTY}>No models in leaderboard.</div>;

  const contributing = rows.filter(
    (r) => r.ensemble_weight != null && r.ensemble_weight > 0,
  );
  if (contributing.length === 0) {
    return (
      <div style={EMPTY}>
        No ensemble weights persisted — run uses a standalone model or the
        engine did not expose ensemble composition.
      </div>
    );
  }

  // Sort largest weight on top so the donut reads visually anchored.
  const sorted = [...contributing].sort(
    (a, b) => (b.ensemble_weight ?? 0) - (a.ensemble_weight ?? 0),
  );
  const totalWeight = sorted.reduce((acc, r) => acc + (r.ensemble_weight ?? 0), 0);

  const data = [{
    type: 'pie' as const,
    hole: 0.55, // donut
    labels: sorted.map((r) => shortModelName(r.model)),
    values: sorted.map((r) => (r.ensemble_weight ?? 0) / totalWeight),
    marker: { colors: sorted.map((_, i) => modelColor(i)) },
    textinfo: 'label+percent' as const,
    textposition: 'outside' as const,
    textfont: { size: 11, color: plotInk(darkMode) },
    hovertemplate: '<b>%{label}</b><br>weight: %{percent}<extra></extra>',
    sort: false,
  }];

  return (
    <PlotShell
      ariaLabel="Model Ensemble"
      data={data}
      layout={{
        margin: { l: 24, r: 24, t: 16, b: 16 },
        showlegend: false,
      }}
      style={{ width: '100%', height: 340 }}
    />
  );
}


// ─────────────────────────────────────────────────────────────────
// 6/7. Forecast plots — share predictions.json (forecast variant)
// ─────────────────────────────────────────────────────────────────

function useForecastPredictions(detail: RunDetailResponse): {
  artifact: ForecastPredictionsArtifact | null;
  isLoading: boolean;
  hasArtifact: boolean;
} {
  const artifactId = findArtifactByKind(detail.artifacts, 'predictions');
  const { data: raw, isLoading } = useRunArtifactJson<unknown>(
    detail.run.id, artifactId,
  );
  const artifact = useMemo(
    () => parseForecastPredictionsArtifact(raw),
    [raw],
  );
  return { artifact, isLoading, hasArtifact: artifactId != null };
}

/** Forecast may produce multiple series (one per item_id). For a clean
 *  first-paint we show the first series; a future iteration can add a
 *  picker. Returns null if no usable series exist. */
function pickFirstForecastSeries(
  artifact: ForecastPredictionsArtifact | null,
) {
  if (!artifact || artifact.series.length === 0) return null;
  return artifact.series[0];
}


// 6. Forecast vs Actual — overlay y_true and y_pred over timestamps
export function ForecastVsActualChart({ detail }: { detail: RunDetailResponse }) {
  const { artifact, isLoading, hasArtifact } = useForecastPredictions(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Forecast predictions not available — re-run training to populate.</div>;
  if (isLoading) return <div style={EMPTY}>Loading forecast predictions…</div>;

  const series = pickFirstForecastSeries(artifact);
  if (!series || series.timestamps.length === 0) {
    return <div style={EMPTY}>No forecast series in the predictions artifact.</div>;
  }

  const targetCol = artifact?.target_col ?? 'value';

  const data = [
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: series.y_true,
      name: `Actual ${targetCol}`,
      line: { color: plotInk(darkMode), width: 2 },
      hovertemplate: '<b>%{x}</b><br>actual: %{y:.4f}<extra></extra>',
      connectgaps: false,
    },
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: series.y_pred,
      name: 'Forecast',
      line: { color: BLUE, width: 2, dash: 'dash' as const },
      hovertemplate: '<b>%{x}</b><br>forecast: %{y:.4f}<extra></extra>',
      connectgaps: false,
    },
  ];

  return (
    <PlotShell
      ariaLabel="Forecast vs Actual"
      data={data}
      layout={{
        xaxis: { title: { text: artifact?.timestamp_col ?? 'Timestamp' }, type: 'date' as const },
        yaxis: { title: { text: targetCol } },
        margin: { l: 60, r: 24, t: 8, b: 56 },
        legend: { orientation: 'h' as const, x: 0, y: -0.2 },
      }}
      style={{ width: '100%', height: 360 }}
    />
  );
}


// 7. Quantile Bands — shaded band around the median quantile
//
// Reads the same forecast predictions artifact and uses the lowest +
// highest quantile keys as the band envelope, plus the closest-to-0.5
// quantile as the central line. Empty state when the run wasn't
// configured with quantile_levels.
export function QuantileBandsChart({ detail }: { detail: RunDetailResponse }) {
  const { artifact, isLoading, hasArtifact } = useForecastPredictions(detail);
  const { darkMode } = useDarkMode();

  if (!hasArtifact) return <div style={EMPTY}>Forecast predictions not available — re-run training to populate.</div>;
  if (isLoading) return <div style={EMPTY}>Loading forecast predictions…</div>;

  const series = pickFirstForecastSeries(artifact);
  if (!series) {
    return <div style={EMPTY}>No forecast series in the predictions artifact.</div>;
  }

  // Sort quantile keys numerically. Empty when run wasn't configured
  // with quantile_levels.
  const quantileKeys = Object.keys(series.quantiles)
    .map((q) => ({ key: q, val: Number(q) }))
    .filter((q) => Number.isFinite(q.val))
    .sort((a, b) => a.val - b.val);

  if (quantileKeys.length < 2) {
    return (
      <div style={EMPTY}>
        Quantile bands require ≥2 quantile_levels. Configure them on the
        wizard's forecast step to populate this plot.
      </div>
    );
  }

  const lowKey = quantileKeys[0].key;
  const highKey = quantileKeys[quantileKeys.length - 1].key;
  // Median is whichever quantile is closest to 0.5; falls back to the
  // middle of the sorted list when no median was requested.
  const medianEntry =
    quantileKeys.find((q) => Math.abs(q.val - 0.5) < 1e-9)
    ?? quantileKeys[Math.floor(quantileKeys.length / 2)];
  const medianKey = medianEntry.key;

  const lowSeries = series.quantiles[lowKey];
  const highSeries = series.quantiles[highKey];
  const medianSeries = series.quantiles[medianKey];

  const data = [
    // Upper bound of the band — plotted first; the next trace 'tonexty'
    // fills the area down to it. Hidden line, hover skipped.
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: highSeries,
      name: `q${highKey}`,
      line: { color: 'transparent', width: 0 },
      showlegend: false,
      hoverinfo: 'skip' as const,
    },
    // Lower bound — filled up to the previous trace (upper) using
    // 'tonexty'. The fill colour is the band.
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: lowSeries,
      name: `q${lowKey}-q${highKey} band`,
      line: { color: 'transparent', width: 0 },
      fill: 'tonexty' as const,
      fillcolor: 'rgba(45, 114, 210, 0.18)',
      hovertemplate: '<b>%{x}</b><br>band: %{y:.4f}<extra></extra>',
    },
    // Median line on top
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: medianSeries,
      name: `q${medianKey} (median)`,
      line: { color: BLUE, width: 2 },
      hovertemplate: '<b>%{x}</b><br>median: %{y:.4f}<extra></extra>',
    },
    // Actuals overlay — anchors the band visually
    {
      type: 'scatter' as const,
      mode: 'lines' as const,
      x: series.timestamps,
      y: series.y_true,
      name: 'Actual',
      line: { color: plotInk(darkMode), width: 1.5, dash: 'dot' as const },
      hovertemplate: '<b>%{x}</b><br>actual: %{y:.4f}<extra></extra>',
      connectgaps: false,
    },
  ];

  return (
    <PlotShell
      ariaLabel="Quantile Bands"
      data={data}
      layout={{
        xaxis: { title: { text: artifact?.timestamp_col ?? 'Timestamp' }, type: 'date' as const },
        yaxis: { title: { text: artifact?.target_col ?? 'value' } },
        margin: { l: 60, r: 24, t: 8, b: 56 },
        legend: { orientation: 'h' as const, x: 0, y: -0.2 },
      }}
      style={{ width: '100%', height: 360 }}
    />
  );
}
