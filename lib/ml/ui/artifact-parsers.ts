// lib/ml/ui/artifact-parsers.ts
//
// Decoders for the JSON sidecars that Phase 2 pipeline_v2 uploads
// to ml-artifacts. Each parser takes the raw `unknown` body of the
// fetched JSON and returns either a typed view-model or `null` when
// the shape doesn't match what we expect.
//
// We never throw on shape mismatch — the UI degrades gracefully to
// "—" / empty state instead of crashing the tab on a stale artifact.

// ─────────────────────────────────────────────────────────────────
// metrics.json — written by pipeline_v2._write_local_artifacts
// ─────────────────────────────────────────────────────────────────

export interface MetricsArtifact {
  val: Record<string, number>;
  test: Record<string, number>;
  n_train: number;
  n_val: number;
  n_test: number;
  n_features: number;
  best_model: string | null;
  engine: string | null;
  engine_version: string | null;
  purpose: 'forecast' | 'regression' | 'classification' | null;
}

function asNumberRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asPurposeOrNull(value: unknown): MetricsArtifact['purpose'] {
  if (value === 'forecast' || value === 'regression' || value === 'classification') {
    return value;
  }
  return null;
}

export function parseMetricsArtifact(raw: unknown): MetricsArtifact | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  return {
    val: asNumberRecord(obj.val),
    test: asNumberRecord(obj.test),
    n_train: asNumber(obj.n_train, 0),
    n_val: asNumber(obj.n_val, 0),
    n_test: asNumber(obj.n_test, 0),
    n_features: asNumber(obj.n_features, 0),
    best_model: asStringOrNull(obj.best_model),
    engine: asStringOrNull(obj.engine),
    engine_version: asStringOrNull(obj.engine_version),
    purpose: asPurposeOrNull(obj.purpose),
  };
}

// ─────────────────────────────────────────────────────────────────
// leaderboard.json — list of LeaderboardEntry dataclasses
// ─────────────────────────────────────────────────────────────────

export interface LeaderboardRow {
  model: string;
  score_val: number | null;
  score_test: number | null;
  pred_time_val: number | null;
  pred_time_test: number | null;
  fit_time: number | null;
  stack_level: number | null;
  can_infer: boolean;
  /** Weight of this model inside the best WeightedEnsemble (sums to
   *  1.0 across contributing models). Null for standalone models that
   *  don't participate in the ensemble. Drives the Model ensemble plot. */
  ensemble_weight: number | null;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asLeaderboardRow(value: unknown): LeaderboardRow | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const model = asStringOrNull(obj.model);
  if (!model) return null;
  return {
    model,
    score_val: asNumberOrNull(obj.score_val),
    score_test: asNumberOrNull(obj.score_test),
    pred_time_val: asNumberOrNull(obj.pred_time_val),
    pred_time_test: asNumberOrNull(obj.pred_time_test),
    fit_time: asNumberOrNull(obj.fit_time),
    stack_level: asNumberOrNull(obj.stack_level)
      ? Math.trunc(asNumberOrNull(obj.stack_level)!)
      : null,
    can_infer: obj.can_infer !== false, // default true on a missing key
    // Older artifacts written before the ensemble_weight field landed
    // simply omit the key; the chart shows an empty state in that case.
    ensemble_weight: asNumberOrNull(obj.ensemble_weight),
  };
}

export function parseLeaderboardArtifact(raw: unknown): LeaderboardRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: LeaderboardRow[] = [];
  for (const entry of raw) {
    const row = asLeaderboardRow(entry);
    if (row) rows.push(row);
  }
  return rows;
}

// ─────────────────────────────────────────────────────────────────
// feature_importance.json — { feature_name: importance, ... }
// ─────────────────────────────────────────────────────────────────

export interface FeatureImportanceEntry {
  feature: string;
  importance: number;
}

/**
 * Parse + sort by |importance| descending. Capped at `limit` (default
 * 50) because charts with hundreds of features become unreadable;
 * Phase 4.5 may add a "show all" expander.
 */
export function parseFeatureImportanceArtifact(
  raw: unknown,
  limit = 50,
): FeatureImportanceEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const entries: FeatureImportanceEntry[] = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    entries.push({ feature: k, importance: v });
  }
  entries.sort((a, b) => Math.abs(b.importance) - Math.abs(a.importance));
  return entries.slice(0, limit);
}

// ─────────────────────────────────────────────────────────────────
// predictions.json — y_true + y_pred (+ y_proba for classification)
// Phase 7.5: written by pipeline_v2 / tabular trainer for the
// purpose-specific plots (residuals, ROC, confusion matrix).
// ─────────────────────────────────────────────────────────────────

export interface PredictionsArtifact {
  task: 'regression' | 'binary' | 'multiclass';
  target_col: string;
  y_true: number[];
  y_pred: number[];
  /** Classification only: per-row probabilities, one column per class. */
  y_proba?: number[][];
  /** Classification only: ordered class labels matching y_proba columns. */
  classes?: string[];
}

function asNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  for (const v of value) {
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
    else if (typeof v === 'string' && Number.isFinite(Number(v))) out.push(Number(v));
  }
  return out;
}

export function parsePredictionsArtifact(raw: unknown): PredictionsArtifact | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const task = obj.task;
  if (task !== 'regression' && task !== 'binary' && task !== 'multiclass') return null;
  const targetCol = asStringOrNull(obj.target_col);
  if (!targetCol) return null;

  const yTrue = asNumberArray(obj.y_true);
  const yPred = asNumberArray(obj.y_pred);
  if (yTrue.length === 0 || yPred.length === 0) return null;

  const result: PredictionsArtifact = {
    task,
    target_col: targetCol,
    y_true: yTrue,
    y_pred: yPred,
  };

  if ((task === 'binary' || task === 'multiclass') && Array.isArray(obj.y_proba)) {
    const yProba: number[][] = [];
    for (const row of obj.y_proba as unknown[]) {
      const parsed = asNumberArray(row);
      if (parsed.length > 0) yProba.push(parsed);
    }
    if (yProba.length > 0) result.y_proba = yProba;
    if (Array.isArray(obj.classes)) {
      result.classes = (obj.classes as unknown[])
        .map((c) => (typeof c === 'string' ? c : String(c)));
    }
  }

  return result;
}

// ─────────────────────────────────────────────────────────────────
// predictions.json (forecast variant) — per-item-id series with
// timestamps + quantiles. Drives the forecast_vs_actual and
// quantile_bands plots. Phase 7.5 forecast extension; shares the
// same artifact_kind ('predictions') so we can keep both shapes in
// the same slot without a DB migration.
// ─────────────────────────────────────────────────────────────────

export interface ForecastSeriesPoint {
  item_id: string;
  timestamps: string[];
  /** Parallel to timestamps; null for points the actuals series doesn't
   *  cover (e.g. forecast horizon beyond the hold-out window). */
  y_true: Array<number | null>;
  y_pred: Array<number | null>;
  /** Optional, keyed by quantile level as a string ("0.1", "0.5", "0.9").
   *  Empty object when the run wasn't configured with quantile_levels. */
  quantiles: Record<string, Array<number | null>>;
}

export interface ForecastPredictionsArtifact {
  task: 'forecast';
  target_col: string;
  timestamp_col: string | null;
  item_id_col: string | null;
  quantile_levels: number[] | null;
  series: ForecastSeriesPoint[];
}

function asMaybeNumberArray(value: unknown): Array<number | null> {
  if (!Array.isArray(value)) return [];
  return value.map((v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && Number.isFinite(Number(v))) return Number(v);
    return null;
  });
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v));
}

export function parseForecastPredictionsArtifact(
  raw: unknown,
): ForecastPredictionsArtifact | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.task !== 'forecast') return null;
  const targetCol = asStringOrNull(obj.target_col);
  if (!targetCol) return null;
  const seriesRaw = obj.series;
  if (!Array.isArray(seriesRaw)) return null;

  const series: ForecastSeriesPoint[] = [];
  for (const entry of seriesRaw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const itemId = asStringOrNull(e.item_id) ?? '';
    const timestamps = asStringArray(e.timestamps);
    if (timestamps.length === 0) continue;
    const yTrue = asMaybeNumberArray(e.y_true);
    const yPred = asMaybeNumberArray(e.y_pred);
    const quantiles: Record<string, Array<number | null>> = {};
    if (e.quantiles && typeof e.quantiles === 'object' && !Array.isArray(e.quantiles)) {
      for (const [q, arr] of Object.entries(e.quantiles as Record<string, unknown>)) {
        const parsed = asMaybeNumberArray(arr);
        if (parsed.length > 0) quantiles[q] = parsed;
      }
    }
    series.push({
      item_id: itemId,
      timestamps,
      y_true: yTrue,
      y_pred: yPred,
      quantiles,
    });
  }

  let quantileLevels: number[] | null = null;
  if (Array.isArray(obj.quantile_levels)) {
    const parsed = (obj.quantile_levels as unknown[])
      .map((q) => (typeof q === 'number' ? q : Number(q)))
      .filter((q) => Number.isFinite(q));
    quantileLevels = parsed.length > 0 ? parsed : null;
  }

  return {
    task: 'forecast',
    target_col: targetCol,
    timestamp_col: asStringOrNull(obj.timestamp_col),
    item_id_col: asStringOrNull(obj.item_id_col),
    quantile_levels: quantileLevels,
    series,
  };
}

// ─────────────────────────────────────────────────────────────────
// Helpers — find an artifact id in run.artifacts by canonical kind
// ─────────────────────────────────────────────────────────────────

interface MinimalArtifactRef {
  id: string;
  artifact_kind: string;
}

export function findArtifactByKind(
  artifacts: readonly MinimalArtifactRef[],
  kind: string,
): string | null {
  const hit = artifacts.find((a) => a.artifact_kind === kind);
  return hit?.id ?? null;
}
