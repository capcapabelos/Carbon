// lib/ml/registry/transitions.ts
//
// Stage transitions on a model version. PR5.3 swaps the PR5.1 two-step
// (UPDATE then INSERT with best-effort rollback) for a single atomic
// SQL function — `ml_transition_stage(version_id, to_stage, comment,
// performed_by)` defined in supabase/migrations/20260614_*.sql.
//
// Service-side responsibilities:
//   1. Validate the requested stage value before any IO.
//   2. Read the current stage so we can run the RBAC matrix against the
//      *actual* from→to pair (e.g. demoting from production needs admin
//      even though the destination is `staging`).
//   3. Reject when the role is insufficient.
//   4. Call the RPC; map tagged SQL errors back to RegistryError codes.
//
// The pre-read for RBAC has a small race window: if a concurrent caller
// changes the stage between our read and the RPC, the RBAC decision is
// stale. The RPC itself is still atomic and the audit trail tells the
// truth, so the worst case is a permitted transition that, given the
// new actual from_stage, would have required a higher role. PR5.5 API
// docs recommend re-reading on conflicting telemetry.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Role } from '@/lib/graphs/auth';
import type { ModelStage, StageTransition } from './types';
import { MODEL_STAGES } from './types';
import {
  InsufficientRoleError,
  RegistryError,
  StageInvalidError,
  VersionNotFoundError,
} from './errors';
import { canTransitionStage } from './rbac';


// ──────────────────────────────────────────────────────────────────
// list helpers (read-only path stays direct PostgREST)
// ──────────────────────────────────────────────────────────────────


const TRANSITION_COLS =
  'id, version_id, from_stage, to_stage, comment, performed_by, performed_at';

interface TransitionRow {
  id: string;
  version_id: string;
  from_stage: ModelStage;
  to_stage: ModelStage;
  comment: string | null;
  performed_by: string | null;
  performed_at: string;
}

function rowToTransition(row: TransitionRow): StageTransition {
  return {
    id: row.id,
    versionId: row.version_id,
    fromStage: row.from_stage,
    toStage: row.to_stage,
    comment: row.comment,
    performedBy: row.performed_by,
    performedAt: row.performed_at,
  };
}


// ──────────────────────────────────────────────────────────────────
// transitionStage — atomic via RPC, RBAC-gated
// ──────────────────────────────────────────────────────────────────


export interface TransitionStageInput {
  versionId: string;
  toStage: ModelStage;
  /** Caller's workspace role. Used by the RBAC matrix to decide whether
   *  the requested transition is permitted. */
  role: Role;
  comment?: string;
  performedBy?: string;
}

export interface TransitionStageResult {
  fromStage: ModelStage;
  toStage: ModelStage;
  transition: StageTransition;
}

interface RpcRow {
  transition_id: string;
  from_stage: ModelStage;
  to_stage: ModelStage;
  comment: string | null;
  performed_by: string | null;
  performed_at: string;
}

function assertValidStage(stage: string): asserts stage is ModelStage {
  if (!MODEL_STAGES.includes(stage as ModelStage)) {
    throw new StageInvalidError(stage);
  }
}

/**
 * Map a PostgREST/PG error from the SQL function back to our typed
 * error hierarchy. The function raises with `MESSAGE = '<TAG>: detail'`
 * so we look at the prefix.
 */
function mapRpcError(err: { message: string }): RegistryError {
  const msg = err.message ?? '';
  if (msg.startsWith('STAGE_INVALID:')) {
    return new StageInvalidError(msg.slice('STAGE_INVALID:'.length).trim());
  }
  if (msg.startsWith('VERSION_NOT_FOUND:')) {
    return new VersionNotFoundError(msg.slice('VERSION_NOT_FOUND:'.length).trim());
  }
  return new RegistryError('STAGE_TRANSITION_FAILED', err.message, err);
}

