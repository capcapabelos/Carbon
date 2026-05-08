// lib/branches/resolveNotebook.ts
//
// Common preamble for every /api/notebooks/:id/branches/* handler.
//
// Each handler needs four things before it can do anything useful:
//   1. The Clerk session (covered by requirePermission upstream).
//   2. The notebook row (to derive workspace_id + verify the
//      caller's workspace context matches it).
//   3. The notebook's current_branch_id (for checkout / list
//      "active" markers).
//   4. The branch row when the route is :branchId-scoped.
//
// Rather than reproduce the same `getNotebookById` + workspace
// guard + branch lookup in five handlers, we expose two helpers:
//
//   resolveNotebookForBranches(notebookId, ctx) → NotebookContext
//   resolveBranchInNotebook(branchId, notebookCtx) → WorkspaceBranchDTO
//
// Both throw typed BranchError so the handler's catch+
// branchErrorResponse pipeline turns them into proper HTTP.

import type { SupabaseClient } from '@supabase/supabase-js';

import type { WorkspaceContext } from '@/lib/graphs/auth';
import { getNotebookById } from '@/lib/notebooks/queries';
import { NotebookError, NotebookNotFoundError } from '@/lib/notebooks/errors';

import { BranchError } from './errors';
import { getBranchById, getPullRequestByNumber } from './queries';
import type { PullRequestDTO, WorkspaceBranchDTO } from './types';

export interface NotebookContext {
  /** The notebook id from the URL. */
  notebookId: string;
  /** Workspace_id resolved from the notebook row. Used everywhere
   *  downstream (RPC calls, RLS, etc.). Always equals the caller's
   *  ctx.workspaceId — we verify and reject WORKSPACE_MISMATCH if
   *  the notebook lives elsewhere. */
  workspaceId: string;
  /** The notebook's currently checked-out branch id. UI uses this
   *  to mark the active branch in BranchesView. */
  currentBranchId: string;
  /** Clerk user id of the caller. */
  actor: string;
}

/**
 * Look up the notebook + verify the caller can address it. Returns
 * the context every branches handler needs as its first step.
 *
 * Throws BranchError with one of:
 *   · NOTEBOOK_NOT_FOUND   (RLS hides it or id doesn't exist)
 *   · WORKSPACE_MISMATCH   (notebook in a different workspace)
 *   · INTERNAL_ERROR       (DB lookup failed)
 */
export async function resolveNotebookForBranches(
  db: SupabaseClient,
  notebookId: string,
  ctx: WorkspaceContext,
): Promise<NotebookContext> {
  let notebook;
  try {
    notebook = await getNotebookById(db, notebookId);
  } catch (err) {
    if (err instanceof NotebookNotFoundError) {
      throw new BranchError('NOTEBOOK_NOT_FOUND', `notebook ${notebookId} not found`);
    }
    if (err instanceof NotebookError) {
      throw new BranchError('INTERNAL_ERROR', err.message, { cause: err });
    }
    throw err;
  }

  // Hard tenancy gate. requirePermission gave us the caller's
  // workspace; the notebook must live in it.
  if (notebook.workspaceId !== ctx.workspaceId) {
    throw new BranchError(
      'WORKSPACE_MISMATCH',
      'notebook does not belong to the caller\'s workspace',
    );
  }

  // current_branch_id is NOT NULL since 20260653 + the
  // notebooks_default_to_main_branch trigger guarantees the
  // invariant on every INSERT. Defence in depth: a missing value
  // here means schema corruption — surface explicitly.
  if (!notebook.currentBranchId) {
    throw new BranchError(
      'INTERNAL_ERROR',
      `notebook ${notebookId} has no current_branch_id — schema invariant violated`,
    );
  }

  return {
    notebookId,
    workspaceId: notebook.workspaceId,
    currentBranchId: notebook.currentBranchId,
    actor: ctx.userId,
  };
}

/**
 * Resolve a branch by id under the notebook's workspace. Verifies
 * the branch exists AND belongs to the same workspace as the
 * notebook (defence in depth — the SQL FK already enforces
 * cross-workspace can't happen, but we want a clean 404 vs 403
 * rather than a confused 500).
 *
 * Throws:
 *   · BRANCH_NOT_FOUND      (RLS hides it / id missing)
 *   · WORKSPACE_MISMATCH    (cross-workspace attempt)
 */
export async function resolveBranchInNotebook(
  db: SupabaseClient,
  branchId: string,
  notebookCtx: NotebookContext,
): Promise<WorkspaceBranchDTO> {
  const branch = await getBranchById(db, branchId);
  if (!branch) {
    throw new BranchError('BRANCH_NOT_FOUND', `branch ${branchId} not found`);
  }
  if (branch.workspaceId !== notebookCtx.workspaceId) {
    throw new BranchError(
      'WORKSPACE_MISMATCH',
      'branch belongs to a different workspace than the notebook',
    );
  }
  return branch;
}

/**
 * Resolve a PR by its per-workspace `number` under the notebook's
 * workspace. The number is what the URL carries (`PR #142`); the
 * UUID is the internal id. Mirrors resolveBranchInNotebook in
 * shape — handlers `try { ... } catch (err) { branchErrorResponse(err) }`.
 *
 * Throws:
 *   · INVALID_INPUT   (number is not a positive integer)
 *   · PR_NOT_FOUND    (no row matches under the workspace)
 */
export async function resolvePullRequestInNotebook(
  db: SupabaseClient,
  prNumberRaw: string,
  notebookCtx: NotebookContext,
): Promise<PullRequestDTO> {
  const prNumber = Number(prNumberRaw);
  if (!Number.isFinite(prNumber) || !Number.isInteger(prNumber) || prNumber < 1) {
    throw new BranchError(
      'INVALID_INPUT',
      `PR number must be a positive integer (got ${JSON.stringify(prNumberRaw)})`,
    );
  }

  const pr = await getPullRequestByNumber(db, notebookCtx.workspaceId, prNumber);
  if (!pr) {
    throw new BranchError(
      'PR_NOT_FOUND',
      `PR #${prNumber} not found in this workspace`,
    );
  }
  return pr;
}
