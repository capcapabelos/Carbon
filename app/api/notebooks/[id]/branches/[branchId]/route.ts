// app/api/notebooks/[id]/branches/[branchId]/route.ts
//
// GET    /api/notebooks/:id/branches/:branchId  → 200 { branch }
//   Detail view of one branch with denormalised stats
//   (override count, total overlay rows, open PR counts as
//   head/base, active notebook count). The UI uses this to render
//   the branch detail card (out-of-MVP carcasa, but the endpoint
//   is shipped now so the data is available the moment the view
//   ships).
//
// DELETE /api/notebooks/:id/branches/:branchId  → 200 { branch }
//   Archive (terminal-state) a branch. The branch row is preserved
//   for audit; its overlays are reaped after a 30d TTL by
//   reap_archived_branch_overlays (migration 20260657). Rejects:
//     · 403 BRANCH_PROTECTED        (main can never be archived)
//     · 409 BRANCH_HAS_OPEN_PRS     (referenced as head or base)
//     · 409 BRANCH_HAS_ACTIVE_NOTEBOOKS (some notebook checked out
//                                        on this branch)
//     · 404 BRANCH_NOT_FOUND
//   Idempotent: archiving an already-archived branch returns 200
//   with the same row (RPC handles this).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError, translateRpcError } from '@/lib/branches/errors';
import { getBranchDetail, rowToBranch, type WorkspaceBranchRow } from '@/lib/branches/queries';
import {
  resolveBranchInNotebook,
  resolveNotebookForBranches,
} from '@/lib/branches/resolveNotebook';
import type {
  ArchiveBranchResponse,
  BranchDetailResponse,
} from '@/lib/branches/types';

// ─────────────────────────────────────────────────────────────────
// GET — branch detail with stats
// ─────────────────────────────────────────────────────────────────

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; branchId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, branchId } = await params;
    if (!notebookId || !branchId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and branchId are required' },
        { status: 400 },
      );
    }

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);

      // Verify the branch exists in the notebook's workspace before
      // computing stats. resolveBranchInNotebook throws BRANCH_NOT_FOUND
      // / WORKSPACE_MISMATCH cleanly.
      await resolveBranchInNotebook(supabaseRLS, branchId, nb);

      const detail = await getBranchDetail(supabaseRLS, branchId);
      if (!detail) {
        // Race: branch was archived + reaped between the resolve
        // and the detail fetch. Surface as 404.
        throw new BranchError('BRANCH_NOT_FOUND', `branch ${branchId} not found`);
      }

      const res: BranchDetailResponse = { branch: detail };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// DELETE — archive
// ─────────────────────────────────────────────────────────────────

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; branchId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, branchId } = await params;
    if (!notebookId || !branchId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and branchId are required' },
        { status: 400 },
      );
    }

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      // Tenancy gate before the RPC. We don't NEED it (the RPC
      // would also reject), but doing it here gives the caller the
      // right error shape (WORKSPACE_MISMATCH 403 vs the RPC's
      // BRANCH_NOT_FOUND 404 when the branch is in another ws).
      await resolveBranchInNotebook(supabaseRLS, branchId, nb);

      const { data, error } = await supabaseAdmin
        .rpc('archive_workspace_branch', {
          p_branch_id: branchId,
          p_actor:     nb.actor,
        })
        .single<WorkspaceBranchRow>();

      if (error) throw translateRpcError(error);
      if (!data) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'archive_workspace_branch returned no row',
        );
      }

      const res: ArchiveBranchResponse = { branch: rowToBranch(data) };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
