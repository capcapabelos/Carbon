// app/api/notebooks/[id]/branches/[branchId]/checkout/route.ts
//
// POST /api/notebooks/:id/branches/:branchId/checkout
//   Body: { respawnKernel?: boolean }   default true
//   → 200 { notebook: {id, currentBranchId}, respawned, kernelTokenInvalidated }
//
// "git checkout" for a notebook. Updates the notebook's
// `current_branch_id` AND (by default) stops + removes the
// JupyterHub named server backing the notebook so the next user
// interaction triggers a fresh spawn. The fresh spawn re-runs the
// pre-spawn hook, which reads the new `current_branch_id`, mints
// a kernel JWT pinned to that branch, and injects NODE_BRANCH_ID
// into the kernel env.
//
// Why force the respawn:
//   The currently-running kernel (if any) holds a JWT minted with
//   the OLD branch claim. Letting it keep going means SDK calls
//   from that kernel still operate on the old branch's overlays —
//   the user changed branches but the data layer didn't notice.
//   Stopping the named server forces a clean restart and a clean
//   token. This is exactly the git/IDE checkout mental model.
//
// `respawnKernel: false` is reserved for tests and advanced flows
// (e.g. an automation that wants to flip the pointer without
// disturbing a currently-streaming read). Surfaced as opt-out, not
// opt-in, because skipping the respawn is the unsafe default.
//
// Idempotent on a same-branch checkout (returns 200 with
// respawned=false and the column unchanged).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import { branchErrorResponse } from '@/lib/branches/api-error';
import { BranchError } from '@/lib/branches/errors';
import {
  resolveBranchInNotebook,
  resolveNotebookForBranches,
} from '@/lib/branches/resolveNotebook';
import type {
  CheckoutBranchRequest,
  CheckoutBranchResponse,
} from '@/lib/branches/types';
import { stopNotebookServer } from '@/lib/notebooks/jupyterContents';
import {
  HubError,
  HubNotFoundError,
} from '@/lib/notebooks/jupyterContents.errors';

export async function POST(
  req: NextRequest,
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

    // Body is optional — empty / missing means defaults.
    let body: CheckoutBranchRequest = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) body = JSON.parse(text) as CheckoutBranchRequest;
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body is not valid JSON' },
        { status: 400 },
      );
    }
    const respawnKernel = body.respawnKernel !== false;  // default true

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      const branch = await resolveBranchInNotebook(supabaseRLS, branchId, nb);

      // State gate: refuse checkout to a non-active branch. The UI
      // shouldn't list these as targets but defence in depth.
      if (branch.state !== 'active') {
        throw new BranchError(
          'BRANCH_NOT_ACTIVE',
          `cannot check out a ${branch.state} branch`,
        );
      }

      // Idempotent same-branch checkout — bail out without
      // touching the Hub.
      if (branchId === nb.currentBranchId) {
        const res: CheckoutBranchResponse = {
          notebook: { id: notebookId, currentBranchId: branchId },
          respawned: false,
          kernelTokenInvalidated: false,
        };
        return NextResponse.json(res, { status: 200 });
      }

      // Flip the pointer. service-role write because the
      // notebooks_update RLS policy requires the caller to "own"
      // the row — workspace membership already verified in
      // resolveNotebookForBranches.
      const { error: updErr } = await supabaseAdmin
        .from('notebooks')
        .update({ current_branch_id: branchId })
        .eq('id', notebookId);

      if (updErr) {
        throw new BranchError(
          'INTERNAL_ERROR',
          `notebook current_branch_id update failed: ${updErr.message}`,
          { cause: updErr },
        );
      }

      let respawned = false;
      let kernelTokenInvalidated = false;

      if (respawnKernel) {
        // Stop + remove the named server. The next time the user
        // hits the iframe, JupyterLab triggers a fresh spawn that
        // re-runs pre_spawn_hook → reads notebooks.current_branch_id
        // → mints a kernel JWT pinned to the new branch.
        try {
          await stopNotebookServer({
            clerkUserId: nb.actor,
            notebookId,
          });
          respawned = true;
          kernelTokenInvalidated = true;
        } catch (err) {
          if (err instanceof HubNotFoundError) {
            // Server wasn't registered to begin with (user never
            // opened the notebook in this session). The next spawn
            // will pick up the new branch organically — that's
            // exactly the success path we wanted.
            respawned = false;
            kernelTokenInvalidated = false;
          } else if (err instanceof HubError) {
            // Hub is reachable but rejected the stop (5xx, 502).
            // The pointer flip succeeded but the running kernel
            // still has the OLD branch in its JWT. Surface as a
            // partial success — the UI should warn the user that
            // the kernel needs a manual restart to pick up the
            // new branch.
            //
            // We deliberately return 200 (not 502) because the
            // logical operation succeeded; the diagnostic field
            // tells the caller to take action.
            // eslint-disable-next-line no-console
            console.error('[branches/checkout] hub stop failed but pointer flipped', {
              notebookId,
              branchId,
              error: err.code,
              message: err.message,
            });
            respawned = false;
            kernelTokenInvalidated = false;
          } else {
            throw err;  // unknown — bubble through branchErrorResponse
          }
        }
      }

      const res: CheckoutBranchResponse = {
        notebook: { id: notebookId, currentBranchId: branchId },
        respawned,
        kernelTokenInvalidated,
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      return branchErrorResponse(err);
    }
  });
}
