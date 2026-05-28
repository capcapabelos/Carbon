// lib/ml/ui/overview-derivations.ts
//
// Pure derivations consumed by the Overview tab's six Foundry-style
// cards. Each function takes the raw `RunDetailResponse` (and
// possibly a purpose) and returns a typed slice the JSX cards can
// render verbatim — no React, no formatting beyond what the catalog
// helpers handle.
//
// Phase 4.4 will widen these with leaderboard.json + metrics.json
// artifact decoding once the Experiments tab handles signed
// downloads. Today we extract everything we can from `run`, `params`,
// `metrics`, `artifacts`, and `snapshot` directly.

import type {
  RunArtifactWire,
  RunDetailResponse,
  RunParamWire,
} from '@/lib/ml/runs/types-detail';
import {
  findMetricSpec,
  groupMetricsByPurpose,
  type MetricSpec,
  type RawMetricRow,
} from './purpose-catalogs';
import type { Purpose } from '@/lib/ml/contracts/train-v2';

// ─────────────────────────────────────────────────────────────────
// Best model — name + (Phase 4.4) score
// ─────────────────────────────────────────────────────────────────

/**
 * Look up the winning model name from `ml_run_params` if the trainer
 * persisted it under the `best_model` key. Returns `null` when the
 * row hasn't been written yet (mid-run, or pre-4.4 backend).
 */
export function deriveBestModel(detail: RunDetailResponse): string | null {
  const param = detail.params.find((p) => p.key === 'best_model');
  return param?.value ?? null;
}

/**
 * Engine identity, if persisted as params. Falls back to a "node-trainer"
 * banner that always identifies the contract version so the user knows
 * which generation of trainer ran.
 */
export interface EngineIdentity {
  engine: string;
  engineVersion: string | null;
  configVersion: number;
}

export function deriveEngineIdentity(detail: RunDetailResponse): EngineIdentity {
  const engineParam = pickParam(detail.params, 'engine');
  const versionParam = pickParam(detail.params, 'engine_version');
  return {
    engine: engineParam ?? defaultEngineForPurpose(detail.run.purpose),
    engineVersion: versionParam,
    configVersion: detail.run.config_version,
  };
}

function pickParam(params: RunParamWire[], key: string): string | null {
  return params.find((p) => p.key === key)?.value ?? null;
}

function defaultEngineForPurpose(purpose: RunDetailResponse['run']['purpose']): string {
  if (purpose === 'forecast') return 'autogluon-timeseries';
  if (purpose === 'regression' || purpose === 'classification') return 'autogluon-tabular';
  return 'node-trainer';
}

// ─────────────────────────────────────────────────────────────────
// Headline metric — picks the first catalog metric with a score
// ─────────────────────────────────────────────────────────────────

export interface HeadlineMetric {
  spec: MetricSpec;
  /** Where the score was logged. `'test'` is preferred (hold-out). */
  scope: 'val' | 'test';
  value: number;
}

/**
 * Pick a single metric to highlight in the Version notes card.
 *
 * Preference order:
 *   1. The metric the user chose as `evaluation_metric` (if present),
 *      scored on test then val.
 *   2. Otherwise, the first catalog metric (in catalog order) that
 *      has any score — preferring test > val.
 *
 * Returns `null` when no scored metric exists for the active purpose.
 */
export function deriveHeadlineMetric(
  detail: RunDetailResponse,
  purpose: Purpose,
  metricsOverride?: readonly RawMetricRow[],
): HeadlineMetric | null {
  const rawMetrics = (metricsOverride && metricsOverride.length > 0)
    ? metricsOverride
    : detail.metrics as RawMetricRow[];
  const grouped = groupMetricsByPurpose(purpose, rawMetrics);

  // 1. User's chosen evaluation_metric, if it lives in the catalog.
  const chosen = readEvaluationMetric(detail.run.config, purpose);
  if (chosen) {
    const match = grouped.find((g) => g.spec.key === chosen);
    if (match) {
      if (match.test != null) return { spec: match.spec, scope: 'test', value: match.test };
      if (match.val != null) return { spec: match.spec, scope: 'val', value: match.val };
    }
  }

  // 2. Catalog-order fallback, test first.
  for (const g of grouped) {
    if (g.test != null) return { spec: g.spec, scope: 'test', value: g.test };
  }
  for (const g of grouped) {
    if (g.val != null) return { spec: g.spec, scope: 'val', value: g.val };
  }

  return null;
}

function readEvaluationMetric(config: unknown, purpose: Purpose): string | null {
  if (!config || typeof config !== 'object') return null;
  const cfg = config as Record<string, any>;
  if (purpose === 'regression') {
    return cfg.regressionTrainingConfig?.evaluation_metric ?? null;
  }
  if (purpose === 'classification') {
    return cfg.classificationTrainingConfig?.evaluation_metric ?? null;
  }
  if (purpose === 'forecast') {
    return cfg.forecastTrainingConfig?.evaluation_metric ?? null;
  }
  return null;
}

// Re-export so cards can format the value without re-importing the catalog.
export { findMetricSpec };

// ─────────────────────────────────────────────────────────────────
// Files — artifacts that show up in the "Files" card
// ─────────────────────────────────────────────────────────────────

/**
 * Artifact kinds rendered as "files" on the Overview card. Aligned
 * with what Foundry's "Files" panel surfaces: the model binary +
 * the structured outputs (metrics.json, leaderboard.json, etc.).
 * Logs / plots / generic reports stay in the Experiments tab.
 */
const FILE_KINDS = new Set([
  'model',
  'metrics',
  'leaderboard',
  'feature_importance',
  'shap',
  'predictions',
] as const);

