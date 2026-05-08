// app/api/notebooks/[id]/pull-requests/[prNumber]/diff/route.ts
//
// GET /api/notebooks/:id/pull-requests/:prNumber/diff
//   → 200 { pullRequest, diff: DatasetDiffDTO[] }
//
// Read-only summary that powers PullRequestDiffView. Wraps the
// `compute_pr_diff` RPC (read-only, STABLE SECURITY DEFINER) and
// echoes the PR header back so the UI can render the title/branch
// labels from one round-trip even when the user lands directly on
// the diff URL.
//
// The expensive part — per-row JSON diffs of dataset contents — is
// not in scope for MVP and remains a post-merge concern (rendered
// client-side from the dataset preview API). This endpoint stays
// fast: one RPC + zero row-level work.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { computePullRequestDiff } from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type { PullRequestDiffResponse } from '@/lib/branches/types';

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

      // RPC is SECURITY DEFINER; calling via supabaseAdmin avoids any
      // confusion with RLS context propagation (we already gated by
      // resolving the PR through the RLS-aware path above).
      const diff = await computePullRequestDiff(supabaseAdmin, pr.id);

      const res: PullRequestDiffResponse = {
        pullRequest: {
          id:             pr.id,
          number:         pr.number,
          state:          pr.state,
          headBranchId:   pr.headBranchId,
          headBranchName: pr.headBranchName,
          baseBranchId:   pr.baseBranchId,
          baseBranchName: pr.baseBranchName,
        },
        diff,
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
