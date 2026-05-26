// lib/ml/types.ts
//
// Shared types for the ML infrastructure subsystem.
// Mirror the column shapes of ml_training_runs / ml_dataset_snapshots /
// ml_run_metrics so the worker, API, and UI agree on a single vocabulary.

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type SnapshotStatus = 'pending' | 'materializing' | 'ready' | 'failed';

export interface DatasetColumn {
  name: string;
  type: string;
  nullable?: boolean;
}

export interface DatasetSnapshot {
  id: string;
  workspaceId: string;
  datasetId: string;
  version: number;
  rowCount: number;
  schemaHash: string;
  columns: DatasetColumn[];
  storageUri: string | null;
  storageFormat: 'parquet' | 'jsonl' | 'csv';
  status: SnapshotStatus;
  error: string | null;
  materializedAt: string | null;
  partitionCount: number;
}

export interface TrainingRunHpoConfig {
  enabled: boolean;
  n_trials?: number;
  timeout_seconds?: number | null;
}

export interface TrainingRunConfig {
  algorithm: string;
  ml_task: 'classification' | 'regression' | 'forecasting' | 'clustering' | 'anomaly-detection';
  target_column?: string;
  feature_columns?: string[];
  hyperparams?: Record<string, unknown>;
  hpo?: TrainingRunHpoConfig;
  // Forecasting-specific
  time_column?: string;
  forecast_horizon?: number;
  forecast_frequency?: 'daily' | 'weekly' | 'monthly' | 'yearly';
}

export interface TrainingRun {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  datasetSnapshotId: string | null;
  config: TrainingRunConfig;
  status: RunStatus;
  error: string | null;
  errorCode: string | null;
  bullmqJobId: string | null;
  idempotencyKey: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  initiatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunMetric {
  key: string;
  value: number;
  step: number;
  timestampMs: number;
}

export interface RunArtifact {
  name: string;
  uri: string;
  hash?: string;
  sizeBytes?: number;
  contentType?: string;
  // Phase 0 migration 20261101 widened the DB enum with the five
  // Node Trainer kinds (model, leaderboard, shap, feature_importance,
  // predictions). The TS type mirrors that so v2 artifacts type-check.
  artifactKind:
    | 'log' | 'plot' | 'metric' | 'report' | 'eval' | 'other'
    | 'model' | 'leaderboard' | 'shap' | 'feature_importance' | 'predictions';
}

export interface MLTrainingJobData {
  runId: string;
}

// ═══════════════════════════════════════════════════════════════════
// SDK-facing DTOs (Milestone 1)
//
// These are the public contract for the SDK endpoints
// (/api/sdk/v1/ml/*) and the UI endpoints (/api/ml/*).
// Intentionally separate from lib/ml/registry/types.ts which mirrors
// raw DB columns — these shapes are stable across SDK versions and
// include fields like frameworkHint, adapterClass, and status that
// the registry types don't carry.
// ═══════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────
// Model identity
// ─────────────────────────────────────────────────────────────────

export type MLModelStatus = 'active' | 'archived';

export interface MLModelDTO {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  frameworkHint: string | null;
  status: MLModelStatus;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─────────────────────────────────────────────────────────────────
// Versioned artifact
// ─────────────────────────────────────────────────────────────────

export type MLVersionStatus = 'published' | 'archived';

export interface MLModelVersionDTO {
  id: string;
  modelId: string;
  workspaceId: string;
  versionNumber: number;
  adapterClass: string;
  artifactUri: string;
  artifactSizeBytes: number | null;
  artifactChecksum: string | null;
  schemaInput: Record<string, unknown>;
  schemaOutput: Record<string, unknown>;
  status: MLVersionStatus;
  description: string | null;
  metadata: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
}

// ─────────────────────────────────────────────────────────────────
// Model detail view (enriched with versions + aliases)
// ─────────────────────────────────────────────────────────────────

export interface MLModelAliasDTO {
  alias: string;
  versionId: string;
  updatedAt: string;
}

export interface MLModelDetailDTO extends MLModelDTO {
  versions: MLModelVersionDTO[];
  aliases: MLModelAliasDTO[];
  versionCount: number;
}

// ─────────────────────────────────────────────────────────────────
// Run detail view (enriched with params/metrics/tags)
// ─────────────────────────────────────────────────────────────────

export interface MLRunParam {
  key: string;
  value: string;
}

export interface MLRunTag {
  key: string;
  value: string;
}

export interface MLRunDetailDTO extends TrainingRun {
  params: MLRunParam[];
  metrics: RunMetric[];
  tags: MLRunTag[];
}

// ─────────────────────────────────────────────────────────────────
// Evaluations & Lineage
// ─────────────────────────────────────────────────────────────────

export interface MLEvaluationDTO {
  id: string;
  versionId: string;
  metricName: string;
  metricValue: number;
  createdAt: string;
}

export interface MLLineageDTO {
  id: string;
  versionId: string;
  datasetId: string;
  datasetTxnId: string | null;
  role: 'training' | 'validation' | 'test';
  createdAt: string;
}

// ─────────────────────────────────────────────────────────────────
// Error codes — same pattern as BranchErrorCode
// ─────────────────────────────────────────────────────────────────

export type MLErrorCode =
  | 'MODEL_NOT_FOUND'
  | 'MODEL_NOT_ACTIVE'
  | 'MODEL_NAME_INVALID'
  | 'MODEL_NAME_TAKEN'
  | 'VERSION_NOT_FOUND'
  | 'VERSION_NOT_PUBLISHED'
  | 'VERSION_NOT_READY'
  | 'VERSION_ARCHIVED'
  | 'VERSION_HAS_ALIASES'
  | 'RUN_NOT_FOUND'
  | 'EXPERIMENT_NOT_FOUND'
  | 'DATASET_NOT_FOUND'
  | 'BRANCH_NOT_FOUND'
  | 'INVALID_INPUT'
  | 'ARTIFACT_TOO_LARGE'
  | 'ARTIFACT_CHECKSUM_MISMATCH'
  | 'ARTIFACT_UPLOAD_FAILED'
  | 'ADAPTER_SOURCE_NOT_FOUND'
  | 'WORKSPACE_MISMATCH'
  | 'INTERNAL_ERROR'
  // Deploy parity (Fase 6 — SDK surface)
  | 'ALIAS_NOT_FOUND'
  | 'DEPLOY_FAILED'
  | 'DEPLOY_DISABLED'
  | 'DEPLOY_NOT_READY'
  | 'DEPLOY_FAILED_PROBE'
  | 'RUNNER_UNAVAILABLE';

// ─────────────────────────────────────────────────────────────────
// Request / Response shapes
// ─────────────────────────────────────────────────────────────────

export interface RegisterVersionRequest {
  adapterClass: string;
  description?: string;
  schemaInput?: Record<string, unknown>;
  schemaOutput?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  frameworkHint?: string;
  runId?: string;
  artifactChecksum: string;
}

export interface RegisterVersionResponse {
  version: MLModelVersionDTO;
  model: MLModelDTO;
}

export interface PromoteAliasRequest {
  alias: string;
  versionNumber: number;
}

export interface ListModelsResponse {
  models: MLModelDTO[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}

export interface ListVersionsResponse {
  versions: MLModelVersionDTO[];
  hasMore: boolean;
}

export interface ListRunsResponse {
  runs: TrainingRun[];
  hasMore: boolean;
  pagination: { limit: number; offset: number };
}
