// app/api/notebooks/[id]/pull-requests/[prNumber]/cell-diff/route.ts
//
// GET /api/notebooks/:id/pull-requests/:prNumber/cell-diff
//   → 200 { pullRequest, headSnapshotAt, baseSnapshotAt,
//           missingSnapshots, diff: CellDiffEntryDTO[] }
//
// Returns the cell-level diff for a PR. The diff is computed from
// the most recent snapshot per branch (head + base). If a side has
// no snapshot yet (e.g. the PR pre-dates Phase 4.0, or the .ipynb
// was unreachable at PR-open time), `missingSnapshots` flips to
// true and `diff` may be partial. The UI shows guidance to capture
// a snapshot manually in that case.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { getBranchById } from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type { PullRequestCellDiffResponse } from '@/lib/branches/types';
import {
  diffCells,
  getLatestSnapshot,
} from '@/lib/notebooks/cellSnapshots';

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

      // Pull the two snapshots in parallel.
      const [headSnap, baseSnap, headBranch, baseBranch] = await Promise.all([
        getLatestSnapshot(supabaseAdmin, notebookId, pr.headBranchId),
        getLatestSnapshot(supabaseAdmin, notebookId, pr.baseBranchId),
        getBranchById(supabaseRLS, pr.headBranchId),
        getBranchById(supabaseRLS, pr.baseBranchId),
      ]);

      const missingSnapshots = headSnap === null || baseSnap === null;

      // Diff what we can. When one side is missing, fall back to
      // treating that side as empty — every cell on the present side
      // shows as 'added' (or 'removed' depending on which side
      // missing). This gives the user something useful instead of a
      // blank screen, while `missingSnapshots=true` lets the UI
      // explain the caveat.
      const diff = diffCells(headSnap?.cells ?? [], baseSnap?.cells ?? []);

      const res: PullRequestCellDiffResponse = {
        pullRequest: {
          id:              pr.id,
          number:          pr.number,
          state:           pr.state,
          headBranchId:    pr.headBranchId,
          headBranchName:  headBranch?.name ?? pr.headBranchName,
          baseBranchId:    pr.baseBranchId,
          baseBranchName:  baseBranch?.name ?? pr.baseBranchName,
        },
        headSnapshotAt:   headSnap?.capturedAt ?? null,
        baseSnapshotAt:   baseSnap?.capturedAt ?? null,
        missingSnapshots,
        diff,
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
