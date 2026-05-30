// lib/ml/runs/types-detail.ts
//
// Wire-shape types for the run-detail / runs-list endpoints. These
// mirror what the API actually returns (snake_case columns from
// Postgres + the joined arrays). Hooks in `use-run-detail.ts` and
// `use-workspace-runs.ts` consume these types and re-export a
// frontend-friendly camelCase view-model.

import type { DatasetColumn, RunStatus } from '../types';

// ─────────────────────────────────────────────────────────────────
// GET /api/ml/runs — list summary row
// ─────────────────────────────────────────────────────────────────

export interface RunSummaryWire {
  id: string;
  name: string;
  description: string | null;
  status: RunStatus;
  /** v1 = TrainingRunConfig; v2 = TrainV2Config — keep opaque here. */
  config: unknown;
  purpose: 'forecast' | 'regression' | 'classification' | null;
  config_version: number;
  /** ml_model_configurations row this run references. Null on legacy
   *  runs and on runs submitted outside the configuration-version flow. */
  configuration_id: string | null;
  dataset_snapshot_id: string;
  /** Phase 7.4 — model the run was spawned from. Null = unattached. */
  model_id: string | null;
  /** BullMQ job id assigned when the run is enqueued for execution.
   *  Null on placeholder runs that the configurations endpoint creates
   *  on Save (the user must click "Start training" to enqueue). The UI
   *  uses this to distinguish a real queued run from a placeholder so
   *  the Start-training button doesn't lock itself out. */
  bullmq_job_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunsListResponse {
  runs: RunSummaryWire[];
}

// ─────────────────────────────────────────────────────────────────
// GET /api/ml/runs/:runId — full detail
// ─────────────────────────────────────────────────────────────────

export interface RunRowWire {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  dataset_snapshot_id: string;
  /** Model this run was spawned from. Null on legacy / unattached runs. */
  model_id: string | null;
  config: unknown;
  purpose: 'forecast' | 'regression' | 'classification' | null;
  config_version: number;
  status: RunStatus;
  error: string | null;
  error_code: string | null;
  bullmq_job_id: string | null;
  idempotency_key: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  initiated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnapshotRowWire {
  id: string;
  dataset_id: string;
  /** Resolved from datasets.name (fallback: project_files.name).
   *  Null when neither lookup succeeds. */
  dataset_name?: string | null;
  /** Resolved from datasets.file_id. Used by the Overview's
   *  "Input datasets" row to deep-link to the Datasets tab. */
  dataset_file_id?: string | null;
  version: number;
  row_count: number;
  schema_hash: string;
  columns: DatasetColumn[];
  storage_uri: string | null;
  storage_format: 'parquet' | 'jsonl' | 'csv';
  created_at: string;
}

export interface RunParamWire {
  key: string;
  value: string;
  created_at: string;
}

export interface RunMetricWire {
  key: string;
  step: number;
  value: number;
  timestamp_ms: number;
}

/** Mirror of `ml_run_artifacts.artifact_kind` enum after the Phase 0
 *  migration widened it with the five Node Trainer kinds. */
export type RunArtifactKindWire =
  | 'log' | 'plot' | 'metric' | 'report' | 'eval' | 'other'
  | 'model' | 'leaderboard' | 'shap' | 'feature_importance' | 'predictions'
  | 'summary';

export interface RunArtifactWire {
  id: string;
  name: string;
  uri: string;
  hash: string | null;
  size_bytes: number | null;
  content_type: string | null;
  artifact_kind: RunArtifactKindWire;
  /** Non-null when the artifact's bytes are stored directly in the DB
   *  row instead of object storage. Used today by `kind='summary'` to
   *  avoid a storage round-trip for the AI-generated markdown. Other
   *  kinds keep their bytes in storage and leave this null. */
  inline_content?: string | null;
  created_at: string;
}

export interface RunDetailResponse {
  run: RunRowWire;
  snapshot: SnapshotRowWire | null;
  params: RunParamWire[];
  metrics: RunMetricWire[];
  artifacts: RunArtifactWire[];
}

// ─────────────────────────────────────────────────────────────────
// Helper — is a run in a terminal state? (drives polling stop)
// ─────────────────────────────────────────────────────────────────

const TERMINAL_STATUSES = new Set<RunStatus>(['succeeded', 'failed', 'cancelled']);

export function isTerminalStatus(status: RunStatus | null | undefined): boolean {
  if (!status) return false;
  return TERMINAL_STATUSES.has(status);
}
