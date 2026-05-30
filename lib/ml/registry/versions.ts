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
  ModelVersionExternalMode,
  ModelVersionSourceType,
  ModelVersionStatus,
} from './types';
import {
  RegistryError,
  VersionNotFoundError,
  VersionRaceExhaustedError,
} from './errors';
import {
  type EncryptedAuthToken,
  decryptAuthToken,
  encryptAuthToken,
  isEncryptedAuthToken,
} from './external-secrets';

const VERSION_COLS = `
  id, model_id, version, run_id, artifact_uri, artifact_hash, size_bytes,
  signature, metrics, stage, status, failure_reason, algorithm,
  source_type, external_config, external_mode,
  adapter_source_path, adapter_class_name,
  description,
  created_by, created_at, updated_at
`;

/** Shape of `external_config` as actually persisted in the JSONB
 *  column. The `authToken` field is heterogeneous on read:
 *    - `EncryptedAuthToken` for rows written post-EH-1.1
 *    - `string` for legacy pre-EH-1.1 rows (until the backfill catches up)
 *    - `undefined` when no auth is configured
 *  Never escapes this module — `rowToVersion*` translates to the
 *  domain `ExternalConfig` shape (plaintext or redacted). */
interface StoredExternalConfig {
  url: string;
  method?: 'POST' | 'GET';
  headers?: Record<string, string>;
  authType?: ExternalConfig['authType'];
  authToken?: EncryptedAuthToken | string;
}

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
  external_config: StoredExternalConfig | null;
  external_mode: ModelVersionExternalMode | null;
  adapter_source_path: string | null;
  adapter_class_name: string | null;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}


/** Default-redacting translation. The auth token field is dropped
 *  unconditionally — UI / observability / health / listing endpoints
 *  must never see the plaintext, even via this side channel. The
 *  `authType` field is preserved so consumers can render "Bearer auth
 *  is configured" labels without touching the secret. */
function rowToVersion(row: VersionRow): ModelVersion {
  return rowToVersionInternal(row, /*withSecrets*/ false);
}


/** Translation that decrypts the auth token. ONLY for the predict
 *  proxy — every other read path must use `rowToVersion`. Exposed via
 *  `getVersionByIdForServing` / `getVersionByNumberForServing`. */
function rowToVersionWithSecrets(row: VersionRow): ModelVersion {
  return rowToVersionInternal(row, /*withSecrets*/ true);
}


function rowToVersionInternal(row: VersionRow, withSecrets: boolean): ModelVersion {
  const externalConfig = row.external_config
    ? toExternalConfig(row.external_config, withSecrets)
    : null;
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
    externalConfig,
    externalMode: row.external_mode ?? null,
    adapterSourcePath: row.adapter_source_path,
    adapterClassName: row.adapter_class_name,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}


/** Translate the DB-shape external_config into the domain ExternalConfig.
 *  Drops or decrypts `authToken` depending on `withSecrets`. */
function toExternalConfig(
  stored: StoredExternalConfig,
  withSecrets: boolean,
): ExternalConfig {
  const out: ExternalConfig = {
    url: stored.url,
    ...(stored.method !== undefined ? { method: stored.method } : {}),
    ...(stored.authType !== undefined ? { authType: stored.authType } : {}),
    ...(stored.headers !== undefined ? { headers: stored.headers } : {}),
  };
  if (!withSecrets) return out;
  if (stored.authToken === undefined) return out;
  // Serving path — surface the plaintext. decryptAuthToken handles
  // both envelope and legacy plaintext inputs, so this works during
  // the backfill window.
  out.authToken = decryptAuthToken(stored.authToken);
  return out;
}


/** Encrypt the auth token before persisting. Idempotent: an already-
 *  encrypted envelope is passed through unchanged. Used by every
 *  registry write path that accepts an `ExternalConfig`. */
function toStoredExternalConfig(
  cfg: ExternalConfig | null | undefined,
): StoredExternalConfig | null {
  if (!cfg) return null;
  const { authToken, ...rest } = cfg;
  if (authToken === undefined || authToken === null || authToken === '') {
    return rest;
  }
  // Caller may have already produced an envelope (shouldn't, but be
  // defensive — re-encryption would yield a v=1-wrapped-v=1 mess).
  if (isEncryptedAuthToken(authToken as unknown)) {
    return { ...rest, authToken: authToken as unknown as EncryptedAuthToken };
  }
  return { ...rest, authToken: encryptAuthToken(authToken) };
}

