// lib/ml/registry/aliases.ts
//
// Aliases are the serving address: `@production`, `@staging`, etc. The
// serving layer (PR6) resolves an alias to a version_id at request time,
// so a promotion is an upsert here rather than a redeploy.
//
// PR5.4 tightens the format and gates mutations behind the RBAC matrix:
//   - `@production` is governance — only the admin tier can set/delete it.
//   - Any other alias is a write-tier action.
// Read paths (`resolveAlias`, `listAliases`) stay role-free; workspace
// scoping is enforced by RLS through supabaseRLS.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Role } from '@/lib/graphs/auth';
import type {
  DeploymentHealthStatus,
  DeploymentResources,
  DeploymentState,
  ModelAlias,
} from './types';
import {
  AliasInvalidError,
  AliasNotFoundError,
  InsufficientRoleError,
  RegistryError,
} from './errors';
import { canMutateAlias } from './rbac';

const ALIAS_COLS = `
  id, model_id, alias, version_id, created_by, created_at, updated_at,
  deployment_state, resources,
  last_health_at, last_health_status, last_health_error,
  disabled_at, disabled_by
`;

interface AliasRow {
  id: string;
  model_id: string;
  alias: string;
  version_id: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Deploy-parity columns (20260910). Default to 'ready'/{} on rows
  // that pre-date the migration via the column default — we still
  // narrow nullable→non-null here to keep callers simple.
  deployment_state: DeploymentState | null;
  resources: DeploymentResources | null;
  last_health_at: string | null;
  last_health_status: DeploymentHealthStatus | null;
  last_health_error: string | null;
  disabled_at: string | null;
  disabled_by: string | null;
}

export function rowToAlias(row: AliasRow): ModelAlias {
  return {
    id: row.id,
    modelId: row.model_id,
    alias: row.alias,
    versionId: row.version_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deploymentState: row.deployment_state ?? 'ready',
    resources: row.resources ?? {},
    lastHealthAt: row.last_health_at,
    lastHealthStatus: row.last_health_status,
    lastHealthError: row.last_health_error,
    disabledAt: row.disabled_at,
    disabledBy: row.disabled_by,
  };
}


// ──────────────────────────────────────────────────────────────────
// Format validation
// ──────────────────────────────────────────────────────────────────


/**
 * Strict alias grammar (PR5.4):
 *   - Leading `@`
 *   - First body char: lowercase letter
 *   - Body chars: lowercase letters, digits, OR a single `_` followed by
 *     at least one alphanumeric (no leading/trailing/consecutive `_`)
 *   - Total length 2..32 (the `@` plus 1..31 body chars)
 *
 * The lookahead anchors the *body* length to 1..31 — the `@` is matched
 * outside the lookahead, so total length stays at 2..32.
 *
 * Examples:
 *   ✓ @a, @production, @staging, @champion, @v1, @my_alias, @a_b_c
 *   ✗ @, @_a, @a_, @a__b, @1abc, @MyAlias, @my-alias, @aaaa…(>31 body)
 */
export const ALIAS_RE = /^@(?=.{1,31}$)[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function isValidAlias(alias: string): boolean {
  return ALIAS_RE.test(alias);
}

export function assertValidAlias(alias: string): void {
  if (!isValidAlias(alias)) {
    throw new AliasInvalidError(
      alias,
      "must match /^@[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/ with length 2..32 (e.g. '@production', '@my_alias')",
    );
  }
}


// ──────────────────────────────────────────────────────────────────
// RBAC gate
// ──────────────────────────────────────────────────────────────────


function assertCanMutateAlias(role: Role, alias: string, action: 'set' | 'delete'): void {
  if (!canMutateAlias(role, alias)) {
    const detail = alias === '@production'
      ? '@production touches require admin tier'
      : 'alias mutations require write tier or higher';
    throw new InsufficientRoleError(role, `${action} alias ${alias}`, detail);
  }
}


// ──────────────────────────────────────────────────────────────────
// Mutations — RBAC-gated
// ──────────────────────────────────────────────────────────────────


export interface SetAliasInput {
  modelId: string;
  alias: string;
  versionId: string;
  role: Role;
  createdBy?: string;
}

/**
 * Upsert by (model_id, alias). Repointing an existing alias only updates
 * version_id; created_by stays as the original setter unless the row is
 * new. The `updated_at` trigger refreshes the timestamp on UPDATE.
 *
 * RBAC: setting `@production` requires admin tier; any other alias
 * requires the write tier.
 */
export async function setAlias(
  db: SupabaseClient,
  input: SetAliasInput,
): Promise<ModelAlias> {
  assertValidAlias(input.alias);
  assertCanMutateAlias(input.role, input.alias, 'set');

  const { data, error } = await db
    .from('ml_model_aliases')
    .upsert(
      {
        model_id: input.modelId,
        alias: input.alias,
        version_id: input.versionId,
        created_by: input.createdBy ?? null,
      },
      { onConflict: 'model_id,alias' },
    )
    .select(ALIAS_COLS)
    .single<AliasRow>();

  if (error || !data) {
    throw new RegistryError(
      'ALIAS_UPSERT_FAILED',
      error?.message ?? 'no row returned',
      error,
    );
  }
  return rowToAlias(data);
}

export interface DeleteAliasInput {
  modelId: string;
  alias: string;
  role: Role;
}

export async function deleteAlias(
  db: SupabaseClient,
  input: DeleteAliasInput,
): Promise<void> {
  assertValidAlias(input.alias);
  assertCanMutateAlias(input.role, input.alias, 'delete');

  const { error } = await db
    .from('ml_model_aliases')
    .delete()
    .eq('model_id', input.modelId)
    .eq('alias', input.alias);

  if (error) {
    throw new RegistryError('ALIAS_DELETE_FAILED', error.message, error);
  }
}


// ──────────────────────────────────────────────────────────────────
// Reads — role-free (RLS handles workspace scoping)
// ──────────────────────────────────────────────────────────────────


export interface ResolveAliasInput {
  modelId: string;
  alias: string;
}

/**
 * Look up the version a given alias currently points to. Returns the
 * full alias row; the caller can fetch the version separately if needed.
 * Throws AliasNotFoundError when the alias isn't set.
 */
export async function resolveAlias(
  db: SupabaseClient,
  input: ResolveAliasInput,
): Promise<ModelAlias> {
  assertValidAlias(input.alias);

  const { data, error } = await db
    .from('ml_model_aliases')
    .select(ALIAS_COLS)
    .eq('model_id', input.modelId)
    .eq('alias', input.alias)
    .maybeSingle<AliasRow>();

  if (error) throw new RegistryError('ALIAS_RESOLVE_FAILED', error.message, error);
  if (!data) throw new AliasNotFoundError(`model=${input.modelId} alias=${input.alias}`);
  return rowToAlias(data);
}

export interface ListAliasesInput {
  modelId: string;
}

export async function listAliases(
  db: SupabaseClient,
  input: ListAliasesInput,
): Promise<ModelAlias[]> {
  const { data, error } = await db
    .from('ml_model_aliases')
    .select(ALIAS_COLS)
    .eq('model_id', input.modelId)
    .order('alias', { ascending: true })
    .returns<AliasRow[]>();

  if (error) throw new RegistryError('ALIAS_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToAlias);
}
