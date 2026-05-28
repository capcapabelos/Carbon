// lib/ml/runner/python/types.ts
//
// Wire types for the Python ml-runner. 1:1 mirror of the Pydantic
// models in `services/ml-runner/app/schemas.py`. Field names are
// snake_case to match the JSON shape on the wire.
//
// Single source of truth for the cross-language contract — renaming
// a Pydantic field surfaces here as a TS-build break, which is exactly
// what we want.

// ──────────────────────────────────────────────────────────────────
// Common literals
// ──────────────────────────────────────────────────────────────────

export type SupportedColumnType =
  | 'integer'
  | 'number'
  | 'string'
  | 'boolean'
  | 'timestamp';

export type SupportedTask =
  | 'binary_classification'
  | 'multiclass_classification'
  | 'regression'
  | 'clustering'
  | 'anomaly_detection';

export type SupportedAlgorithm =
  // AutoGluon (Node Trainer / Studio wizard)
  | 'autogluon_tabular_classifier'
  | 'autogluon_tabular_regressor'
  // Boosting
  | 'xgboost_classifier'
  | 'xgboost_regressor'
  | 'lightgbm_classifier'
  | 'lightgbm_regressor'
  | 'catboost_classifier'
  | 'catboost_regressor'
  // sklearn fallbacks
  | 'sklearn_logistic'
  | 'sklearn_linear_regression'
  | 'sklearn_random_forest_classifier'
  | 'sklearn_random_forest_regressor'
  // Unsupervised
  | 'kmeans'
  | 'isolation_forest';

// ──────────────────────────────────────────────────────────────────
// Materialize — request
// ──────────────────────────────────────────────────────────────────

export interface MaterializeColumn {
  name: string;
  type: SupportedColumnType;
  nullable?: boolean;
}

export interface MaterializeUpload {
  signed_url: string;
  object_path: string;
  public_url: string;
}

export interface MaterializeRequest {
  run_id: string;
  snapshot_id: string;
  workspace_id: string;
  dataset_id: string;
  version: number;
  expected_row_count: number;
  columns: MaterializeColumn[];
  upload: MaterializeUpload;
}

// ──────────────────────────────────────────────────────────────────
// Materialize — SSE events
// ──────────────────────────────────────────────────────────────────

export type MaterializePhase = 'claim' | 'stream' | 'upload';

export interface MaterializeProgressEvent {
  phase: MaterializePhase;
  rows_read?: number | null;
  rows_total_est?: number | null;
  bytes_uploaded?: number | null;
  bytes_total?: number | null;
}

export interface MaterializeDoneEvent {
  snapshot_id: string;
  row_count: number;
  size_bytes: number;
  sha256: string;
  storage_uri: string;
  partition_count: number;
  duration_ms: number;
}

export interface MaterializeErrorEvent {
  code: string;
  message: string;
}

// ──────────────────────────────────────────────────────────────────
// Train — request
// ──────────────────────────────────────────────────────────────────

export interface TrainColumn {
  name: string;
  type: SupportedColumnType;
  nullable?: boolean;
}

export interface TrainTarget {
  column: string;
  task: SupportedTask;
  classes?: string[] | null;
}

export interface TrainSplit {
  train_ratio?: number;
  val_ratio?: number;
  test_ratio?: number;
  seed?: number;
  stratify?: boolean;
}

export interface TrainHyperparameters {
  max_depth?: number;
  n_estimators?: number;
  learning_rate?: number;
  subsample?: number;
  colsample_bytree?: number;
  min_child_weight?: number;
  reg_alpha?: number;
  reg_lambda?: number;
  early_stopping_rounds?: number | null;
  /**
   * Algorithm-specific overrides for sklearn fallbacks / KMeans /
   * IsolationForest. Boosting adapters ignore this. Values must be
   * primitives; nested objects are not supported on the wire.
   */
  extra?: Record<string, number | string | boolean>;
}

