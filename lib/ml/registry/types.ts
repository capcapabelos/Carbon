// lib/ml/registry/types.ts
//
// Shared types for the model registry. Mirror the column shapes of
// ml_registered_models / ml_model_versions / ml_model_aliases /
// ml_model_stage_transitions. snake_case at the DB boundary, camelCase
// inside the app — `rowToX` helpers in each service file translate.

export type ModelStage = 'none' | 'staging' | 'production' | 'archived';

export const MODEL_STAGES: readonly ModelStage[] = [
  'none',
  'staging',
  'production',
  'archived',
] as const;

// Upload lifecycle, orthogonal to `stage`. See 20260822 migration.
// Flow: uploading → validating → (ready | failed). Promotion to a stage
// is gated by ready; the AliasResolver only resolves versions an alias
// already points at, and aliases are not creatable for non-ready rows.
export type ModelVersionStatus =
  | 'uploading'
  | 'validating'
  | 'ready'
  | 'failed';

export const MODEL_VERSION_STATUSES: readonly ModelVersionStatus[] = [
  'uploading',
  'validating',
  'ready',
  'failed',
] as const;

/** MLflow DataType enum (mlflow/types/schema.py:40-108) — 8 scalar
 *  types. We mirror the names so a ColSpec from MLflow is wire-format
 *  compatible. TensorSpec and ParamSpec are intentionally omitted —
 *  they target image/LLM use cases not covered by our 12 classical
 *  adapters today. */
export type DataType =
  | 'boolean'
  | 'integer'   // int32
  | 'long'      // int64
  | 'float'     // float32
  | 'double'    // float64
  | 'string'
  | 'binary'
  | 'datetime';

export const DATA_TYPES: readonly DataType[] = [
  'boolean', 'integer', 'long', 'float', 'double', 'string', 'binary', 'datetime',
] as const;

/** ColSpec from mlflow/types/schema.py:596-648. `optional` is the
 *  inverse of MLflow's `required` — defaults to false (i.e. required).
 *
 *  `type` is typed as `string` (not the strict DataType union) because:
 *    1. The run→registry signature path (lib/ml/registry/signature.ts)
 *       carries a legacy `'category'` value that predates DataType.
 *    2. MLflow itself stores type as a string in the JSON layer and
 *       validates on read; we mirror that contract.
 *  The DataType union above is the canonical vocabulary for any new
 *  value produced today (Python validator stamps these). */
export interface ModelSignatureField {
  name: string;
  type: string;
  optional?: boolean;
  /** Legacy alias — pre-Tier-2 we exposed `nullable`. Keep the
   *  readable getter for back-compat; new code should use `optional`. */
  nullable?: boolean;
}

export interface ModelSignature {
  inputs: ModelSignatureField[];
  outputs: ModelSignatureField[];
}

export interface RegisteredModel {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Creation surface: 'notebook' (POST /api/ml/models, the notebook
   *  panel's Add menu) vs 'studio' (training runs, SDK publish, and any
   *  other creator — the column default). Drives the notebook ML panel's
   *  origin filter; Studio lists all origins. */
  createdFrom: 'notebook' | 'studio';
}

export type ModelVersionSourceType = 'external' | 'upload';

/** Serving mode for source_type='external' versions; NULL for upload.
 *    'proxy'  — declarative: Node proxies directly to external_config.url.
 *    'runner' — executable: an ExternalAdapter (.py) runs in the ml-runner
 *               and its outbound calls are mediated by POST /api/ml/egress.
 *  Enforced by version_external_mode_consistency CHECK in
 *  20261111_ml_external_mode.sql. */
export type ModelVersionExternalMode = 'proxy' | 'runner';

export type ExternalAuthType = 'none' | 'bearer' | 'basic';

/** External endpoint configuration for source_type='external' versions.
 *  Loose schema during MVP; tighten when the form/serving stabilise.
 *  `authToken` is stored as-is in the JSONB column (encrypted-at-rest
 *  by Supabase); move to a secrets table before production traffic. */
export interface ExternalConfig {
  url: string;
  method?: 'POST' | 'GET';
  headers?: Record<string, string>;
  authType?: ExternalAuthType;
  authToken?: string;
}

