// lib/ml/registry/deployments.ts
//
// Deploy-parity service layer (Foundry-Fase 1+3 wiring).
//
// "Deployment" in our paradigm is an alias row that carries lifecycle
// state — see 20260910_ml_deployment_state.sql. This module wraps the
// 4 deploy RPCs (deploy/disable/enable/record_health) so the API
// routes don't speak raw rpc() calls and so callers receive typed
// errors mapped to the standard RegistryError surface.
//
// The actual readiness check (Python /deploy/probe) is NOT in this
// module — it lives in lib/ml/runner/python/deploy.ts so the
// runner-facing HTTP layer stays grouped with the other bridges
// (predict, train, materialize).

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DeploymentHealthStatus,
  DeploymentResources,
  ModelAlias,
} from './types';
import { rowToAlias } from './aliases';
import { AliasNotFoundError, RegistryError } from './errors';


// ──────────────────────────────────────────────────────────────────
// ml_deploy_version — upsert alias + transition to 'starting'
// ──────────────────────────────────────────────────────────────────


export interface DeployVersionInput {
  workspaceId: string;
  modelId: string;
  /** Alias as stored in the DB (legacy schema accepts `@production` with
   *  the leading `@`; the RPC writes the value as-is). */
  alias: string;
  versionId: string;
  resources?: DeploymentResources;
  /** Optional actor — Clerk user id or sk_live key id. Stored on
   *  created_by for new rows. */
  actor?: string | null;
}

/**
 * Bind a version to an alias and mark the deployment 'starting'.
 *
 * Pre-condition: the version must exist and have status='published'.
 * Post-condition: alias row exists with deployment_state='starting',
 * health fields cleared, disabled_* cleared.
 *
 * Caller is expected to invoke the Python probe immediately after this
 * resolves, then feed the result back through `recordDeploymentHealth`.
 */
export async function deployVersion(
  db: SupabaseClient,
  input: DeployVersionInput,
): Promise<ModelAlias> {
  const { data, error } = await db.rpc('ml_deploy_version', {
    p_workspace_id: input.workspaceId,
    p_model_id:     input.modelId,
    p_alias:        input.alias,
    p_version_id:   input.versionId,
    p_resources:    input.resources ?? {},
    p_actor:        input.actor ?? null,
  });

  if (error) throw mapRpcError(error, 'DEPLOY_FAILED');
  if (!data) throw new RegistryError('DEPLOY_FAILED', 'no row returned from ml_deploy_version');
  // RPC returns a single ml_model_aliases row.
  return rowToAlias(data as Parameters<typeof rowToAlias>[0]);
}


// ──────────────────────────────────────────────────────────────────
// ml_record_deployment_health — probe result writer
// ──────────────────────────────────────────────────────────────────


export interface RecordDeploymentHealthInput {
  aliasId: string;
  status: DeploymentHealthStatus;
  error?: string | null;
  actor?: string | null;
}

/**
 * Persist the result of a probe and let the RPC transition the
 * deployment_state per its state-machine table.
 *
 * Returns the updated alias row.
 */
export async function recordDeploymentHealth(
  db: SupabaseClient,
  input: RecordDeploymentHealthInput,
): Promise<ModelAlias> {
  const { data, error } = await db.rpc('ml_record_deployment_health', {
    p_alias_id: input.aliasId,
    p_status:   input.status,
    p_error:    input.error ?? null,
    p_actor:    input.actor ?? null,
  });

  if (error) throw mapRpcError(error, 'DEPLOY_PROBE_FAILED');
  if (!data) throw new AliasNotFoundError(`id=${input.aliasId}`);
  return rowToAlias(data as Parameters<typeof rowToAlias>[0]);
}


// ──────────────────────────────────────────────────────────────────
// ml_disable_deployment — explicit kill switch
// ──────────────────────────────────────────────────────────────────


export interface DisableDeploymentInput {
  workspaceId: string;
  modelId: string;
  alias: string;
  actor?: string | null;
}

export async function disableDeployment(
  db: SupabaseClient,
  input: DisableDeploymentInput,
): Promise<ModelAlias> {
  const { data, error } = await db.rpc('ml_disable_deployment', {
    p_workspace_id: input.workspaceId,
    p_model_id:     input.modelId,
    p_alias:        input.alias,
    p_actor:        input.actor ?? null,
  });

  if (error) throw mapRpcError(error, 'DEPLOY_FAILED');
  if (!data) throw new AliasNotFoundError(`model=${input.modelId} alias=${input.alias}`);
  return rowToAlias(data as Parameters<typeof rowToAlias>[0]);
}


// ──────────────────────────────────────────────────────────────────
// ml_enable_deployment — undo disable / re-probe trigger
// ──────────────────────────────────────────────────────────────────


export interface EnableDeploymentInput {
  workspaceId: string;
  modelId: string;
  alias: string;
  actor?: string | null;
}

/**
 * Move the alias back to 'starting'. Idempotent on intent: clears
 * disabled_* + health fields and waits for the caller to re-run the
 * probe.
 */
export async function enableDeployment(
  db: SupabaseClient,
  input: EnableDeploymentInput,
): Promise<ModelAlias> {
  const { data, error } = await db.rpc('ml_enable_deployment', {
    p_workspace_id: input.workspaceId,
    p_model_id:     input.modelId,
    p_alias:        input.alias,
    p_actor:        input.actor ?? null,
  });

  if (error) throw mapRpcError(error, 'DEPLOY_FAILED');
  if (!data) throw new AliasNotFoundError(`model=${input.modelId} alias=${input.alias}`);
  return rowToAlias(data as Parameters<typeof rowToAlias>[0]);
}


// ──────────────────────────────────────────────────────────────────
// Error mapping
// ──────────────────────────────────────────────────────────────────


/**
 * Map a PostgREST rpc() error into our RegistryError surface. The
 * convention is RAISE EXCEPTION with `CODE: detail` as the message,
 * which we parse to surface the same code on the wire.
 */
function mapRpcError(
  err: { message?: string; code?: string },
  fallback: 'DEPLOY_FAILED' | 'DEPLOY_PROBE_FAILED',
): RegistryError {
  const message = err.message ?? 'rpc error';
  const colonAt = message.indexOf(':');
  if (colonAt > 0 && colonAt < 64) {
    const code = message.slice(0, colonAt).trim();
    const detail = message.slice(colonAt + 1).trim();
    // Map the specific RPC-raised codes that callers branch on. Any
    // unknown code falls through to the generic deploy error.
    if (code === 'MODEL_NOT_FOUND') {
      return new RegistryError('MODEL_NOT_FOUND', detail);
    }
    if (code === 'VERSION_NOT_FOUND') {
      return new RegistryError('VERSION_NOT_FOUND', detail);
    }
    if (code === 'ALIAS_NOT_FOUND') {
      return new AliasNotFoundError(detail);
    }
    if (code === 'INVALID_INPUT') {
      return new RegistryError(fallback, `invalid input: ${detail}`);
    }
    return new RegistryError(fallback, `${code}: ${detail}`);
  }
  return new RegistryError(fallback, message, err);
}
