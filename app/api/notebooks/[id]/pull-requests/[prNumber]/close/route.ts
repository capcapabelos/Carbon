// app/api/notebooks/[id]/pull-requests/[prNumber]/close/route.ts
//
// POST /api/notebooks/:id/pull-requests/:prNumber/close
//   Body: { reason?: string }   free-text justification, ≤ 4000 chars
//   → 200 { pullRequest }
//
// Move a PR from open → closed without merging. Idempotent on
// already-closed PRs (returns 200 with the same row). Rejects merged
// PRs with 409 PR_ALREADY_MERGED — the merged → closed transition
// is invalid in our state machine.
//
// Authorization: any workspace member with `write` permission can
// close. The branch protection refinement ("only the PR author or a
// workspace admin can close") is post-MVP — for now we trust the
// permission tier from requirePermission.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError, translateRpcError } from '@/lib/branches/errors';
import { getPullRequestById } from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type {
  ClosePullRequestRequest,
  ClosePullRequestResponse,
} from '@/lib/branches/types';

const MAX_REASON_BYTES = 4000;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; prNumber: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId, prNumber } = await params;
    if (!notebookId || !prNumber) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId and prNumber are required' },
        { status: 400 },
      );
    }

    // Body is optional. Empty / missing means "close without reason".
    let body: ClosePullRequestRequest = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as ClosePullRequestRequest;
      }
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }

    const reason = typeof body?.reason === 'string'
      ? body.reason.trim().slice(0, MAX_REASON_BYTES) || null
      : null;

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      // Tenancy gate before the RPC: surfaces PR_NOT_FOUND with the
      // right error shape (404 vs the RPC's would-be 500 if the
      // workspace mismatch slipped through).
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      // RPC handles the state-machine guards (already-closed → 200
      // idempotent, merged → 409). We pass the UUID, not the number.
      const { data: rpcRow, error: rpcErr } = await supabaseAdmin
        .rpc('close_pull_request', {
          p_pr_id:  pr.id,
          p_reason: reason,
          p_actor:  nb.actor,
        })
        .single<{ id: string }>();

      if (rpcErr) throw translateRpcError(rpcErr);
      if (!rpcRow?.id) {
        throw new BranchError('INTERNAL_ERROR', 'close_pull_request returned no row');
      }

      // Re-fetch with branch-name embeds for the canonical DTO.
      const fresh = await getPullRequestById(supabaseRLS, rpcRow.id);
      if (!fresh) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'PR was closed but could not be re-fetched',
        );
      }

      const res: ClosePullRequestResponse = { pullRequest: fresh };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
