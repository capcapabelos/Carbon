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
  'id, workspace_id, name, description, created_by, created_at, updated_at';

interface ModelRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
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
  };
}

export interface CreateModelInput {
  workspaceId: string;
  name: string;
  description?: string;
  createdBy?: string;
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

export async function getModelByName(
  db: SupabaseClient,
  workspaceId: string,
  name: string,
): Promise<RegisteredModel> {
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', workspaceId)
    .eq('name', name)
    .maybeSingle<ModelRow>();

  if (error) throw new RegistryError('MODEL_LOOKUP_FAILED', error.message, error);
  if (!data) throw new ModelNotFoundError(`workspace=${workspaceId} name=${name}`);
  return rowToModel(data);
}

export interface ListModelsInput {
  workspaceId: string;
  limit?: number;
}

export async function listModels(
  db: SupabaseClient,
  input: ListModelsInput,
): Promise<RegisteredModel[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const { data, error } = await db
    .from('ml_registered_models')
    .select(MODEL_COLS)
    .eq('workspace_id', input.workspaceId)
    .order('updated_at', { ascending: false })
    .limit(limit)
    .returns<ModelRow[]>();

  if (error) throw new RegistryError('MODEL_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToModel);
}
