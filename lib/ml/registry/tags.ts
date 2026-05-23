// lib/ml/registry/tags.ts
//
// Tag service for ml_registered_model_tags + ml_model_version_tags.
// Schema derived from MLflow (mlflow/store/model_registry/dbmodels/
// models.py — SqlRegisteredModelTag + SqlModelVersionTag), adapted to
// Supabase + UUID natural keys. See 20260824_ml_registry_tags.sql.
//
// API contract:
//   - upsert (PUT semantics): setModelTag / setVersionTag — idempotent
//     write that creates or overwrites.
//   - bulk read: listModelTags / listVersionTags.
//   - delete: deleteModelTag / deleteVersionTag (silent if absent).
//
// Validation mirrors the SQL CHECK constraints so we throw a typed
// RegistryError before round-tripping to the DB. Keeps the error
// surface uniform for API routes.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  RegistryError,
  TagInvalidError,
  TagNotFoundError,
} from './errors';
import type {
  RegisteredModelTag,
  ModelVersionTag,
} from './types';
import {
  TAG_KEY_MAX_LENGTH,
  TAG_KEY_REGEX,
  TAG_VALUE_MAX_LENGTH_MODEL,
  TAG_VALUE_MAX_LENGTH_VERSION,
} from './types';

const MODEL_TAG_COLS   = 'model_id, key, value, created_by, created_at, updated_at';
const VERSION_TAG_COLS = 'version_id, key, value, created_by, created_at, updated_at';


// ── Validation ────────────────────────────────────────────────────

function assertValidKey(key: string): void {
  if (!key || typeof key !== 'string') {
    throw new TagInvalidError('key', 'must be a non-empty string');
  }
  if (key.length > TAG_KEY_MAX_LENGTH) {
    throw new TagInvalidError('key', `must be ≤ ${TAG_KEY_MAX_LENGTH} chars`);
  }
  if (!TAG_KEY_REGEX.test(key)) {
    throw new TagInvalidError(
      'key',
      'allowed characters: letters, digits, and _ . - : /',
    );
  }
}

function assertValidValue(value: string | null, scope: 'model' | 'version'): void {
  if (value === null) return;
  if (typeof value !== 'string') {
    throw new TagInvalidError('value', 'must be a string or null');
  }
  const max = scope === 'model'
    ? TAG_VALUE_MAX_LENGTH_MODEL
    : TAG_VALUE_MAX_LENGTH_VERSION;
  if (value.length > max) {
    throw new TagInvalidError('value', `must be ≤ ${max} chars`);
  }
}


// ── Row mappers ───────────────────────────────────────────────────