export async function transitionStage(
  db: SupabaseClient,
  input: TransitionStageInput,
): Promise<TransitionStageResult> {
  assertValidStage(input.toStage);

  // RBAC pre-check needs the current stage so the role decision uses
  // the *actual* (from, to) pair — demoting from production still
  // requires admin even though `to` is something tame like `staging`.
  const { data: current, error: readErr } = await db
    .from('ml_model_versions')
    .select('id, stage')
    .eq('id', input.versionId)
    .maybeSingle<{ id: string; stage: ModelStage }>();

  if (readErr) {
    throw new RegistryError('STAGE_TRANSITION_FAILED', readErr.message, readErr);
  }
  if (!current) throw new VersionNotFoundError(`id=${input.versionId}`);

  if (!canTransitionStage(input.role, current.stage, input.toStage)) {
    throw new InsufficientRoleError(
      input.role,
      `transition stage ${current.stage} → ${input.toStage}`,
      'production touches require admin tier',
    );
  }

  const { data, error } = await db.rpc('ml_transition_stage', {
    p_version_id:   input.versionId,
    p_to_stage:     input.toStage,
    p_comment:      input.comment ?? null,
    p_performed_by: input.performedBy ?? null,
  });

  if (error) throw mapRpcError(error);

  const row = pickRpcRow(data);
  if (!row) {
    throw new RegistryError(
      'STAGE_TRANSITION_FAILED',
      'ml_transition_stage returned no row',
    );
  }

  return {
    fromStage: row.from_stage,
    toStage: row.to_stage,
    transition: {
      id: row.transition_id,
      versionId: input.versionId,
      fromStage: row.from_stage,
      toStage: row.to_stage,
      comment: row.comment,
      performedBy: row.performed_by,
      performedAt: row.performed_at,
    },
  };
}

/**
 * RPC functions returning TABLE come back as an array; same shape works
 * whether supabase-js wraps it or hands us a single object.
 */
function pickRpcRow(raw: unknown): RpcRow | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return (raw[0] as RpcRow | undefined) ?? null;
  return raw as RpcRow;
}


// ──────────────────────────────────────────────────────────────────
// listTransitions — unchanged from PR5.1
// ──────────────────────────────────────────────────────────────────


export interface ListTransitionsInput {
  versionId: string;
  limit?: number;
}

export async function listTransitions(
  db: SupabaseClient,
  input: ListTransitionsInput,
): Promise<StageTransition[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 500);
  const { data, error } = await db
    .from('ml_model_stage_transitions')
    .select(TRANSITION_COLS)
    .eq('version_id', input.versionId)
    .order('performed_at', { ascending: false })
    .limit(limit)
    .returns<TransitionRow[]>();

  if (error) throw new RegistryError('STAGE_TRANSITION_FAILED', error.message, error);
  return (data ?? []).map(rowToTransition);
}


// ──────────────────────────────────────────────────────────────────
// Activity timeline (Tier 2.3)
// ──────────────────────────────────────────────────────────────────

export interface ModelTransitionEntry extends StageTransition {
  /** Joined from ml_model_versions so the UI can show "v3 archived"
   *  without an extra round-trip per row. */
  versionNumber: number;
}

export interface ListModelTransitionsInput {
  modelId: string;
  limit?: number;
}

/** All stage transitions for any version of a model, ordered most-
 *  recent-first. Powers the Activity timeline in Live deployment.
 *
 *  Two-step query (instead of a PostgREST embedded-resource filter)
 *  because `.eq('ml_model_versions.model_id', …)` over an `!inner`
 *  join was returning 500 in practice — PostgREST has known quirks
 *  with embedded-resource filters when the FK is detected via
 *  ambiguous paths. The two-round-trip cost is negligible at the
 *  cardinalities we see (≤ a few hundred transitions per model). */
export async function listModelTransitions(
  db: SupabaseClient,
  input: ListModelTransitionsInput,
): Promise<ModelTransitionEntry[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);

  // Step 1: version_id → version number map for this model. RLS scopes
  // versions to the caller's workspace, so unauthorized models return
  // an empty set and the second query is a no-op.
  const { data: versionRows, error: vErr } = await db
    .from('ml_model_versions')
    .select('id, version')
    .eq('model_id', input.modelId)
    .returns<Array<{ id: string; version: number }>>();

  if (vErr) throw new RegistryError('STAGE_TRANSITION_FAILED', vErr.message, vErr);
  if (!versionRows || versionRows.length === 0) return [];

  const versionToNumber = new Map(versionRows.map((r) => [r.id, r.version]));

  // Step 2: transitions for any of those versions. RLS again scopes
  // automatically via the version→model→workspace chain.
  const { data, error } = await db
    .from('ml_model_stage_transitions')
    .select(TRANSITION_COLS)
    .in('version_id', Array.from(versionToNumber.keys()))
    .order('performed_at', { ascending: false })
    .limit(limit)
    .returns<TransitionRow[]>();

  if (error) throw new RegistryError('STAGE_TRANSITION_FAILED', error.message, error);
  return (data ?? []).map((row) => ({
    ...rowToTransition(row),
    versionNumber: versionToNumber.get(row.version_id) ?? 0,
  }));
}
