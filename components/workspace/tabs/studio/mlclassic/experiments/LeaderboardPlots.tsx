'use client';

import React, { useMemo } from 'react';
import { useRunArtifactJson } from '@/lib/ml/runs/use-run-artifact';
import {
  findArtifactByKind,
  parseLeaderboardArtifact,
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

const EMPTY = { height: 200, display: 'flex' as const, alignItems: 'center' as const, justifyContent: 'center' as const, color: '#8a9ba8', fontSize: 13 };
const BLUE = '#2d72d2';
const COLORS = ['#2d72d2', '#15b371', '#f59e0b', '#d33', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];

function modelColor(idx: number): string {
  return COLORS[idx % COLORS.length];
}

function shortModelName(name: string): string {
  return name.replace(/(_BAG)?(_L\d+)$/i, '');
}

// ─────────────────────────────────────────────────────────────────
// 1. Score vs Fit Time — Pareto frontier scatter
// ─────────────────────────────────────────────────────────────────

export function ScoreVsFitTimeChart({ detail }: { detail: RunDetailResponse }) {
  const { rows, isLoading, hasArtifact } = useLeaderboard(detail);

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
    textfont: { size: 10, color: '#5c7080' },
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
    textfont: { size: 10, color: '#5c7080' },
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
      line: { color: '#dce0e5', width: 1, dash: 'dash' as const },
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
      textfont: { size: 10, color: '#5c7080' },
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
