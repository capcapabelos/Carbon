// app/api/notebooks/[id]/pull-requests/[prNumber]/route.ts
//
// GET /api/notebooks/:id/pull-requests/:prNumber  → 200 { pullRequest }
//   Detail view of one PR. Extends the list-shape DTO with the full
//   head/base WorkspaceBranchDTO objects + a precomputed `mergeable`
//   flag the UI uses to enable / disable the Merge button.
//
//   `mergeable` is true iff:
//     · pr.state === 'open' AND
//     · headBranch.state === 'active' AND
//     · baseBranch.state === 'active'.
//   When false, `mergeBlockedReason` carries a human-readable
//   explanation suitable for the UI's tooltip / warning banner.
//
//   The expensive part of a PR review (the row-level diff) lives
//   in a separate endpoint (familia 3, 3.1) so this detail call
//   stays fast — useful when the UI mounts before the user clicks
//   into "View diff".

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError } from '@/lib/branches/errors';
import { getBranchById } from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type {
  PullRequestDetailDTO,
  PullRequestDetailResponse,
  WorkspaceBranchDTO,
} from '@/lib/branches/types';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; prNumber: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, prNumber } = await params;
    if (!notebookId || !prNumber) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and prNumber are required' },
        { status: 400 },
      );
    }

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      // Fetch both branches. Parallel — independent PK lookups.
      const [headBranch, baseBranch] = await Promise.all([
        getBranchById(supabaseRLS, pr.headBranchId),
        getBranchById(supabaseRLS, pr.baseBranchId),
      ]);

      if (!headBranch || !baseBranch) {
        // Should not happen — FKs guarantee both exist. If it does,
        // the row is corrupted; surface as INTERNAL_ERROR rather
        // than a misleading 404 on the PR.
        throw new BranchError(
          'INTERNAL_ERROR',
          `PR ${pr.id} references missing branches (head=${!!headBranch}, base=${!!baseBranch})`,
        );
      }

      const { mergeable, reason } = computeMergeability(pr.state, headBranch, baseBranch);

      const detail: PullRequestDetailDTO = {
        ...pr,
        headBranch,
        baseBranch,
        mergeable,
        mergeBlockedReason: reason,
      };

      const res: PullRequestDetailResponse = { pullRequest: detail };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

/**
 * Decide whether this PR is in a state where the merge endpoint
 * would succeed if called RIGHT NOW.
 *
 * Pure function so the same logic can be unit-tested without DB.
 * Callers (UI / tests) get the same answer the merge handler will
 * give them — no surprise 409 on the merge button click.
 */
function computeMergeability(
  prState: 'open' | 'merged' | 'closed',
  head: WorkspaceBranchDTO,
  base: WorkspaceBranchDTO,
): { mergeable: boolean; reason: string | null } {
  if (prState === 'merged') {
    return { mergeable: false, reason: 'PR is already merged' };
  }
  if (prState === 'closed') {
    return { mergeable: false, reason: 'PR is closed; reopen by creating a new one' };
  }
  if (head.state !== 'active') {
    return {
      mergeable: false,
      reason: `head branch "${head.name}" is ${head.state}; merge would have nothing to apply`,
    };
  }
  if (base.state !== 'active') {
    return {
      mergeable: false,
      reason: `base branch "${base.name}" is ${base.state}; cannot merge into a non-active branch`,
    };
  }
  return { mergeable: true, reason: null };
}