interface ModelTagRow {
  model_id: string;
  key: string;
  value: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionTagRow {
  version_id: string;
  key: string;
  value: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function rowToModelTag(row: ModelTagRow): RegisteredModelTag {
  return {
    modelId: row.model_id,
    key: row.key,
    value: row.value,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToVersionTag(row: VersionTagRow): ModelVersionTag {
  return {
    versionId: row.version_id,
    key: row.key,
    value: row.value,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}


// ── Model-level tags ──────────────────────────────────────────────

export async function listModelTags(
  db: SupabaseClient,
  modelId: string,
): Promise<RegisteredModelTag[]> {
  const { data, error } = await db
    .from('ml_registered_model_tags')
    .select(MODEL_TAG_COLS)
    .eq('model_id', modelId)
    .order('key', { ascending: true })
    .returns<ModelTagRow[]>();

  if (error) throw new RegistryError('TAG_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToModelTag);
}

export interface SetModelTagInput {
  modelId: string;
  key: string;
  value: string | null;
  createdBy?: string;
}

export async function setModelTag(
  db: SupabaseClient,
  input: SetModelTagInput,
): Promise<RegisteredModelTag> {
  assertValidKey(input.key);
  assertValidValue(input.value, 'model');

  const { data, error } = await db
    .from('ml_registered_model_tags')
    .upsert(
      {
        model_id: input.modelId,
        key: input.key,
        value: input.value,
        created_by: input.createdBy ?? null,
      },
      { onConflict: 'model_id,key' },
    )
    .select(MODEL_TAG_COLS)
    .single<ModelTagRow>();

  if (error || !data) {
    throw new RegistryError(
      'TAG_UPSERT_FAILED',
      error?.message ?? 'no row returned',
      error,
    );
  }
  return rowToModelTag(data);
}

export interface DeleteModelTagInput {
  modelId: string;
  key: string;
}

export async function deleteModelTag(
  db: SupabaseClient,
  input: DeleteModelTagInput,
): Promise<void> {
  assertValidKey(input.key);

  const { error } = await db
    .from('ml_registered_model_tags')
    .delete()
    .eq('model_id', input.modelId)
    .eq('key', input.key);

  if (error) throw new RegistryError('TAG_DELETE_FAILED', error.message, error);
}


// ── Version-level tags ────────────────────────────────────────────

export async function listVersionTags(
  db: SupabaseClient,
  versionId: string,
): Promise<ModelVersionTag[]> {
  const { data, error } = await db
    .from('ml_model_version_tags')
    .select(VERSION_TAG_COLS)
    .eq('version_id', versionId)
    .order('key', { ascending: true })
    .returns<VersionTagRow[]>();

  if (error) throw new RegistryError('TAG_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToVersionTag);
}

export interface SetVersionTagInput {
  versionId: string;
  key: string;
  value: string | null;
  createdBy?: string;
}

export async function setVersionTag(
  db: SupabaseClient,
  input: SetVersionTagInput,
): Promise<ModelVersionTag> {
  assertValidKey(input.key);
  assertValidValue(input.value, 'version');

  const { data, error } = await db
    .from('ml_model_version_tags')
    .upsert(
      {
        version_id: input.versionId,
        key: input.key,
        value: input.value,
        created_by: input.createdBy ?? null,
      },
      { onConflict: 'version_id,key' },
    )
    .select(VERSION_TAG_COLS)
    .single<VersionTagRow>();

  if (error || !data) {
    throw new RegistryError(
      'TAG_UPSERT_FAILED',
      error?.message ?? 'no row returned',
      error,
    );
  }
  return rowToVersionTag(data);
}

export interface DeleteVersionTagInput {
  versionId: string;
  key: string;
}

export async function deleteVersionTag(
  db: SupabaseClient,
  input: DeleteVersionTagInput,
): Promise<void> {
  assertValidKey(input.key);

  const { error } = await db
    .from('ml_model_version_tags')
    .delete()
    .eq('version_id', input.versionId)
    .eq('key', input.key);

  if (error) throw new RegistryError('TAG_DELETE_FAILED', error.message, error);
}


// ── Single-tag read (used by `PUT` route response on no-op overwrite) ──

export async function getModelTag(
  db: SupabaseClient,
  modelId: string,
  key: string,
): Promise<RegisteredModelTag> {
  assertValidKey(key);
  const { data, error } = await db
    .from('ml_registered_model_tags')
    .select(MODEL_TAG_COLS)
    .eq('model_id', modelId)
    .eq('key', key)
    .maybeSingle<ModelTagRow>();

  if (error) throw new RegistryError('TAG_LOOKUP_FAILED', error.message, error);
  if (!data) throw new TagNotFoundError(`model=${modelId} key=${key}`);
  return rowToModelTag(data);
}

export async function getVersionTag(
  db: SupabaseClient,
  versionId: string,
  key: string,
): Promise<ModelVersionTag> {
  assertValidKey(key);
  const { data, error } = await db
    .from('ml_model_version_tags')
    .select(VERSION_TAG_COLS)
    .eq('version_id', versionId)
    .eq('key', key)
    .maybeSingle<VersionTagRow>();

  if (error) throw new RegistryError('TAG_LOOKUP_FAILED', error.message, error);
  if (!data) throw new TagNotFoundError(`version=${versionId} key=${key}`);
  return rowToVersionTag(data);
}
