// app/api/notebooks/[id]/pull-requests/[prNumber]/reopen/route.ts
//
// POST /api/notebooks/:id/pull-requests/:prNumber/reopen
//   Body: { reopenedReason?: string }   reserved; ignored MVP
//   → 200 { pullRequest }
//
// Move a PR from closed → open. Idempotent on already-open PRs
// (returns 200 with the same row). Rejects merged PRs with 409
// PR_ALREADY_MERGED — that transition is terminal in our state
// machine.
//
// Authorization: same `write` floor as close. Workspace admins
// don't need a higher tier to reopen — reopening a previously
// closed PR is a recoverable user action, not a destructive one.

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
  ReopenPullRequestRequest,
  ReopenPullRequestResponse,
} from '@/lib/branches/types';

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

    // Body is optional today (reopenedReason reserved for post-MVP).
    let body: ReopenPullRequestRequest = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as ReopenPullRequestRequest;
      }
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }
    void body;  // reopenedReason reserved

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      // Tenancy gate before the RPC — surfaces a clean 404 if the PR
      // belongs to a different workspace.
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      // RPC handles the state-machine guards (already-open → 200
      // idempotent, merged → 409). We pass the UUID, not the number.
      const { data: rpcRow, error: rpcErr } = await supabaseAdmin
        .rpc('reopen_pull_request', {
          p_pr_id: pr.id,
          p_actor: nb.actor,
        })
        .single<{ id: string }>();

      if (rpcErr) throw translateRpcError(rpcErr);
      if (!rpcRow?.id) {
        throw new BranchError('INTERNAL_ERROR', 'reopen_pull_request returned no row');
      }

      // Re-fetch with branch-name embeds for the canonical DTO.
      const fresh = await getPullRequestById(supabaseRLS, rpcRow.id);
      if (!fresh) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'PR was reopened but could not be re-fetched',
        );
      }

      const res: ReopenPullRequestResponse = { pullRequest: fresh };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
