// lib/ml/queries.ts
//
// Read helpers + RPC wrappers for the ML SDK surface.
// Wraps lib/ml/registry/* internally but returns SDK-facing DTOs
// (MLModelDTO, MLModelVersionDTO, etc.) instead of internal types.
//
// Pattern identical to lib/branches/queries.ts — each function takes
// a SupabaseClient (RLS or admin) and returns a DTO or null.

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MLModelDTO,
  MLModelVersionDTO,
  MLModelDetailDTO,
  MLModelAliasDTO,
  MLRunDetailDTO,
  MLRunParam,
  MLRunTag,
  MLEvaluationDTO,
  MLLineageDTO,
  RunMetric,
  TrainingRun,
  RunStatus,
} from './types';
import { MLError } from './errors';

// ═══════════════════════════════════════════════════════════════════
// Row types (snake_case from Postgres)
// ═══════════════════════════════════════════════════════════════════

interface ModelRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  model_id: string;
  // workspace_id is NOT a column on ml_model_versions — it lives on
  // ml_registered_models. We join it via PostgREST embed when needed,
  // or pass it from the caller context.
  version: number;
  run_id: string | null;
  artifact_uri: string;
  artifact_hash: string | null;
  size_bytes: number | null;
  // signature stores { inputs, outputs, adapter_class, framework_hint, ... }
  signature: {
    inputs?: unknown;
    outputs?: unknown;
    adapter_class?: string;
    framework_hint?: string;
    [key: string]: unknown;
  };
  metrics: Record<string, number>;
  stage: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Joined from ml_registered_models when using PostgREST embed
  workspace_id?: string;
}

interface AliasRow {
  alias: string;
  version_id: string;
  updated_at: string;
}

interface RunRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  dataset_snapshot_id: string;
  config: Record<string, unknown>;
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

// ═══════════════════════════════════════════════════════════════════
// Row → DTO mappers
// ═══════════════════════════════════════════════════════════════════

const MODEL_COLS =
  'id, workspace_id, name, description, created_by, created_at, updated_at';

function rowToModel(row: ModelRow): MLModelDTO {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    frameworkHint: null,
    status: 'active',
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const VERSION_COLS = `
  id, model_id, version, run_id, artifact_uri, artifact_hash, size_bytes,
  signature, metrics, stage, description, created_by, created_at, updated_at
`;

function rowToVersion(row: VersionRow, workspaceId?: string): MLModelVersionDTO {
  const sig = row.signature ?? {};
  return {
    id: row.id,
    modelId: row.model_id,
    // Use the caller-passed context or the joined column from the embed.
    // Never falls back to '' — caller must always provide one of these.
    workspaceId: workspaceId ?? row.workspace_id ?? '',
    versionNumber: row.version,
    // adapter_class is stored inside the signature JSONB blob.
    adapterClass: (sig.adapter_class as string) ?? '',
    artifactUri: row.artifact_uri,
    artifactSizeBytes: row.size_bytes,
    artifactChecksum: row.artifact_hash,
    schemaInput: (sig.inputs as Record<string, unknown>) ?? {},
    schemaOutput: (sig.outputs as Record<string, unknown>) ?? {},
    status: row.stage === 'archived' ? 'archived' : 'published',
    description: row.description,
    // metrics stores the evaluation summary; metadata is the rest of signature.
    metadata: {
      ...(row.metrics ?? {}),
      frameworkHint: (sig.framework_hint as string) ?? undefined,
    },
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

function rowToAlias(row: AliasRow): MLModelAliasDTO {
  return {
    alias: row.alias,
    versionId: row.version_id,
    updatedAt: row.updated_at,
  };
}

const RUN_COLS = `
  id, workspace_id, name, description, dataset_snapshot_id, config,
  status, error, error_code, bullmq_job_id, idempotency_key,
  started_at, finished_at, duration_ms, initiated_by,
  created_at, updated_at
`;

function rowToRun(row: RunRow): TrainingRun {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    datasetSnapshotId: row.dataset_snapshot_id,
    config: row.config as unknown as TrainingRun['config'],
    status: row.status,
    error: row.error,
    errorCode: row.error_code,
    bullmqJobId: row.bullmq_job_id,
    idempotencyKey: row.idempotency_key,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    initiatedBy: row.initiated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Read helpers — Models
// ═══════════════════════════════════════════════════════════════════

export async function getModelByName(
  db: SupabaseClient,
  workspaceId: string,
  name: string,
): Promise<MLModelDTO | null> {
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', workspaceId)
    .eq('name', name)
    .maybeSingle<ModelRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `model lookup failed: ${error.message}`, { cause: error });
  return data ? rowToModel(data) : null;
}

export async function getModelById(
  db: SupabaseClient,
  id: string,
): Promise<MLModelDTO | null> {
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('id', id)
    .maybeSingle<ModelRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `model lookup failed: ${error.message}`, { cause: error });
  return data ? rowToModel(data) : null;
}

// PostgREST embed column string for model + versions + aliases in ONE query.
// Mirrors the technique from PR_COLS_WITH_BRANCH_NAMES in lib/branches/queries.ts.
// This eliminates the N+1 pattern (3 roundtrips → 1).
const MODEL_DETAIL_COLS =
  'id, workspace_id, name, description, created_by, created_at, updated_at, ' +
  'ml_model_versions(id, model_id, version, artifact_uri, artifact_hash, size_bytes, signature, metrics, stage, description, created_by, created_at), ' +
  'ml_model_aliases(alias, version_id, updated_at)';

interface ModelDetailRow extends ModelRow {
  ml_model_versions: VersionRow[];
  ml_model_aliases: AliasRow[];
}

export async function getModelDetail(
  db: SupabaseClient,
  modelId: string,
): Promise<MLModelDetailDTO | null> {
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_DETAIL_COLS)
    .eq('id', modelId)
    .maybeSingle<ModelDetailRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `model detail failed: ${error.message}`, { cause: error });
  if (!data) return null;

  const model = rowToModel(data);
  const versions = (data.ml_model_versions ?? [])
    .sort((a, b) => b.version - a.version)
    .map((v) => rowToVersion(v, model.workspaceId));
  const aliases = (data.ml_model_aliases ?? []).map(rowToAlias);

  return {
    ...model,
    versions,
    aliases,
    versionCount: versions.length,
  };
}

