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
}

export type ModelVersionSourceType = 'upload' | 'external';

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
   *  For upload-derived versions, the validate-artifact worker stamps
   *  this from the detected joblib class FQN.
   *  Always null for source_type='external'. */
  algorithm: string | null;
  /** XOR with externalConfig — see version_source_consistency CHECK
   *  in 20260825_ml_versions_external_source.sql. */
  sourceType: ModelVersionSourceType;
  /** Set only when sourceType='external'. */
  externalConfig: ExternalConfig | null;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelAlias {
  id: string;
  modelId: string;
  alias: string;
  versionId: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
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
