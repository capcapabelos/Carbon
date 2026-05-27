// lib/ml/configurations.ts
//
// CRUD on ml_model_configurations. Each row is an immutable snapshot of
// a model's training configuration. The wizard's Save creates a new
// row; runs reference the latest row via ml_training_runs.configuration_id.
//
// Versions are monotonic per model. Concurrent inserts race on the
// UNIQUE (model_id, version) index — we retry once on 23505 so the
// next caller bumps cleanly.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  TrainV2ConfigSchema,
  type TrainV2Config,
} from '@/lib/ml/contracts/train-v2';
import {
  createModel,
  getModelByName,
  ModelNameTakenError,
  ModelNotFoundError,
  type RegisteredModel,
} from '@/lib/ml/registry';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Resolve `idOrName` to an `ml_registered_models` row.
 *
 * Two model paradigms coexist in the codebase:
 *   - `ml_registered_models` — canonical ML registry (this is what the
 *     versions / aliases / configurations endpoints use).
 *   - `project_files` rows with `fileType='training_run'` — the
 *     file-browser-anchored UI flow created by `CreateMLModelModal`.
 *
 * The studio passes the `project_files.id` as `model.id`. When that id
 * is hit and there's no matching ml_registered_models row, we lazily
 * create one with the same name (workspace-scoped). Subsequent calls
 * find the existing row via name + workspace.
 */
/**
 * Read-only variant of {@link resolveOrEnsureRegisteredModel}. Returns
 * `null` when no `ml_registered_models` row exists yet — the GET
 * configurations endpoint uses this so a list call doesn't mutate.
 */
export async function findRegisteredModelLoose(
  db: SupabaseClient,
  workspaceId: string,
  idOrName: string,
): Promise<RegisteredModel | null> {
  try {
    return await getModelByName(db, workspaceId, idOrName);
  } catch (err) {
    if (!(err instanceof ModelNotFoundError)) throw err;
  }
  if (!UUID_RE.test(idOrName)) return null;
  const { data: pf, error: pfErr } = await db
    .from('project_files')
    .select('id, name, workspace_id')
    .eq('id', idOrName)
    .eq('workspace_id', workspaceId)
    .maybeSingle<{ id: string; name: string; workspace_id: string }>();
  if (pfErr) throw new Error(`project_files_lookup_failed: ${pfErr.message}`);
  if (!pf) return null;
  try {
    return await getModelByName(db, workspaceId, pf.name);
  } catch (err) {
    if (err instanceof ModelNotFoundError) return null;
    throw err;
  }
}

export async function resolveOrEnsureRegisteredModel(
  db: SupabaseClient,
  workspaceId: string,
  idOrName: string,
  userId: string,
): Promise<RegisteredModel> {
  // First try the canonical lookup (UUID or name).
  try {
    return await getModelByName(db, workspaceId, idOrName);
  } catch (err) {
    if (!(err instanceof ModelNotFoundError)) throw err;
  }

  // UUID that wasn't in ml_registered_models — see if it's a
  // project_files row for a model file in this workspace.
  if (!UUID_RE.test(idOrName)) throw new ModelNotFoundError(`workspace=${workspaceId} id=${idOrName}`);
  const { data: pf, error: pfErr } = await db
    .from('project_files')
    .select('id, name, workspace_id, type')
    .eq('id', idOrName)
    .eq('workspace_id', workspaceId)
    .maybeSingle<{ id: string; name: string; workspace_id: string; type: string }>();
  if (pfErr) throw new Error(`project_files_lookup_failed: ${pfErr.message}`);
  if (!pf) throw new ModelNotFoundError(`workspace=${workspaceId} id=${idOrName}`);

  // Either find an existing registry row by name (idempotent across
  // saves) or create one.
  try {
    return await getModelByName(db, workspaceId, pf.name);
  } catch (err) {
    if (!(err instanceof ModelNotFoundError)) throw err;
  }
  try {
    return await createModel(db, { workspaceId, name: pf.name, createdBy: userId });
  } catch (err) {
    if (err instanceof ModelNameTakenError) {
      // Lost a race with another tab — retry the name lookup.
      return await getModelByName(db, workspaceId, pf.name);
    }
    throw err;
  }
}

export type ConfigurationPurpose = 'forecast' | 'regression' | 'classification';

