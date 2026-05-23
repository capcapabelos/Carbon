// lib/ml/registry/versions.ts
//
// Versions roll under a registered model. Monotonic numbering with
// retry on UNIQUE collision: read MAX(version), insert MAX+1, retry on
// 23505. PostgreSQL holds no advisory lock here — race tolerance is
// the contract.
//
// PR5.1 keeps storage handling out of scope: callers pass `artifactUri`
// already pointing at the registry-owned bucket path (or, in tests, a
// stub URI). PR5.2 adds the run→registry copy and signature inference.

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ExternalConfig,
  ModelSignature,
  ModelStage,
  ModelVersion,
  ModelVersionSourceType,
  ModelVersionStatus,
} from './types';
import {
  RegistryError,
  VersionNotFoundError,
  VersionRaceExhaustedError,
} from './errors';

const VERSION_COLS = `
  id, model_id, version, run_id, artifact_uri, artifact_hash, size_bytes,
  signature, metrics, stage, status, failure_reason, algorithm,
  source_type, external_config, description,
  created_by, created_at, updated_at
`;

interface VersionRow {
  id: string;
  model_id: string;
  version: number;
  run_id: string | null;
  artifact_uri: string | null;
  artifact_hash: string | null;
  size_bytes: number | null;
  signature: ModelSignature;
  metrics: Record<string, number>;
  stage: ModelStage;
  status: ModelVersionStatus;
  failure_reason: string | null;
  algorithm: string | null;
  source_type: ModelVersionSourceType;
  external_config: ExternalConfig | null;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function rowToVersion(row: VersionRow): ModelVersion {
  return {
    id: row.id,
    modelId: row.model_id,
    version: row.version,
    runId: row.run_id,
    artifactUri: row.artifact_uri,
    artifactHash: row.artifact_hash,
    sizeBytes: row.size_bytes,
    signature: row.signature ?? { inputs: [], outputs: [] },
    metrics: row.metrics ?? {},
    stage: row.stage,
    status: row.status ?? 'ready',
    failureReason: row.failure_reason,
    algorithm: row.algorithm,
    sourceType: row.source_type ?? 'upload',
    externalConfig: row.external_config,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface RegisterVersionInput {
  modelId: string;
  runId?: string | null;
  /** Required when sourceType='upload' (or undefined → defaults to upload).
   *  Must be `null` when sourceType='external' (enforced by the
   *  version_source_consistency CHECK constraint in 20260825). */
  artifactUri: string | null;
  artifactHash?: string | null;
  sizeBytes?: number | null;
  signature?: ModelSignature;
  metrics?: Record<string, number>;
  description?: string;
  createdBy?: string;
  /** Optional initial status. Defaults to `'ready'` so the existing
   *  run→registry path (which writes fully-validated rows) keeps its
   *  semantics. The upload flow passes `'uploading'`. */
  status?: ModelVersionStatus;
  /** Defaults to 'upload' to preserve the run-derived + upload paths. */
  sourceType?: ModelVersionSourceType;
  /** Required when sourceType='external', null otherwise. */
  externalConfig?: ExternalConfig | null;
}

export const MAX_VERSION_RACE_ATTEMPTS = 5;

/**
 * 23505 = PostgreSQL UNIQUE violation; PostgREST surfaces it on the
 * error.code field. Used by callers to decide whether to retry the
 * race-prone parts of version registration.
 */
export function isUniqueViolation(error: unknown): boolean {
  return !!error && (error as { code?: string }).code === '23505';
}

export async function nextVersionNumber(
  db: SupabaseClient,
  modelId: string,
): Promise<number> {
  const { data, error } = await db
    .from('ml_model_versions')
    .select('version')
    .eq('model_id', modelId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle<{ version: number }>();

  if (error) throw new RegistryError('VERSION_LOOKUP_FAILED', error.message, error);
  return (data?.version ?? 0) + 1;
}

export interface RegisterVersionWithNumberInput extends RegisterVersionInput {
  version: number;
}

/**
 * Single-shot insert with an explicit version number. Returns
 * `{ ok: true, version }` on success and `{ ok: false, conflict: true }`
 * when PostgreSQL signals a UNIQUE collision so the caller can decide
 * how to retry (e.g. re-pick the version number AND re-do an artifact
 * copy). Other DB errors are thrown as RegistryError.
 */
export async function registerVersionWithNumber(
  db: SupabaseClient,
  input: RegisterVersionWithNumberInput,
): Promise<
  | { ok: true; version: ModelVersion }
  | { ok: false; conflict: true }
> {
  const { data, error } = await db
    .from('ml_model_versions')
    .insert({
      model_id: input.modelId,
      version: input.version,
      run_id: input.runId ?? null,
      artifact_uri: input.artifactUri,
      artifact_hash: input.artifactHash ?? null,
      size_bytes: input.sizeBytes ?? null,
      signature: input.signature ?? { inputs: [], outputs: [] },
      metrics: input.metrics ?? {},
      stage: 'none' as ModelStage,
      status: (input.status ?? 'ready') as ModelVersionStatus,
      source_type: (input.sourceType ?? 'upload') as ModelVersionSourceType,
      external_config: input.externalConfig ?? null,
      description: input.description ?? null,
      created_by: input.createdBy ?? null,
    })
    .select(VERSION_COLS)
    .single<VersionRow>();

  if (!error && data) return { ok: true, version: rowToVersion(data) };
  if (isUniqueViolation(error)) return { ok: false, conflict: true };

  throw new RegistryError(
    'VERSION_INSERT_FAILED',
    error?.message ?? 'no row returned',
    error,
  );
}

/**
 * Insert a new version row with a monotonically increasing version
 * number. Retries on UNIQUE (model_id, version) collisions caused by
 * concurrent registrations.
 *
 * Used by callers that don't need to coordinate side effects (artifact
 * copy, etc.) with the version number. The from-run orchestrator drives
 * `nextVersionNumber` + `registerVersionWithNumber` directly so it can
 * point a fresh artifact copy at each retry.
 */
export async function registerVersion(
  db: SupabaseClient,
  input: RegisterVersionInput,
): Promise<ModelVersion> {
  for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
    const version = await nextVersionNumber(db, input.modelId);
    const result = await registerVersionWithNumber(db, { ...input, version });
    if (result.ok) return result.version;
  }
  throw new VersionRaceExhaustedError(input.modelId, MAX_VERSION_RACE_ATTEMPTS);
}

export async function getVersionById(
  db: SupabaseClient,
  versionId: string,
): Promise<ModelVersion> {
  const { data, error } = await db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('id', versionId)
    .maybeSingle<VersionRow>();

  if (error) throw new RegistryError('VERSION_LOOKUP_FAILED', error.message, error);
  if (!data) throw new VersionNotFoundError(`id=${versionId}`);
  return rowToVersion(data);
}

export async function getVersionByNumber(
  db: SupabaseClient,
  modelId: string,
  version: number,
): Promise<ModelVersion> {
  const { data, error } = await db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('model_id', modelId)
    .eq('version', version)
    .maybeSingle<VersionRow>();

  if (error) throw new RegistryError('VERSION_LOOKUP_FAILED', error.message, error);
  if (!data) throw new VersionNotFoundError(`model=${modelId} version=${version}`);
  return rowToVersion(data);
}

export interface ListVersionsInput {
  modelId: string;
  stage?: ModelStage;
  limit?: number;
}

export async function listVersions(
  db: SupabaseClient,
  input: ListVersionsInput,
): Promise<ModelVersion[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);

  let query = db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('model_id', input.modelId)
    .order('version', { ascending: false })
    .limit(limit);

  if (input.stage) query = query.eq('stage', input.stage);

  const { data, error } = await query.returns<VersionRow[]>();
  if (error) throw new RegistryError('VERSION_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToVersion);
}

// ──────────────────────────────────────────────────────────────────
// Upload lifecycle transitions (see 20260822 migration)
// ──────────────────────────────────────────────────────────────────

export interface MarkValidatingInput {
  versionId: string;
  sizeBytes: number;
  /** Optional at commit time — the validation worker computes and
   *  stamps it once it downloads the bytes for the smoke test. */
  artifactHash?: string;
}

/** Called from upload-commit after the staged blob has been moved into
 *  ml-models. Atomically flips uploading → validating and stamps size
 *  (and hash, if available). */
export async function markVersionValidating(
  db: SupabaseClient,
  input: MarkValidatingInput,
): Promise<ModelVersion> {
  const patch: Record<string, unknown> = {
    status: 'validating' as ModelVersionStatus,
    size_bytes: input.sizeBytes,
  };
  if (input.artifactHash) patch.artifact_hash = input.artifactHash;

  const { data, error } = await db
    .from('ml_model_versions')
    .update(patch)
    .eq('id', input.versionId)
    .eq('status', 'uploading')   // guard against double-commit
    .select(VERSION_COLS)
    .maybeSingle<VersionRow>();

  if (error) throw new RegistryError('VERSION_UPDATE_FAILED', error.message, error);
  if (!data) throw new VersionNotFoundError(`id=${input.versionId} (or not in 'uploading')`);
  return rowToVersion(data);
}

export interface MarkReadyInput {
  versionId: string;
  /** SHA256 the validation worker measured streaming the bytes. */
  artifactHash?: string;
  signature?: ModelSignature;
  /** Algorithm name in the runner registry (e.g. 'catboost_classifier').
   *  Stamped by the validation worker after detecting the joblib class. */
  algorithm?: string;
}

/** Validation worker success path. Lifts validating → ready and
 *  records the hash + algorithm + optional signature the smoke-test
 *  produced. */
export async function markVersionReady(
  db: SupabaseClient,
  input: MarkReadyInput,
): Promise<ModelVersion> {
  const patch: Record<string, unknown> = {
    status: 'ready' as ModelVersionStatus,
    failure_reason: null,
  };
  if (input.artifactHash) patch.artifact_hash = input.artifactHash;
  if (input.signature) patch.signature = input.signature;
  if (input.algorithm) patch.algorithm = input.algorithm;

  const { data, error } = await db
    .from('ml_model_versions')
    .update(patch)
    .eq('id', input.versionId)
    .eq('status', 'validating')
    .select(VERSION_COLS)
    .maybeSingle<VersionRow>();

  if (error) throw new RegistryError('VERSION_UPDATE_FAILED', error.message, error);
  if (!data) throw new VersionNotFoundError(`id=${input.versionId} (or not in 'validating')`);
  return rowToVersion(data);
}

// ──────────────────────────────────────────────────────────────────
// External-source version creation (Phase 7)
// ──────────────────────────────────────────────────────────────────

export interface RegisterExternalVersionInput {
  modelId: string;
  externalConfig: ExternalConfig;
  description?: string;
  createdBy?: string;
}

/** Create a new version backed by an external HTTP endpoint instead of
 *  a stored artifact. Allocates a monotonically increasing version
 *  number (same retry-on-collision pattern as the upload path), sets
 *  source_type='external', artifact_uri=null, and lands the row in
 *  status='validating' so the external-validate worker can ping the
 *  endpoint before flipping to 'ready' or 'failed'.
 *
 *  The validator runs separately; this function only persists the
 *  intent. Returns the inserted row including version_id which the
 *  caller hands to BullMQ. */
export async function registerExternalVersion(
  db: SupabaseClient,
  input: RegisterExternalVersionInput,
): Promise<ModelVersion> {
  if (!input.externalConfig?.url) {
    throw new RegistryError(
      'EXTERNAL_CONFIG_INVALID',
      'externalConfig.url is required',
    );
  }

  for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
    const version = await nextVersionNumber(db, input.modelId);
    const result = await registerVersionWithNumber(db, {
      modelId: input.modelId,
      version,
      runId: null,
      artifactUri: null,
      sourceType: 'external',
      externalConfig: input.externalConfig,
      status: 'validating',
      description: input.description,
      createdBy: input.createdBy,
    });
    if (result.ok) return result.version;
    // 23505 collision — re-pick. Cheap retry, no side effects to undo.
  }

  throw new VersionRaceExhaustedError(input.modelId, MAX_VERSION_RACE_ATTEMPTS);
}


export interface MarkFailedInput {
  versionId: string;
  reason: string;
}

/** Validation worker failure path. Lifts uploading|validating → failed
 *  with a short human-readable reason. The artifact bytes stay around
 *  for forensics; a later GC pass evicts them. */
export async function markVersionFailed(
  db: SupabaseClient,
  input: MarkFailedInput,
): Promise<ModelVersion> {
  const { data, error } = await db
    .from('ml_model_versions')
    .update({
      status: 'failed' as ModelVersionStatus,
      failure_reason: input.reason.slice(0, 1000),
    })
    .eq('id', input.versionId)
    .in('status', ['uploading', 'validating'])
    .select(VERSION_COLS)
    .maybeSingle<VersionRow>();

  if (error) throw new RegistryError('VERSION_UPDATE_FAILED', error.message, error);
  if (!data) throw new VersionNotFoundError(`id=${input.versionId} (or already terminal)`);
  return rowToVersion(data);
}