export interface ModelVersion {
  id: string;
  modelId: string;
  version: number;
  runId: string | null;
  /** `null` for source_type='external' (no bytes to point at). */
  artifactUri: string | null;
  artifactHash: string | null;
  sizeBytes: number | null;
  signature: ModelSignature;
  metrics: Record<string, number>;
  stage: ModelStage;
  status: ModelVersionStatus;
  failureReason: string | null;
  /** Adapter name in the runner registry (e.g. 'catboost_classifier').
   *  For run-derived versions this is null; serving falls back to
   *  `training_runs.config.algorithm` via COALESCE in the resolver.
   *  Always null for source_type='external'. */
  algorithm: string | null;
  /** XOR with externalConfig — see version_source_consistency CHECK
   *  in 20260825_ml_versions_external_source.sql. */
  sourceType: ModelVersionSourceType;
  /** Set only when sourceType='external'. */
  externalConfig: ExternalConfig | null;
  /** Serving mode for external versions: 'proxy' (Node proxies direct) or
   *  'runner' (executable adapter via the egress chokepoint). NULL for
   *  upload. */
  externalMode: ModelVersionExternalMode | null;
  /** Storage path (ml-models bucket) to the .py shipped via SDK publish
   *  for user-defined BaseAdapter subclasses (Approach A). NULL for
   *  versions backed by built-in runner algorithms. Both this and
   *  adapterClassName are NULL together or NOT NULL together — enforced
   *  by ml_model_versions_adapter_source_consistency CHECK constraint
   *  in 20260902_ml_adapter_source.sql. */
  adapterSourcePath: string | null;
  /** Class name within adapterSourcePath. The ml-runner resolves this
   *  symbol after exec()ing the source. */
  adapterClassName: string | null;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DeploymentState =
  | 'pending'
  | 'starting'
  | 'ready'
  | 'degraded'
  | 'disabled'
  | 'failed';

export const DEPLOYMENT_STATES: readonly DeploymentState[] = [
  'pending', 'starting', 'ready', 'degraded', 'disabled', 'failed',
] as const;

export type DeploymentHealthStatus = 'ok' | 'failed' | 'timeout';

/** Declarative resource declaration. NOT enforced by the single-runner
 *  serving today — stored on the alias row so the SDK/UI contract is
 *  preserved (cpu, memory, max_replicas) and so a future multi-runner
 *  scheduler can read it without a schema bump. */
export interface DeploymentResources {
  cpu?: number;
  memory?: string;
  min_replicas?: number;
  max_replicas?: number;
  require_gpu?: boolean;
}

export interface ModelAlias {
  id: string;
  modelId: string;
  alias: string;
  versionId: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Deployment state — populated by the migration's column default
   *  ('ready' for back-compat with pre-deploy-parity rows). The serving
   *  layer gates /predict on this. */
  deploymentState: DeploymentState;
  resources: DeploymentResources;
  lastHealthAt: string | null;
  lastHealthStatus: DeploymentHealthStatus | null;
  lastHealthError: string | null;
  disabledAt: string | null;
  disabledBy: string | null;
}

export interface StageTransition {
  id: string;
  versionId: string;
  fromStage: ModelStage;
  toStage: ModelStage;
  comment: string | null;
  performedBy: string | null;
  performedAt: string;
}

// ─────────────────────────────────────────────────────────────────────
// Tags — MLflow-style key/value metadata at model and version level.
// One entry per (parent, key). Empty value (null) is allowed so tags
// can act as flags (e.g. `framework=sklearn` vs just `experimental`).
// ─────────────────────────────────────────────────────────────────────

export type TagScope = 'model' | 'version';

export interface RegisteredModelTag {
  modelId: string;
  key: string;
  value: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelVersionTag {
  versionId: string;
  key: string;
  value: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Tag key validation — mirrors the CHECK constraint in
 *  20260824_ml_registry_tags.sql so client-side errors match server. */
export const TAG_KEY_REGEX = /^[A-Za-z0-9_.\-:/]+$/;
export const TAG_KEY_MAX_LENGTH = 250;
export const TAG_VALUE_MAX_LENGTH_MODEL   = 5000;
export const TAG_VALUE_MAX_LENGTH_VERSION = 65536;