export interface ModelConfiguration {
  id: string;
  workspaceId: string;
  modelId: string;
  version: number;
  name: string;
  description: string | null;
  config: TrainV2Config;
  purpose: ConfigurationPurpose;
  configSchemaVersion: number;
  createdBy: string | null;
  createdAt: string;
}

const COLS =
  'id, workspace_id, model_id, version, name, description, config, purpose, config_schema_version, created_by, created_at';

interface Row {
  id: string;
  workspace_id: string;
  model_id: string;
  version: number;
  name: string;
  description: string | null;
  config: unknown;
  purpose: ConfigurationPurpose;
  config_schema_version: number;
  created_by: string | null;
  created_at: string;
}

function rowToConfiguration(row: Row): ModelConfiguration {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    modelId: row.model_id,
    version: row.version,
    name: row.name,
    description: row.description,
    config: row.config as TrainV2Config,
    purpose: row.purpose,
    configSchemaVersion: row.config_schema_version,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export class ConfigurationValidationError extends Error {
  constructor(message: string, readonly issues?: unknown) {
    super(message);
    this.name = 'ConfigurationValidationError';
  }
}

export interface CreateConfigurationInput {
  workspaceId: string;
  modelId: string;
  name: string;
  description?: string | null;
  config: unknown;
  createdBy?: string;
}

/**
 * Insert a new configuration version. Bumps `version` based on the
 * current MAX for this model. Retries once on 23505 (race on the
 * UNIQUE index) before giving up.
 */
export async function createConfiguration(
  db: SupabaseClient,
  input: CreateConfigurationInput,
): Promise<ModelConfiguration> {
  const parsed = TrainV2ConfigSchema.safeParse(input.config);
  if (!parsed.success) {
    throw new ConfigurationValidationError(
      'TrainV2Config failed validation',
      parsed.error.issues,
    );
  }
  // Use the raw input, not parsed.data — z.object() strips unknown keys
  // and the wizard ships UI-only metadata (datasetSnapshot, datasetId,
  // testDatasetSnapshot) that we need to round-trip so refresh /
  // re-edit can re-hydrate the form. Validation still gates malformed
  // configs above.
  const config = input.config as Record<string, unknown>;
  const purposeForRow = parsed.data.purpose;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: latest } = await db
      .from('ml_model_configurations')
      .select('version')
      .eq('model_id', input.modelId)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle<{ version: number }>();

    const nextVersion = (latest?.version ?? 0) + 1;

    const { data: inserted, error } = await db
      .from('ml_model_configurations')
      .insert({
        workspace_id: input.workspaceId,
        model_id: input.modelId,
        version: nextVersion,
        name: input.name,
        description: input.description ?? null,
        config,
        purpose: purposeForRow,
        config_schema_version: 2,
        created_by: input.createdBy ?? null,
      })
      .select(COLS)
      .single<Row>();

    if (!error && inserted) return rowToConfiguration(inserted);
    if ((error as any)?.code !== '23505') {
      // Supabase sometimes returns { data: null, error: null } when the
      // table is hidden by RLS or doesn't exist yet (migration not
      // applied). Surface a hint so the log actually points at the
      // root cause instead of the bare "unknown".
      const detail = (error as any)?.message
        || (error as any)?.code
        || (error as any)?.hint
        || 'missing row — verify ml_model_configurations migration is applied';
      throw new Error(`configuration_insert_failed: ${detail}`);
    }
    // 23505 → another caller took the same version. Loop and retry once.
  }

  throw new Error('configuration_insert_failed: version race could not be resolved');
}

export async function getLatestConfiguration(
  db: SupabaseClient,
  modelId: string,
): Promise<ModelConfiguration | null> {
  const { data, error } = await db
    .from('ml_model_configurations')
    .select(COLS)
    .eq('model_id', modelId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle<Row>();

  if (error) throw new Error(`configuration_lookup_failed: ${error.message}`);
  return data ? rowToConfiguration(data) : null;
}

export async function listConfigurations(
  db: SupabaseClient,
  modelId: string,
  limit = 50,
): Promise<ModelConfiguration[]> {
  const { data, error } = await db
    .from('ml_model_configurations')
    .select(COLS)
    .eq('model_id', modelId)
    .order('version', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));

  if (error) throw new Error(`configuration_list_failed: ${error.message}`);
  return ((data ?? []) as Row[]).map(rowToConfiguration);
}
