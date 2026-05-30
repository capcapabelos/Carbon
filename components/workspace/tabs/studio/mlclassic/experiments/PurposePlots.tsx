'use client';

// components/workspace/tabs/studio/mlclassic/experiments/PurposePlots.tsx
//
// Phase 7.5 — purpose-specific plotly charts driven by the
// `predictions.json` artifact that pipeline_v2 / tabular trainer
// persists post-eval (y_true + y_pred + optional y_proba/classes).
//
// Three charts:
//   1. ResidualsDiagnosticsChart  (regression)
//   2. ConfusionMatrixChart       (classification, multiclass + binary)
//   3. ROCCurveChart              (classification binary only)
//
// All derivations are pure + computed client-side from the parsed
// PredictionsArtifact so the trainer-side persistence stays small
// (no precomputed roc_curve_points.json / confusion_matrix.json
// sidecars; the points are cheap to derive in JS).

import React, { useMemo } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useRunArtifactJson } from '@/lib/ml/runs/use-run-artifact';
import {
  findArtifactByKind,
  parsePredictionsArtifact,
  type PredictionsArtifact,
} from '@/lib/ml/ui/artifact-parsers';
import type { RunDetailResponse } from '@/lib/ml/runs/types-detail';
import PlotShell from './PlotShell';

// ─────────────────────────────────────────────────────────────────
// Hook — shared by all charts to load predictions.json once
// ─────────────────────────────────────────────────────────────────

function usePredictions(detail: RunDetailResponse): {
  data: PredictionsArtifact | null;
  isLoading: boolean;
  hasArtifact: boolean;
} {
  const artifactId = findArtifactByKind(detail.artifacts, 'predictions');
  const { data: raw, isLoading } = useRunArtifactJson<unknown>(
    detail.run.id, artifactId,
  );
  const parsed = useMemo(() => parsePredictionsArtifact(raw), [raw]);
  return {
    data: parsed,
    isLoading,
    hasArtifact: artifactId != null,
  };
}

// ─────────────────────────────────────────────────────────────────
// Pure derivations — no React, exported for testability
// ─────────────────────────────────────────────────────────────────

/**
 * Confusion matrix from `(y_true, y_pred, classes)`. Returns an
 * NxN array of counts where rows are actuals and columns are
 * predictions. Unknown labels are dropped silently to keep the
 * matrix consistent with the declared classes.
 */
export function deriveConfusionMatrix(
  yTrue: readonly number[],
  yPred: readonly number[],
  classes: readonly (string | number)[],
): number[][] {
  const classIdx = new Map<string, number>();
  classes.forEach((c, i) => classIdx.set(String(c), i));
  const n = classes.length;
  const mat: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const limit = Math.min(yTrue.length, yPred.length);
  for (let i = 0; i < limit; i++) {
    const a = classIdx.get(String(yTrue[i]));
    const p = classIdx.get(String(yPred[i]));
    if (a !== undefined && p !== undefined) mat[a][p] += 1;
  }
  return mat;
}

/**
 * ROC curve for binary classification. Returns [{ fpr, tpr, threshold }]
 * sorted ascending by threshold — the canonical input for a plotly
 * line chart. Class index defaults to 1 (the "positive" column in
 * AutoGluon's predict_proba output).
 */