export interface RegisterVersionInput {
  modelId: string;
  runId?: string | null;
  /** Must be `null` when sourceType='external' (enforced by the
   *  version_source_consistency CHECK constraint in 20260825). */
  artifactUri: string | null;
  artifactHash?: string | null;
  sizeBytes?: number | null;
  signature?: ModelSignature;
  metrics?: Record<string, number>;
  description?: string;
  createdBy?: string;
  /** Optional initial status. Defaults to `'ready'` so the run-derived
   *  registry path (which writes fully-validated rows) keeps its
   *  semantics. */
  status?: ModelVersionStatus;
  /** Defaults to 'upload' (the artifact path). External callers must
   *  pass 'external' explicitly. */
  sourceType?: ModelVersionSourceType;
  /** Required when sourceType='external', null otherwise. */
  externalConfig?: ExternalConfig | null;
  /** Serving mode for external versions. Defaults to 'proxy' when
   *  sourceType='external' and omitted; must be 'runner' for executable
   *  adapters (adapter source set). NULL for upload. */
  externalMode?: ModelVersionExternalMode | null;
  /** Approach A — Phase 1. Both adapterSourcePath and adapterClassName
   *  are set together or omitted together (DB CHECK enforces this).
   *  When set, the ml-runner exec's the source on load and instantiates
   *  the class instead of dispatching through its built-in adapter
   *  registry. */
  adapterSourcePath?: string | null;
  adapterClassName?: string | null;
  /** Built-in algorithm key (one of SupportedAlgorithm). When set, the
   *  deploy + predict path resolves the serving adapter via the runner's
   *  ALGORITHMS registry instead of looking it up from the source run's
   *  config blob. Mutually exclusive with adapterSourcePath. */
  algorithm?: string | null;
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
  // Both-or-neither validation matches the DB CHECK constraint added
  // in 20260902_ml_adapter_source.sql. Fail fast here so callers get a
  // clear RegistryError instead of a generic 23514.
  const hasSource = !!input.adapterSourcePath;
  const hasClass = !!input.adapterClassName;
  if (hasSource !== hasClass) {
    throw new RegistryError(
      'ADAPTER_SOURCE_INVALID',
      'adapterSourcePath and adapterClassName must be set together or both omitted',
    );
  }

  const sourceType = (input.sourceType ?? 'upload') as ModelVersionSourceType;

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
      source_type: sourceType,
      external_config: toStoredExternalConfig(input.externalConfig),
      external_mode: input.externalMode ?? (sourceType === 'external' ? 'proxy' : null),
      adapter_source_path: input.adapterSourcePath ?? null,
      adapter_class_name: input.adapterClassName ?? null,
      algorithm: input.algorithm ?? null,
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
  /** When true, only return rows whose `adapter_class_name` is populated
   *  — the marker for the notebook-publish flow. Hides residue from the
   *  retired artifact-from-training-run paradigm (registerVersionFromRun
   *  used to insert rows with null adapter_class_name + a run_id, which
   *  the new serving stack can't execute anyway since it dispatches
   *  through the adapter class). The API endpoint defaults to true. */
  requireAdapterClass?: boolean;
}

// ─────────────────────────────────────────────────────────────────────
// Serving-only reads — decrypt the auth token instead of redacting it.
// Reserved for the predict proxy + future "test connection" affordance.
// Every other read path MUST use `getVersionById` / `getVersionByNumber`,
// which return redacted external_config (authToken stripped).
// ─────────────────────────────────────────────────────────────────────


/** Same as `getVersionById` but returns `external_config.authToken`
 *  in plaintext. ONLY for the predict proxy. */
export async function getVersionByIdForServing(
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
  return rowToVersionWithSecrets(data);
}


/** Same as `getVersionByNumber` but returns `external_config.authToken`
 *  in plaintext. ONLY for the predict proxy. */
export async function getVersionByNumberForServing(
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
  return rowToVersionWithSecrets(data);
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
  if (input.requireAdapterClass) {
    // A version is serveable when ANY of:
    //   • adapter_class_name is set (user-shipped adapter, Approach A)
    //   • algorithm is set (built-in adapter resolved via the runner's
    //     ALGORITHMS registry — the path the wizard / Node Trainer uses)
    //   • source_type='external' (the predict proxy routes the request
    //     to the user-hosted endpoint described in external_config;
    //     neither adapter_class nor algorithm applies)
    // Filtering by adapter_class_name alone would hide algorithm-based
    // and external rows from the list, which then breaks
    // `latestVersion` resolution downstream (Live deployment, version
    // selector). The OR predicate keeps all three serveable paths visible.
    query = query.or(
      'adapter_class_name.not.is.null,algorithm.not.is.null,source_type.eq.external',
    );
  }

  const { data, error } = await query.returns<VersionRow[]>();
  if (error) throw new RegistryError('VERSION_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToVersion);
}

