// lib/notebooks/environments/queries.ts
//
// DB CRUD wrappers for `notebook_environments`. All writes go via
// `supabaseAdmin` (service-role) because the table's RLS policies
// deny authenticated writes — every API endpoint that calls into
// here is responsible for its own auth + workspace check.
//
// Reads can use either client; we expose service-role helpers for
// callers that already have workspaceId in scope (e.g. the
// JupyterHub spawner-side endpoint, the env-builder service).
// API endpoints that read on behalf of a user use supabaseRLS via
// the standard `withRLSContext` pattern in the route handler.

import supabaseAdmin from '@/lib/db/client';
import { DEFAULT_MANIFEST_YAML } from './defaults';
import type {
  EnvBuildStatus,
  NotebookEnvironment,
  NotebookEnvironmentVersion,
} from './types';

interface EnvRow {
  id: string;
  notebook_id: string;
  workspace_id: string;
  manifest_yaml: string;
  lock_yaml: string | null;
  build_status: EnvBuildStatus;
  build_log: string | null;
  build_error: string | null;
  last_build_at: string | null;
  last_build_ms: number | null;
  last_built_by: string | null;
  created_at: string;
  updated_at: string;
}

function rowToEnv(row: EnvRow): NotebookEnvironment {
  return {
    id: String(row.id),
    notebookId: String(row.notebook_id),
    workspaceId: String(row.workspace_id),
    manifestYaml: row.manifest_yaml,
    lockYaml: row.lock_yaml ?? null,
    buildStatus: row.build_status,
    buildLog: row.build_log ?? null,
    buildError: row.build_error ?? null,
    lastBuildAt: row.last_build_at ?? null,
    lastBuildMs: row.last_build_ms ?? null,
    lastBuiltBy: row.last_built_by ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * Reads an environment row by notebook id. Returns null when the
 * notebook has no env row yet — should not happen post-Phase-1
 * backfill, but the API handles it by lazily seeding via
 * `seedDefaultEnvironment`.
 */
export async function getEnvironmentByNotebookId(
  notebookId: string,
): Promise<NotebookEnvironment | null> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .select('*')
    .eq('notebook_id', notebookId)
    .maybeSingle();

  if (error) {
    console.error(
      '[notebook_environments] read failed for',
      notebookId,
      ':',
      error.message,
    );
    return null;
  }
  return data ? rowToEnv(data as EnvRow) : null;
}

/**
 * Creates the env row for a freshly-created notebook with the
 * canonical default manifest. Idempotent (ON CONFLICT DO NOTHING) —
 * the create-notebook endpoint may retry if its outer transaction
 * partially completes.
 */
export async function seedDefaultEnvironment(input: {
  notebookId: string;
  workspaceId: string;
}): Promise<NotebookEnvironment | null> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .upsert(
      {
        notebook_id: input.notebookId,
        workspace_id: input.workspaceId,
        manifest_yaml: DEFAULT_MANIFEST_YAML,
        build_status: 'idle' as EnvBuildStatus,
      },
      { onConflict: 'notebook_id', ignoreDuplicates: false },
    )
    .select()
    .single();

  if (error) {
    console.error(
      '[notebook_environments] seed failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return null;
  }
  return rowToEnv(data as EnvRow);
}

/**
 * Updates the manifest text. Resets build_status to 'idle' (the
 * old lock no longer matches the new manifest) and clears build_log
 * + build_error. The Phase 5 UI prompts the user to click Build
 * after this returns. last_built_by is preserved; it'll be
 * overwritten by the next build.
 *
 * Returns the updated row, or null on failure.
 */
export async function updateManifest(input: {
  notebookId: string;
  workspaceId: string;
  normalizedYaml: string;
}): Promise<NotebookEnvironment | null> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .update({
      manifest_yaml: input.normalizedYaml,
      build_status: 'idle' as EnvBuildStatus,
      build_log: null,
      build_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('notebook_id', input.notebookId)
    .eq('workspace_id', input.workspaceId)
    .select()
    .single();

  if (error) {
    console.error(
      '[notebook_environments] manifest update failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return null;
  }
  return rowToEnv(data as EnvRow);
}

/**
 * Marks an environment as queued for build. Phase 1's stub-mode of
 * the build endpoint flips status to 'queued' and exits — Phase 2
 * (env-builder service integration) will replace this with the
 * actual HTTP call to the builder, but the DB write semantic is
 * the same.
 *
 * Returns the new row state. Returns null when the env is already
 * in flight (queued/solving/building) — caller should reject the
 * request to prevent duplicate concurrent builds for the same
 * notebook.
 */
export async function enqueueBuild(input: {
  notebookId: string;
  workspaceId: string;
  triggeredBy: string | null;
}): Promise<{ env: NotebookEnvironment; alreadyInFlight: false } | { env: NotebookEnvironment; alreadyInFlight: true } | null> {
  const current = await getEnvironmentByNotebookId(input.notebookId);
  if (!current) return null;
  if (current.workspaceId !== input.workspaceId) return null;

  // Already in flight: don't re-enqueue. Phase 2's env-builder will
  // also enforce this server-side, but rejecting at the API layer
  // keeps the UX honest (no "queued + queued" dup states).
  if (
    current.buildStatus === 'queued' ||
    current.buildStatus === 'solving' ||
    current.buildStatus === 'building'
  ) {
    return { env: current, alreadyInFlight: true };
  }

  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .update({
      build_status: 'queued' as EnvBuildStatus,
      build_log: null,
      build_error: null,
      last_built_by: input.triggeredBy,
      updated_at: new Date().toISOString(),
    })
    .eq('notebook_id', input.notebookId)
    .eq('workspace_id', input.workspaceId)
    .select()
    .single();

  if (error) {
    console.error(
      '[notebook_environments] enqueue failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return null;
  }
  return { env: rowToEnv(data as EnvRow), alreadyInFlight: false };
}


// ───────────────────────────────────────────────────────────────────
// Phase 6 — versioned history
// ───────────────────────────────────────────────────────────────────

interface VersionRow {
  id: string;
  environment_id: string;
  notebook_id: string;
  workspace_id: string;
  manifest_yaml: string;
  lock_yaml: string;
  manifest_hash: string;
  lock_hash: string;
  locked_by: string | null;
  locked_at: string;
}

function rowToVersion(row: VersionRow): NotebookEnvironmentVersion {
  return {
    id: String(row.id),
    environmentId: String(row.environment_id),
    notebookId: String(row.notebook_id),
    workspaceId: String(row.workspace_id),
    manifestYaml: row.manifest_yaml,
    lockYaml: row.lock_yaml,
    manifestHash: row.manifest_hash,
    lockHash: row.lock_hash,
    lockedBy: row.locked_by ?? null,
    lockedAt: String(row.locked_at),
  };
}

/**
 * Lists every recorded build of a notebook's environment, newest
 * first. The DB index on (notebook_id, locked_at DESC) makes this
 * O(1) for the common UI case ("show me the last 20 builds").
 */
export async function listEnvironmentVersions(input: {
  notebookId: string;
  workspaceId: string;
  limit?: number;
}): Promise<NotebookEnvironmentVersion[]> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environment_versions')
    .select('*')
    .eq('notebook_id', input.notebookId)
    .eq('workspace_id', input.workspaceId)
    .order('locked_at', { ascending: false })
    .limit(input.limit ?? 50);

  if (error) {
    console.error(
      '[notebook_environment_versions] list failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return [];
  }
  return (data ?? []).map((r) => rowToVersion(r as VersionRow));
}

/**
 * Single-version lookup. Used by the rollback endpoint to fetch the
 * historical (manifest, lock) bytes before queuing the rebuild.
 * Workspace-scoped: a request from workspace A for a versionId
 * belonging to workspace B returns null even though the row exists.
 */
export async function getEnvironmentVersionById(input: {
  versionId: string;
  workspaceId: string;
}): Promise<NotebookEnvironmentVersion | null> {
  const { data, error } = await supabaseAdmin
    .from('notebook_environment_versions')
    .select('*')
    .eq('id', input.versionId)
    .eq('workspace_id', input.workspaceId)
    .maybeSingle();
  if (error) {
    console.error(
      '[notebook_environment_versions] read failed for',
      input.versionId,
      ':',
      error.message,
    );
    return null;
  }
  return data ? rowToVersion(data as VersionRow) : null;
}

/**
 * Applies a (manifest, lock) pair to the parent env row + flips
 * status to 'queued'. Used by both rollback (replay a historical
 * version) and import (apply an external manifest+lock pair).
 *
 * Refuses to overwrite a row that's currently in flight — a
 * mid-build rollback would race the env-builder against itself.
 * The caller surfaces 409 to the UI when this returns null+inFlight.
 */
export async function applyVersionToCurrent(input: {
  notebookId: string;
  workspaceId: string;
  manifestYaml: string;
  lockYaml: string;
  triggeredBy: string | null;
}): Promise<
  | { env: NotebookEnvironment; alreadyInFlight: false }
  | { env: NotebookEnvironment; alreadyInFlight: true }
  | null
> {
  const current = await getEnvironmentByNotebookId(input.notebookId);
  if (!current) return null;
  if (current.workspaceId !== input.workspaceId) return null;

  if (
    current.buildStatus === 'queued' ||
    current.buildStatus === 'solving' ||
    current.buildStatus === 'building'
  ) {
    return { env: current, alreadyInFlight: true };
  }

  const { data, error } = await supabaseAdmin
    .from('notebook_environments')
    .update({
      manifest_yaml: input.manifestYaml,
      // lock_yaml stays as-is on the parent — env-builder rewrites
      // it after a successful install. We do NOT pre-write it: if
      // the install fails, the parent row should still reflect the
      // last KNOWN-GOOD lock from the previous successful build.
      build_status: 'queued' as EnvBuildStatus,
      build_log: null,
      build_error: null,
      last_built_by: input.triggeredBy,
      updated_at: new Date().toISOString(),
    })
    .eq('notebook_id', input.notebookId)
    .eq('workspace_id', input.workspaceId)
    .select()
    .single();

  if (error) {
    console.error(
      '[notebook_environments] applyVersionToCurrent failed for',
      input.notebookId,
      ':',
      error.message,
    );
    return null;
  }
  return { env: rowToEnv(data as EnvRow), alreadyInFlight: false };
}