export interface TrainHpo {
  enabled?: boolean;
  n_trials?: number;
  timeout_seconds?: number | null;
}

export interface TrainArtifactTarget {
  signed_url: string;
  object_path: string;
  public_url: string;
}

export interface TrainArtifactUploads {
  model: TrainArtifactTarget;
  metrics: TrainArtifactTarget;
  feature_importance: TrainArtifactTarget;
}

export interface TrainRequest {
  run_id: string;
  workspace_id: string;
  dataset_id: string;
  snapshot_id: string;
  snapshot_download_url: string;
  algorithm: SupportedAlgorithm;
  target: TrainTarget;
  feature_columns: TrainColumn[];
  split?: TrainSplit;
  hyperparameters?: TrainHyperparameters;
  hpo?: TrainHpo;
  artifact_uploads: TrainArtifactUploads;
}

// ──────────────────────────────────────────────────────────────────
// Train — SSE events
// ──────────────────────────────────────────────────────────────────

export type TrainPhase =
  | 'claim'
  | 'download'
  | 'load'
  | 'split'
  | 'hpo'
  | 'fit'
  | 'eval'
  | 'upload'
  | 'persist';

export type TrainArtifactKind = 'model' | 'metrics' | 'feature_importance';

export interface TrainProgressEvent {
  phase: TrainPhase;
  // download
  bytes_downloaded?: number | null;
  bytes_total?: number | null;
  // load
  rows_loaded?: number | null;
  // split
  n_train?: number | null;
  n_val?: number | null;
  n_test?: number | null;
  // hpo
  trial_number?: number | null;
  total_trials?: number | null;
  // fit
  iteration?: number | null;
  total_iterations?: number | null;
  // eval
  metric_key?: string | null;
  metric_value?: number | null;
  // upload
  artifact?: TrainArtifactKind | null;
  bytes_uploaded?: number | null;
}

export interface TrainDoneEvent {
  run_id: string;
  model_uri: string;
  metrics_uri: string;
  feature_importance_uri: string;
  metrics: Record<string, number>;
  best_params: Record<string, number | string | boolean> | null;
  n_train: number;
  n_val: number;
  n_test: number;
  n_features: number;
  duration_ms: number;
}

export interface TrainErrorEvent {
  code: string;
  message: string;
}

// ──────────────────────────────────────────────────────────────────
// Predict (PR6.5) — JSON 1-shot
// ──────────────────────────────────────────────────────────────────

export interface PredictSignatureField {
  name: string;
  type: string;
  nullable?: boolean;
}

export interface PredictRequest {
  workspace_id: string;
  model_id: string;
  version: number;
  algorithm: SupportedAlgorithm;
  task: SupportedTask;
  model_download_url: string;
  expected_sha256?: string | null;
  signature_inputs: PredictSignatureField[];
  instances: Array<Record<string, unknown>>;
}

export interface PredictModelInfo {
  id: string;
  version: number;
  sha256: string;
  size_bytes: number;
}

export interface PredictCacheInfo {
  hit: boolean;
}

interface PredictResponseBase {
  n_instances: number;
  model: PredictModelInfo;
  cache: PredictCacheInfo;
}

export interface PredictResponseClassification extends PredictResponseBase {
  task: 'binary_classification' | 'multiclass_classification';
  predictions: unknown[];
  probabilities: number[][];
  classes: unknown[];
}

export interface PredictResponseRegression extends PredictResponseBase {
  task: 'regression';
  predictions: number[];
}

export interface PredictResponseClustering extends PredictResponseBase {
  task: 'clustering';
  clusters: number[];
}

export interface PredictResponseAnomaly extends PredictResponseBase {
  task: 'anomaly_detection';
  anomaly_scores: number[];
  is_anomaly: boolean[];
}

export type PredictResponse =
  | PredictResponseClassification
  | PredictResponseRegression
  | PredictResponseClustering
  | PredictResponseAnomaly;

export interface PredictErrorBody {
  code: string;
  message: string;
}