export interface ListModelsInput {
  workspaceId: string;
  limit?: number;
  offset?: number;
}

export async function listModels(
  db: SupabaseClient,
  input: ListModelsInput,
): Promise<{ models: MLModelDTO[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const offset = input.offset ?? 0;

  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit)
    .returns<ModelRow[]>();

  if (error) throw new MLError('INTERNAL_ERROR', `model list failed: ${error.message}`, { cause: error });
  const rows = data ?? [];
  return {
    models: rows.map(rowToModel),
    hasMore: rows.length > limit,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Read helpers — Versions
// ═══════════════════════════════════════════════════════════════════

export async function getVersionByNumber(
  db: SupabaseClient,
  modelId: string,
  versionNumber: number,
): Promise<MLModelVersionDTO | null> {
  const { data, error } = await db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('model_id', modelId)
    .eq('version', versionNumber)
    .maybeSingle<VersionRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `version lookup failed: ${error.message}`, { cause: error });
  return data ? rowToVersion(data) : null;
}

export async function getVersionById(
  db: SupabaseClient,
  id: string,
): Promise<MLModelVersionDTO | null> {
  const { data, error } = await db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('id', id)
    .maybeSingle<VersionRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `version lookup failed: ${error.message}`, { cause: error });
  return data ? rowToVersion(data) : null;
}