export interface FileEntry {
  name: string;
  uri: string;
  sizeBytes: number | null;
  kind: string;
  contentType: string | null;
}

export function deriveModelFiles(detail: RunDetailResponse): FileEntry[] {
  return detail.artifacts
    .filter((a) => FILE_KINDS.has(a.artifact_kind as any))
    .map((a: RunArtifactWire) => ({
      name: a.name,
      uri: a.uri,
      sizeBytes: a.size_bytes,
      kind: a.artifact_kind,
      contentType: a.content_type,
    }))
    .sort((a, b) => FILE_KIND_ORDER.indexOf(a.kind) - FILE_KIND_ORDER.indexOf(b.kind));
}

/** Stable file ordering on the Overview card — model first, JSON sidecars after. */
const FILE_KIND_ORDER = [
  'model',
  'metrics',
  'leaderboard',
  'feature_importance',
  'shap',
  'predictions',
];

/**
 * Human-readable byte size — "—" for nullish, KB/MB/GB with one or
 * two decimals depending on magnitude. Matches the visual cadence
 * used in Foundry's "Files" card (e.g. "268 KB", "3.6 KB").
 */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ─────────────────────────────────────────────────────────────────
// Model API — Input / Output schema for the "Model API" card
// ─────────────────────────────────────────────────────────────────

export interface ModelApiColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface ModelApi {
  inputs: ModelApiColumn[];
  outputs: ModelApiColumn[];
  /** Convenience: the target column name driving the output schema. */
  targetColumn: string | null;
}

/**
 * Derive the Input / Output cards from the dataset snapshot. The
 * target column is pulled from the wizard config (purpose-specific
 * mapping); everything else in the snapshot lands in `inputs`.
 *
 * Returns `null` if the snapshot isn't available yet (rare; the
 * run row should always carry a snapshot id by the time the detail
 * page renders).
 */
export function deriveModelApi(detail: RunDetailResponse): ModelApi | null {
  if (!detail.snapshot) return null;
  const targetColumn = readTargetColumn(detail.run.config);

  const cols = detail.snapshot.columns as ModelApiColumn[];
  const inputs = targetColumn
    ? cols.filter((c) => c.name !== targetColumn)
    : [...cols];
  const outputs: ModelApiColumn[] = targetColumn
    ? cols
        .filter((c) => c.name === targetColumn)
        .map((c) => ({ ...c, name: c.name + '_prediction' }))
    : [{ name: 'prediction', type: 'Double', nullable: false }];

  return { inputs, outputs, targetColumn };
}

function readTargetColumn(config: unknown): string | null {
  if (!config || typeof config !== 'object') return null;
  const cfg = config as Record<string, any>;
  return (
    cfg.tabularColumnMapping?.target_col ??
    cfg.forecastColumnMapping?.target_col ??
    cfg.target_column ?? // v1 legacy shape
    null
  );
}

// ─────────────────────────────────────────────────────────────────
// Created from — Model Studio + input datasets references
// ─────────────────────────────────────────────────────────────────

export interface CreatedFromRef {
  /**
   * Stable label for the source pad. Today only "Model Studio"; future
   * variants (Jupyter notebook import, container push) plug in here.
   */
  source: 'model_studio' | 'notebook' | 'container';
  label: string;
  /** Optional href when we have a deep-link to the originating tool. */
  href: string | null;
}

export interface CreatedFromInfo {
  source: CreatedFromRef;
  inputDatasets: Array<{
    datasetId: string;
    datasetName: string | null;
    datasetFileId: string | null;
    snapshotVersion: number;
  }>;
}

export function deriveCreatedFrom(detail: RunDetailResponse): CreatedFromInfo {
  // Phase 4.3: every config_version=2 run comes from the wizard (Model
  // Studio surface). Notebook/container imports are Phase 5+ and will
  // set `source` accordingly when those code paths land.
  return {
    source: {
      source: 'model_studio',
      label: 'Model Studio',
      href: null,
    },
    inputDatasets: detail.snapshot
      ? [{
          datasetId: detail.snapshot.dataset_id,
          datasetName: detail.snapshot.dataset_name ?? null,
          datasetFileId: detail.snapshot.dataset_file_id ?? null,
          snapshotVersion: detail.snapshot.version,
        }]
      : [],
  };
}

// ─────────────────────────────────────────────────────────────────
// Inference configuration — adapter module / class / image / version
// ─────────────────────────────────────────────────────────────────

export interface InferenceConfig {
  adapterModule: string;
  adapterClass: string;
  containerImage: string;
  adapterVersion: string;
}

/**
 * What the "Inference configuration" card shows. Today most fields
 * are derived deterministically from `purpose` + `config_version`
 * because Node Trainer ships a single canonical adapter per purpose.
 * When custom user-shipped adapters land (notebook publish() flow),
 * we'll read them from params.
 */
export function deriveInferenceConfig(detail: RunDetailResponse): InferenceConfig {
  const engine = deriveEngineIdentity(detail);
  const purpose = detail.run.purpose;

  // Phase 4.3 — built-in adapter classes for the Node Trainer engines.
  // These align with the BaseTrainer subclasses in the ml-runner.
  const adapterClass =
    purpose === 'forecast' ? 'TimeSeriesTrainer'
      : (purpose === 'regression' || purpose === 'classification') ? 'TabularTrainer'
      : 'BaseTrainer';

  const adapterModule = `node_trainer.${adapterClass.toLowerCase().replace('trainer', '')}`;

  return {
    adapterModule,
    adapterClass,
    containerImage: 'ml-runner:latest', // resolved per deploy; surfaced verbatim from Railway service
    adapterVersion: engine.engineVersion ?? '—',
  };
}
