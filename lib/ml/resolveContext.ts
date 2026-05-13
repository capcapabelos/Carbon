// lib/ml/resolveContext.ts
//
// Tenancy validation layer for the SDK ML endpoints.
// Same pattern as lib/ontology/resolveContext.ts — ensures every
// resource belongs to the caller's workspace before allowing access.
//
// Three resolvers: model (by name or UUID), version (by number or UUID),
// and run (by UUID). All throw typed MLError so the handler's catch
// pipeline turns them into proper HTTP via mlErrorResponse.

import type { SupabaseClient } from '@supabase/supabase-js';

import type { MLModelDTO, MLModelVersionDTO, TrainingRun } from './types';
import { MLError } from './errors';
import {
  getModelById,
  getModelByName,
  getVersionByNumber,
  getVersionById,
  getRunById,
} from './queries';

/**
 * Minimum context needed for ML tenancy validation.
 * SDK route handlers construct this from kernel JWT claims:
 *   { userId: claims.sub, workspaceId: claims.ws }
 */
export interface MLContext {
  userId: string;
  workspaceId: string;
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─────────────────────────────────────────────────────────────────
// Resolvers
// ─────────────────────────────────────────────────────────────────

/**
 * Resolve a model by name or UUID within the workspace.
 * UUID-shaped string → `ml_registered_models.id` direct.
 * Anything else → `ml_registered_models.name` filtered by workspace.
 *
 * Throws:
 *   · MODEL_NOT_FOUND    (no match)
 *   · WORKSPACE_MISMATCH (UUID matches a row in a different workspace)
 */
export async function resolveModelInWorkspace(
  db: SupabaseClient,
  ref: string,
  ctx: MLContext,
): Promise<MLModelDTO> {
  if (UUID_RE.test(ref)) {
    const model = await getModelById(db, ref);
    if (!model) {
      throw new MLError('MODEL_NOT_FOUND', `model ${ref} not found`);
    }
    if (model.workspaceId !== ctx.workspaceId) {
      throw new MLError('WORKSPACE_MISMATCH', 'model belongs to a different workspace');
    }
    return model;
  }

  // Name lookup — always scoped to the caller's workspace.
  const model = await getModelByName(db, ctx.workspaceId, ref);
  if (!model) {
    throw new MLError('MODEL_NOT_FOUND', `model "${ref}" not found in this workspace`);
  }
  return model;
}

/**
 * Resolve a version within a model by version number or UUID.
 *
 * Throws:
 *   · VERSION_NOT_FOUND (no match, or version not under this model)
 */
export async function resolveVersionInModel(
  db: SupabaseClient,
  modelId: string,
  versionRef: string | number,
): Promise<MLModelVersionDTO> {
  if (typeof versionRef === 'number' || /^\d+$/.test(versionRef as string)) {
    const n = Number(versionRef);
    const v = await getVersionByNumber(db, modelId, n);
    if (!v) throw new MLError('VERSION_NOT_FOUND', `v${n} of model ${modelId}`);
    return v;
  }
  const v = await getVersionById(db, versionRef as string);
  if (!v || v.modelId !== modelId) {
    throw new MLError('VERSION_NOT_FOUND', `${versionRef} not under model ${modelId}`);
  }
  return v;
}

/**
 * Resolve a run by UUID and verify workspace ownership.
 *
 * Throws:
 *   · RUN_NOT_FOUND      (no match)
 *   · WORKSPACE_MISMATCH (run in a different workspace)
 */
export async function resolveRunInWorkspace(
  db: SupabaseClient,
  runId: string,
  ctx: MLContext,
): Promise<TrainingRun> {
  const run = await getRunById(db, runId);
  if (!run) {
    throw new MLError('RUN_NOT_FOUND', `run ${runId} not found`);
  }
  if (run.workspaceId !== ctx.workspaceId) {
    throw new MLError('WORKSPACE_MISMATCH', 'run belongs to a different workspace');
  }
  return run;
}
