// lib/ml/registry/models.ts
//
// CRUD on ml_registered_models — the namespace row that anchors a
// model name within a workspace. Versions roll under here.
//
// PostgREST returns code '23505' on UNIQUE violations; we map that to
// ModelNameTakenError so the caller can surface a friendly 409.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { RegisteredModel } from './types';
import {
  ModelNameTakenError,
  ModelNotFoundError,
  RegistryError,
} from './errors';

const MODEL_COLS =
  'id, workspace_id, name, description, created_by, created_at, updated_at, created_from';

interface ModelRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  created_from: string;
}

function rowToModel(row: ModelRow): RegisteredModel {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdFrom: row.created_from === 'notebook' ? 'notebook' : 'studio',
  };
}

export interface CreateModelInput {
  workspaceId: string;
  name: string;
  description?: string;
  createdBy?: string;
  /** Creation surface. Omitted → 'studio' (the DB default). The notebook
   *  panel route passes 'notebook' so its models show in the panel. */
  createdFrom?: 'notebook' | 'studio';
}

export async function createModel(
  db: SupabaseClient,
  input: CreateModelInput,
): Promise<RegisteredModel> {
  const { data, error } = await db
    .from('ml_registered_models')
    .insert({
      workspace_id: input.workspaceId,
      name: input.name,
      description: input.description ?? null,
      created_by: input.createdBy ?? null,
      created_from: input.createdFrom ?? 'studio',
    })
    .select(MODEL_COLS)
    .single<ModelRow>();

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new ModelNameTakenError(input.name);
    }
    throw new RegistryError('MODEL_INSERT_FAILED', error.message, error);
  }
  if (!data) throw new RegistryError('MODEL_INSERT_FAILED', 'no row returned');
  return rowToModel(data);
}

export interface UpdateModelInput {
  modelId: string;
  description?: string | null;
  // (name rename intentionally NOT exposed — would break aliases /
  // dependents that reference the model by name. Add a dedicated
  // rename op later if real demand surfaces.)
}

/** Partial update of a model row. Only `description` is mutable today.
 *  Used by the markdown description editor in the model detail sidebar. */
export async function updateModel(
  db: SupabaseClient,
  input: UpdateModelInput,
): Promise<RegisteredModel> {
  const patch: Record<string, unknown> = {};
  if (input.description !== undefined) patch.description = input.description;

  if (Object.keys(patch).length === 0) {
    // Nothing to update — read back so caller still gets the row.
    return getModelById(db, input.modelId);
  }

  const { data, error } = await db
    .from('ml_registered_models')
    .update(patch)
    .eq('id', input.modelId)
    .select(MODEL_COLS)
    .maybeSingle<ModelRow>();

  if (error) throw new RegistryError('MODEL_UPDATE_FAILED', error.message, error);
  if (!data) throw new ModelNotFoundError(`id=${input.modelId}`);
  return rowToModel(data);
}

export async function getModelById(
  db: SupabaseClient,
  modelId: string,
): Promise<RegisteredModel> {
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('id', modelId)
    .maybeSingle<ModelRow>();

  if (error) throw new RegistryError('MODEL_LOOKUP_FAILED', error.message, error);
  if (!data) throw new ModelNotFoundError(`id=${modelId}`);
  return rowToModel(data);
}

// All API routes use the path segment `[nameOrId]` and expect this
// helper to resolve either a UUID or a workspace-scoped name. Older
// callers that only ever pass names still work because the UUID
// branch is skipped when the input doesn't match the canonical
// v1-v5 UUID shape.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getModelByName(
  db: SupabaseClient,
  workspaceId: string,
  nameOrId: string,
): Promise<RegisteredModel> {
  // If the segment looks like a UUID, look up by id (with an explicit
  // workspace check so a UUID from another workspace 404s instead of
  // silently leaking). Otherwise fall through to the name path.
  if (UUID_RE.test(nameOrId)) {
    const { data, error } = await db
      .from('ml_registered_models')
      .select(MODEL_COLS)
      .eq('workspace_id', workspaceId)
      .eq('id', nameOrId)
      .maybeSingle<ModelRow>();

    if (error) throw new RegistryError('MODEL_LOOKUP_FAILED', error.message, error);
    if (!data) throw new ModelNotFoundError(`workspace=${workspaceId} id=${nameOrId}`);
    return rowToModel(data);
  }

  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', workspaceId)
    .eq('name', nameOrId)
    .maybeSingle<ModelRow>();

  if (error) throw new RegistryError('MODEL_LOOKUP_FAILED', error.message, error);
  if (!data) throw new ModelNotFoundError(`workspace=${workspaceId} name=${nameOrId}`);
  return rowToModel(data);
}

export interface ListModelsInput {
  workspaceId: string;
  limit?: number;
  /** Restrict to a single creation surface. Omitted → all origins (the
   *  Studio model hub). The notebook panel passes 'notebook'. */
  createdFrom?: 'notebook' | 'studio';
}

export async function listModels(
  db: SupabaseClient,
  input: ListModelsInput,
): Promise<RegisteredModel[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  let query = db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', input.workspaceId);
  if (input.createdFrom) query = query.eq('created_from', input.createdFrom);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(limit)
    .returns<ModelRow[]>();

  if (error) throw new RegistryError('MODEL_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToModel);
}

// PostgREST embed: fetch each model with its aliases and version
// summaries in one round-trip (vs. N+1 follow-up queries per model).
const MODEL_LIST_DETAIL_COLS =
  'id, workspace_id, name, description, created_by, created_at, updated_at, created_from, ' +
  'ml_model_versions(id, version, stage, signature), ' +
  'ml_model_aliases(alias, version_id)';

interface VersionSummaryRow {
  id: string;
  version: number;
  stage: string;
  signature: { framework_hint?: string } & Record<string, unknown>;
}

interface AliasSummaryRow {
  alias: string;
  version_id: string;
}

interface ModelDetailListRow extends ModelRow {
  ml_model_versions: VersionSummaryRow[];
  ml_model_aliases: AliasSummaryRow[];
}

export interface RegisteredModelWithDetails extends RegisteredModel {
  frameworkHint: string | null;
  aliases: { alias: string; versionId: string }[];
  latestVersion: { id: string; versionNumber: number; status: string } | null;
}

export async function listModelsWithDetails(
  db: SupabaseClient,
  input: ListModelsInput,
): Promise<RegisteredModelWithDetails[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  let query = db
    .from('ml_registered_models')
    .select(MODEL_LIST_DETAIL_COLS)
    .eq('workspace_id', input.workspaceId);
  if (input.createdFrom) query = query.eq('created_from', input.createdFrom);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(limit)
    .returns<ModelDetailListRow[]>();

  if (error) throw new RegistryError('MODEL_LIST_FAILED', error.message, error);

  return (data ?? []).map((row) => {
    const versions = (row.ml_model_versions ?? []).slice().sort((a, b) => b.version - a.version);
    const latest = versions[0];
    return {
      ...rowToModel(row),
      frameworkHint:
        (latest?.signature?.framework_hint as string | undefined) ?? null,
      aliases: (row.ml_model_aliases ?? []).map((a) => ({
        alias: a.alias,
        versionId: a.version_id,
      })),
      latestVersion: latest
        ? { id: latest.id, versionNumber: latest.version, status: latest.stage }
        : null,
    };
  });
}
