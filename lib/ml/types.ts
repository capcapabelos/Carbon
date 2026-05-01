// lib/ml/types.ts
//
// Shared types for the ML infrastructure subsystem.
// Mirror the column shapes of ml_training_runs / ml_dataset_snapshots /
// ml_run_metrics so the worker, API, and UI agree on a single vocabulary.

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';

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
  storageUri: string;
  storageFormat: 'parquet' | 'jsonl' | 'csv';
}

export interface TrainingRunConfig {
  algorithm: string;
  ml_task: 'classification' | 'regression' | 'forecasting' | 'clustering' | 'anomaly-detection';
  target_column?: string;
  feature_columns?: string[];
  hyperparams?: Record<string, unknown>;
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
  datasetSnapshotId: string;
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
  artifactKind: 'log' | 'plot' | 'metric' | 'report' | 'eval' | 'other';
}

export interface MLTrainingJobData {
  runId: string;
}