export function deriveRocCurve(
  yTrue: readonly number[],
  yProba: readonly (readonly number[])[],
  classes: readonly (string | number)[],
  positiveClassIdx: number = 1,
): Array<{ fpr: number; tpr: number; threshold: number }> {
  if (yTrue.length === 0 || yProba.length === 0) return [];
  if (positiveClassIdx >= classes.length) return [];

  const positiveLabel = String(classes[positiveClassIdx]);
  // Extract probability of the positive class + the binary outcome.
  const rows: Array<{ score: number; label: 1 | 0 }> = [];
  for (let i = 0; i < Math.min(yTrue.length, yProba.length); i++) {
    const probs = yProba[i];
    if (!probs || probs.length <= positiveClassIdx) continue;
    rows.push({
      score: probs[positiveClassIdx],
      label: String(yTrue[i]) === positiveLabel ? 1 : 0,
    });
  }
  if (rows.length === 0) return [];
  // Sort descending by score so we sweep thresholds from high → low,
  // accumulating TP / FP as we cross each threshold.
  rows.sort((a, b) => b.score - a.score);
  const totalPos = rows.reduce((s, r) => s + r.label, 0);
  const totalNeg = rows.length - totalPos;
  if (totalPos === 0 || totalNeg === 0) return [];

  const out: Array<{ fpr: number; tpr: number; threshold: number }> = [
    { fpr: 0, tpr: 0, threshold: 1.0 },
  ];
  let tp = 0;
  let fp = 0;
  for (const r of rows) {
    if (r.label === 1) tp += 1; else fp += 1;
    out.push({ fpr: fp / totalNeg, tpr: tp / totalPos, threshold: r.score });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────
// Visual primitives — same Card shell used by other plots
// ─────────────────────────────────────────────────────────────────

const styleEmpty: React.CSSProperties = {
  height: 200,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--ws-bg-subtle)',
  borderRadius: 4,
  fontSize: 13,
  color: 'var(--ws-text-secondary)',
  textAlign: 'center',
  padding: 16,
};

function plotRefLine(darkMode: boolean): string {
  return darkMode ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';
}

function NotReady({ message }: { message: string }) {
  return <div style={styleEmpty}>{message}</div>;
}

// ─────────────────────────────────────────────────────────────────
// Residuals diagnostics (regression)
// ─────────────────────────────────────────────────────────────────

export function ResidualsDiagnosticsChart({ detail }: { detail: RunDetailResponse }) {
  const { data, isLoading, hasArtifact } = usePredictions(detail);
  if (!hasArtifact) return <NotReady message="Predictions artifact not produced by this run." />;
  if (isLoading) return <NotReady message="Loading predictions…" />;
  if (!data) return <NotReady message="predictions.json could not be parsed." />;
  if (data.task !== 'regression') return <NotReady message="Residuals only apply to regression runs." />;

  const residuals = data.y_true.map((y, i) => y - (data.y_pred[i] ?? 0));

  // Histogram + scatter (predicted vs actual) side-by-side via plotly subplots.
  // Keeping two traces in one chart for compactness — the user can
  // toggle visibility via the legend.
  const traces = [
    {
      type: 'histogram',
      x: residuals,
      name: 'Residual density',
      marker: { color: '#2d72d2' },
      opacity: 0.75,
      nbinsx: 30,
    },
  ];
  const layout = {
    xaxis: { title: { text: 'Residual (y_true − y_pred)' } },
    yaxis: { title: { text: 'Count' } },
    margin: { l: 60, r: 24, t: 16, b: 50 },
  };

  return (
    <PlotShell
      ariaLabel="Residual density"
      data={traces}
      layout={layout}
      style={{ width: '100%', height: 320 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// Predicted vs Actual (regression)
// ─────────────────────────────────────────────────────────────────

export function PredictedVsActualChart({ detail }: { detail: RunDetailResponse }) {
  const { data, isLoading, hasArtifact } = usePredictions(detail);
  const { darkMode } = useDarkMode();
  if (!hasArtifact) return <NotReady message="Predictions artifact not produced by this run." />;
  if (isLoading) return <NotReady message="Loading predictions…" />;
  if (!data) return <NotReady message="predictions.json could not be parsed." />;
  if (data.task !== 'regression') return <NotReady message="Predicted vs actual is regression-only." />;

  // Add a perfect-prediction reference line.
  const minVal = Math.min(...data.y_true, ...data.y_pred);
  const maxVal = Math.max(...data.y_true, ...data.y_pred);
  const traces = [
    {
      type: 'scatter',
      mode: 'markers',
      x: data.y_true,
      y: data.y_pred,
      name: 'Test rows',
      marker: { color: '#2d72d2', size: 6, opacity: 0.6 },
      hovertemplate: 'actual=%{x:.4f}<br>predicted=%{y:.4f}<extra></extra>',
    },
    {
      type: 'scatter',
      mode: 'lines',
      x: [minVal, maxVal],
      y: [minVal, maxVal],
      name: 'y = x',
      line: { color: plotRefLine(darkMode), width: 1, dash: 'dash' },
      hoverinfo: 'skip',
    },
  ];
  const layout = {
    xaxis: { title: { text: 'Actual' } },
    yaxis: { title: { text: 'Predicted' } },
    margin: { l: 60, r: 24, t: 16, b: 50 },
    showlegend: true,
  };
  return (
    <PlotShell
      ariaLabel="Predicted vs actual"
      data={traces}
      layout={layout}
      style={{ width: '100%', height: 360 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// Confusion matrix (classification — binary + multiclass)
// ─────────────────────────────────────────────────────────────────

export function ConfusionMatrixChart({ detail }: { detail: RunDetailResponse }) {
  const { data, isLoading, hasArtifact } = usePredictions(detail);
  if (!hasArtifact) return <NotReady message="Predictions artifact not produced by this run." />;
  if (isLoading) return <NotReady message="Loading predictions…" />;
  if (!data) return <NotReady message="predictions.json could not be parsed." />;
  if (data.task === 'regression') return <NotReady message="Confusion matrix is classification-only." />;
  if (!data.classes || data.classes.length === 0) {
    return <NotReady message="Class labels missing from predictions artifact." />;
  }

  const matrix = useMemo(
    () => deriveConfusionMatrix(data.y_true, data.y_pred, data.classes!),
    [data],
  );

  const traces = [
    {
      type: 'heatmap',
      z: matrix,
      x: data.classes,
      y: data.classes,
      colorscale: 'Blues',
      showscale: true,
      hovertemplate: 'actual=%{y}<br>predicted=%{x}<br>count=%{z}<extra></extra>',
    },
  ];
  const layout = {
    xaxis: { title: { text: 'Predicted' } },
    yaxis: { title: { text: 'Actual' }, autorange: 'reversed' },
    margin: { l: 80, r: 24, t: 16, b: 60 },
  };
  return (
    <PlotShell
      ariaLabel="Confusion matrix"
      data={traces}
      layout={layout}
      style={{ width: '100%', height: 320 }}
    />
  );
}

// ─────────────────────────────────────────────────────────────────
// ROC curve (classification — binary)
// ─────────────────────────────────────────────────────────────────

export function ROCCurveChart({ detail }: { detail: RunDetailResponse }) {
  const { data, isLoading, hasArtifact } = usePredictions(detail);
  const { darkMode } = useDarkMode();
  if (!hasArtifact) return <NotReady message="Predictions artifact not produced by this run." />;
  if (isLoading) return <NotReady message="Loading predictions…" />;
  if (!data) return <NotReady message="predictions.json could not be parsed." />;
  if (data.task !== 'binary') {
    return <NotReady message="ROC curve renders for binary classification only (use Confusion matrix for multiclass)." />;
  }
  if (!data.y_proba || !data.classes) {
    return <NotReady message="y_proba + classes missing from predictions artifact." />;
  }

  const points = useMemo(
    () => deriveRocCurve(data.y_true, data.y_proba!, data.classes!),
    [data],
  );
  if (points.length === 0) {
    return <NotReady message="ROC curve cannot be derived (no positive or no negative examples)." />;
  }

  const traces = [
    {
      type: 'scatter',
      mode: 'lines',
      x: points.map((p) => p.fpr),
      y: points.map((p) => p.tpr),
      name: 'ROC',
      line: { color: '#2d72d2', width: 2 },
      hovertemplate: 'FPR=%{x:.3f}<br>TPR=%{y:.3f}<extra></extra>',
    },
    {
      type: 'scatter',
      mode: 'lines',
      x: [0, 1],
      y: [0, 1],
      name: 'Chance',
      line: { color: plotRefLine(darkMode), width: 1, dash: 'dash' },
      hoverinfo: 'skip',
    },
  ];
  const layout = {
    xaxis: { title: { text: 'False positive rate' }, range: [0, 1] },
    yaxis: { title: { text: 'True positive rate' }, range: [0, 1] },
    margin: { l: 60, r: 24, t: 16, b: 50 },
    showlegend: true,
  };
  return (
    <PlotShell
      ariaLabel="ROC curve"
      data={traces}
      layout={layout}
      style={{ width: '100%', height: 360 }}
    />
  );
}
