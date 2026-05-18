// app/api/notebooks/[id]/pull-requests/[prNumber]/merge/route.ts
//
// POST /api/notebooks/:id/pull-requests/:prNumber/merge
//   Body: { commitMessage?: string }   reserved; ignored MVP
//   → 200 { pullRequest, summary }
//
// Atomic head→base promotion. Calls `merge_pull_request` (RPC) which
// inside one transaction:
//   1. FOR UPDATE locks the PR + both branches.
//   2. Iterates every dataset on head's overlay.
//   3. Routes each dataset's rows to dataset_rows (when base = main)
//      or dataset_branch_rows (when base is a non-default branch).
//   4. Mints one sdk_dataset_transactions row per dataset on base.
//   5. Marks head as state='merged' + PR as state='merged'.
//
// All-or-nothing — any per-dataset error rolls back the entire merge
// and the PR remains 'open' so the caller can retry.
//
// On success we re-fetch the PR via getPullRequestById to return the
// canonical post-merge DTO (state, merged_at, merged_by,
// merge_transaction_ids) with branch-name embeds.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError, translateRpcError } from '@/lib/branches/errors';
import { getBranchById, getPullRequestById } from '@/lib/branches/queries';
import {
  resolveNotebookForBranches,
  resolvePullRequestInNotebook,
} from '@/lib/branches/resolveNotebook';
import type {
  MergePullRequestRequest,
  MergePullRequestResponse,
} from '@/lib/branches/types';

/** Roles that may merge into a protected branch. `editor` (the default
 *  write tier) cannot. Aligned with `roleHasPermission(role, 'admin')`
 *  in `lib/graphs/auth.ts` — kept inline here so this route doesn't
 *  reach into the permission matrix for one specific decision. */
const PROTECTED_BRANCH_MERGE_ROLES: ReadonlyArray<string> = ['owner', 'admin'];

interface MergeRpcRow {
  ok:                    boolean;
  pr_id:                 string;
  merged_dataset_count:  number;
  merge_transaction_ids: string[];
  base_was_default:      boolean;
}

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

    // Body is optional — empty is the standard case.
    let body: MergePullRequestRequest = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as MergePullRequestRequest;
      }
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }
    void body;  // commitMessage reserved for post-MVP

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      // Tenancy gate before the RPC: clean 404 if the PR doesn't
      // belong to this workspace, and gives us the UUID for the RPC
      // (which takes the id, not the per-workspace number).
      const pr = await resolvePullRequestInNotebook(supabaseRLS, prNumber, nb);

      // Protected-branch gate. If the target (base) branch is marked
      // protected, only owners/admins may merge into it. Editors
      // (default write tier) still see the PR + diff but get a clean
      // 403 BRANCH_PROTECTED here rather than a generic Forbidden.
      const baseBranch = await getBranchById(supabaseRLS, pr.baseBranchId);
      if (baseBranch?.isProtected && !PROTECTED_BRANCH_MERGE_ROLES.includes(ctx.role)) {
        return NextResponse.json(
          {
            error: 'BRANCH_PROTECTED',
            message:
              `'${baseBranch.name}' is protected; only owners/admins can merge into it.`,
          },
          { status: 403 },
        );
      }

      const { data: rpcRow, error: rpcErr } = await supabaseAdmin
        .rpc('merge_pull_request', {
          p_pr_id: pr.id,
          p_actor: nb.actor,
        })
        .single<MergeRpcRow>();

      if (rpcErr) throw translateRpcError(rpcErr);
      if (!rpcRow || rpcRow.ok !== true) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'merge_pull_request returned an unexpected shape',
        );
      }

      // Re-fetch with branch-name embeds for the canonical DTO. The
      // RPC's first column is `ok` not the row — we need the new
      // state/merged_at/etc. from the table itself.
      const fresh = await getPullRequestById(supabaseRLS, pr.id);
      if (!fresh) {
        throw new BranchError(
          'INTERNAL_ERROR',
          'PR was merged but could not be re-fetched',
        );
      }

      const res: MergePullRequestResponse = {
        pullRequest: fresh,
        summary: {
          mergedDatasetCount:  rpcRow.merged_dataset_count,
          mergeTransactionIds: rpcRow.merge_transaction_ids ?? [],
          baseWasDefault:      rpcRow.base_was_default,
        },
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