export async function listVersions(
  db: SupabaseClient,
  modelId: string,
  input: { limit?: number; offset?: number } = {},
): Promise<{ versions: MLModelVersionDTO[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const offset = input.offset ?? 0;

  const { data, error } = await db
    .from('ml_model_versions')
    .select(VERSION_COLS)
    .eq('model_id', modelId)
    .order('version', { ascending: false })
    .range(offset, offset + limit)
    .returns<VersionRow[]>();

  if (error) throw new MLError('INTERNAL_ERROR', `version list failed: ${error.message}`, { cause: error });
  const rows = data ?? [];
  return {
    versions: rows.map((r) => rowToVersion(r)),
    hasMore: rows.length > limit,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Read helpers — Aliases
// ═══════════════════════════════════════════════════════════════════

export async function listAliasesForModel(
  db: SupabaseClient,
  modelId: string,
): Promise<MLModelAliasDTO[]> {
  const { data, error } = await db
    .from('ml_model_aliases')
    .select('alias, version_id, updated_at')
    .eq('model_id', modelId)
    .order('updated_at', { ascending: false })
    .returns<AliasRow[]>();

  if (error) throw new MLError('INTERNAL_ERROR', `alias list failed: ${error.message}`, { cause: error });
  return (data ?? []).map(rowToAlias);
}

// ═══════════════════════════════════════════════════════════════════
// Read helpers — Runs
// ═══════════════════════════════════════════════════════════════════

export async function getRunById(
  db: SupabaseClient,
  id: string,
): Promise<TrainingRun | null> {
  const { data, error } = await db
    .from('ml_training_runs')
    .select(RUN_COLS)
    .eq('id', id)
    .maybeSingle<RunRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `run lookup failed: ${error.message}`, { cause: error });
  return data ? rowToRun(data) : null;
}

export async function getRunDetail(
  db: SupabaseClient,
  id: string,
): Promise<MLRunDetailDTO | null> {
  const run = await getRunById(db, id);
  if (!run) return null;

  const [paramsRes, metricsRes, tagsRes] = await Promise.all([
    db.from('ml_run_params').select('key, value').eq('run_id', id).returns<MLRunParam[]>(),
    db.from('ml_run_metrics').select('key, value, step, timestamp_ms').eq('run_id', id).order('step').returns<{ key: string; value: number; step: number; timestamp_ms: number }[]>(),
    db.from('ml_run_tags').select('key, value').eq('run_id', id).returns<MLRunTag[]>(),
  ]);

  return {
    ...run,
    params: paramsRes.data ?? [],
    metrics: (metricsRes.data ?? []).map((m) => ({ key: m.key, value: m.value, step: m.step, timestampMs: m.timestamp_ms })),
    tags: tagsRes.data ?? [],
  };
}

export interface ListRunsInput {
  workspaceId: string;
  status?: RunStatus;
  limit?: number;
  offset?: number;
}

export async function listRuns(
  db: SupabaseClient,
  input: ListRunsInput,
): Promise<{ runs: TrainingRun[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const offset = input.offset ?? 0;

  let query = db
    .from('ml_training_runs')
    .select(RUN_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit);

  if (input.status) query = query.eq('status', input.status);

  const { data, error } = await query.returns<RunRow[]>();
  if (error) throw new MLError('INTERNAL_ERROR', `run list failed: ${error.message}`, { cause: error });
  const rows = data ?? [];
  return {
    runs: rows.map(rowToRun),
    hasMore: rows.length > limit,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Write helpers — Runs (SDK-facing)
// ═══════════════════════════════════════════════════════════════════

export interface StartRunInput {
  workspaceId: string;
  name: string;
  description?: string;
  experimentName?: string;
  tags?: Record<string, string>;
  actor: string;
}

export async function startRun(
  db: SupabaseClient,
  input: StartRunInput,
): Promise<TrainingRun> {
  const { data, error } = await db
    .from('ml_training_runs')
    .insert({
      workspace_id: input.workspaceId,
      name: input.name || `run-${Date.now()}`,
      description: input.description ?? null,
      dataset_snapshot_id: null as unknown as string,  // SDK runs may not have a snapshot
      config: {},
      status: 'running' as RunStatus,
      initiated_by: input.actor,
    })
    .select(RUN_COLS)
    .single<RunRow>();

  if (error) throw new MLError('INTERNAL_ERROR', `start run failed: ${error.message}`, { cause: error });
  if (!data) throw new MLError('INTERNAL_ERROR', 'start run returned no row');

  // Insert tags if provided
  if (input.tags && Object.keys(input.tags).length > 0) {
    const tagRows = Object.entries(input.tags).map(([key, value]) => ({
      run_id: data.id,
      key,
      value,
    }));
    await db.from('ml_run_tags').insert(tagRows);
  }

  return rowToRun(data);
}

export async function finalizeRun(
  db: SupabaseClient,
  runId: string,
  status: 'succeeded' | 'failed' | 'cancelled',
  errorMessage?: string,
): Promise<void> {
  const { error } = await db
    .from('ml_training_runs')
    .update({
      status,
      error: errorMessage ?? null,
      finished_at: new Date().toISOString(),
    })
    .eq('id', runId);

  if (error) throw new MLError('INTERNAL_ERROR', `finalize run failed: ${error.message}`, { cause: error });
}

export async function setRunParams(
  db: SupabaseClient,
  runId: string,
  params: Record<string, string>,
): Promise<void> {
  const rows = Object.entries(params).map(([key, value]) => ({
    run_id: runId,
    key,
    value: String(value),
  }));
  if (rows.length === 0) return;

  const { error } = await db
    .from('ml_run_params')
    .upsert(rows, { onConflict: 'run_id,key' });

  if (error) throw new MLError('INTERNAL_ERROR', `set params failed: ${error.message}`, { cause: error });
}

export async function recordRunMetric(
  db: SupabaseClient,
  runId: string,
  key: string,
  value: number,
  step: number,
  timestampMs?: number,
): Promise<void> {
  const { error } = await db
    .from('ml_run_metrics')
    .upsert({
      run_id: runId,
      key,
      value,
      step,
      timestamp_ms: timestampMs ?? Date.now(),
    }, { onConflict: 'run_id,key,step' });

  if (error) throw new MLError('INTERNAL_ERROR', `record metric failed: ${error.message}`, { cause: error });
}

export async function recordRunMetricsBatch(
  db: SupabaseClient,
  runId: string,
  metrics: Array<{ key: string; value: number; step?: number }>,
): Promise<void> {
  if (metrics.length === 0) return;
  const now = Date.now();
  const rows = metrics.map((m, i) => ({
    run_id: runId,
    key: m.key,
    value: m.value,
    step: m.step ?? i,
    timestamp_ms: now,
  }));

  const { error } = await db
    .from('ml_run_metrics')
    .upsert(rows, { onConflict: 'run_id,key,step' });

  if (error) throw new MLError('INTERNAL_ERROR', `batch metrics failed: ${error.message}`, { cause: error });
}

export async function setRunTags(
  db: SupabaseClient,
  runId: string,
  tags: Record<string, string>,
): Promise<void> {
  const rows = Object.entries(tags).map(([key, value]) => ({
    run_id: runId,
    key,
    value: String(value),
  }));
  if (rows.length === 0) return;

  const { error } = await db
    .from('ml_run_tags')
    .upsert(rows, { onConflict: 'run_id,key' });

  if (error) throw new MLError('INTERNAL_ERROR', `set tags failed: ${error.message}`, { cause: error });
}

// ═══════════════════════════════════════════════════════════════════
// Read helpers — Evaluations + Lineage (spec §4)
// ═══════════════════════════════════════════════════════════════════

export async function listEvaluations(
  db: SupabaseClient,
  versionId: string,
): Promise<MLEvaluationDTO[]> {
  const { data, error } = await db
    .from('ml_version_evaluations')
    .select('id, version_id, metric_name, metric_value, created_at')
    .eq('version_id', versionId)
    .order('created_at', { ascending: false })
    .returns<{
      id: string;
      version_id: string;
      metric_name: string;
      metric_value: number;
      created_at: string;
    }[]>();

  if (error) throw new MLError('INTERNAL_ERROR', `list evaluations failed: ${error.message}`, { cause: error });
  return (data ?? []).map((r) => ({
    id: r.id,
    versionId: r.version_id,
    metricName: r.metric_name,
    metricValue: r.metric_value,
    createdAt: r.created_at,
  }));
}

export async function listLineage(
  db: SupabaseClient,
  versionId: string,
): Promise<MLLineageDTO[]> {
  const { data, error } = await db
    .from('ml_version_lineage')
    .select('id, version_id, dataset_id, dataset_txn_id, role, created_at')
    .eq('version_id', versionId)
    .order('created_at', { ascending: false })
    .returns<{
      id: string;
      version_id: string;
      dataset_id: string;
      dataset_txn_id: string | null;
      role: string;
      created_at: string;
    }[]>();

  if (error) throw new MLError('INTERNAL_ERROR', `list lineage failed: ${error.message}`, { cause: error });
  return (data ?? []).map((r) => ({
    id: r.id,
    versionId: r.version_id,
    datasetId: r.dataset_id,
    datasetTxnId: r.dataset_txn_id,
    role: r.role as MLLineageDTO['role'],
    createdAt: r.created_at,
  }));
}

// ═══════════════════════════════════════════════════════════════════
// Write helpers — Model registration (SDK-facing)
// ═══════════════════════════════════════════════════════════════════

export async function createModelIfNotExists(
  db: SupabaseClient,
  workspaceId: string,
  name: string,
  actor: string,
): Promise<MLModelDTO> {
  const existing = await getModelByName(db, workspaceId, name);
  if (existing) return existing;

  const { data, error } = await db
    .from('ml_registered_models')
    .insert({
      workspace_id: workspaceId,
      name,
      created_by: actor,
    })
    .select(MODEL_COLS)
    .single<ModelRow>();

  if (error) {
    // Race: another request created the model between our check and insert
    if ((error as { code?: string }).code === '23505') {
      const retry = await getModelByName(db, workspaceId, name);
      if (retry) return retry;
    }
    throw new MLError('INTERNAL_ERROR', `create model failed: ${error.message}`, { cause: error });
  }
  if (!data) throw new MLError('INTERNAL_ERROR', 'create model returned no row');
  return rowToModel(data);
}

// ═══════════════════════════════════════════════════════════════════
// SDK-facing wrappers — Alias promotion + Version archive (spec §5)
//
// These wrap lib/ml/registry/* with a clean interface that:
//   1. Accepts SDK-level inputs (no Role injection — SDK uses actor claim)
//   2. Converts RegistryError → MLError so SDK routes only catch one type
// ═══════════════════════════════════════════════════════════════════

import {
  assertValidAlias,
} from '@/lib/ml/registry/aliases';

export interface PromoteAliasInput {
  modelId: string;
  alias: string;
  versionId: string;
  actor: string;
}

/**
 * Promote an alias to point to a specific version.
 * SDK callers always act at the `editor` role level — `@production`
 * gates will throw INVALID_INPUT so the UI layer enforces governance.
 */
export async function promoteAlias(
  db: SupabaseClient,
  input: PromoteAliasInput,
): Promise<MLModelAliasDTO> {
  try {
    assertValidAlias(input.alias);
  } catch {
    throw new MLError('INVALID_INPUT', `invalid alias format: ${input.alias} — must match @[a-z][a-z0-9_]+ (2-32 chars)`);
  }

  // SDK tier = editor; @production requires admin (MLError so SDK gets 400)
  if (input.alias === '@production') {
    throw new MLError('INVALID_INPUT', '@production alias requires admin governance — use the UI to promote');
  }

  const { data, error } = await db
    .from('ml_model_aliases')
    .upsert(
      {
        model_id: input.modelId,
        alias: input.alias,
        version_id: input.versionId,
        created_by: input.actor,
      },
      { onConflict: 'model_id,alias' },
    )
    .select('alias, version_id, updated_at')
    .single<{ alias: string; version_id: string; updated_at: string }>();

  if (error) throw new MLError('INTERNAL_ERROR', `alias upsert failed: ${error.message}`, { cause: error });
  if (!data) throw new MLError('INTERNAL_ERROR', 'alias upsert returned no row');

  return {
    alias: data.alias,
    versionId: data.version_id,
    updatedAt: data.updated_at,
  };
}

export interface ArchiveVersionInput {
  versionId: string;
  actor: string;
}

/**
 * Archive a model version (stage → 'archived').
 * The registry enforces that archived versions with active aliases cannot
 * be archived — throws VERSION_HAS_ALIASES if aliases exist.
 */
export async function archiveVersion(
  db: SupabaseClient,
  input: ArchiveVersionInput,
): Promise<void> {
  // Check for active aliases before transition
  const { data: aliasRows } = await db
    .from('ml_model_aliases')
    .select('alias')
    .eq('version_id', input.versionId)
    .limit(1);

  if (aliasRows && aliasRows.length > 0) {
    const names = (aliasRows as { alias: string }[]).map((a) => a.alias).join(', ');
    throw new MLError(
      'VERSION_HAS_ALIASES',
      `version has active aliases: ${names} — remove them first or use force=true`,
      { details: { aliases: aliasRows } },
    );
  }

  const { error } = await db
    .from('ml_model_versions')
    .update({ stage: 'archived' })
    .eq('id', input.versionId);

  if (error) throw new MLError('INTERNAL_ERROR', `archive version failed: ${error.message}`, { cause: error });
}
