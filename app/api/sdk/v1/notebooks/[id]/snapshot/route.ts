// app/api/sdk/v1/notebooks/[id]/snapshot/route.ts
//
// POST /api/sdk/v1/notebooks/:id/snapshot
//   Auth:  Authorization: Bearer <kernel JWT>   (NODE_API_TOKEN)
//   Body:  optional { branchId?: string, trigger?: SnapshotTrigger }
//   →      200 { snapshot: { id, notebookId, branchId, ... } }
//
// Why this exists
// ───────────────
// The Training Studio picker's Foundry-strict gate decides whether a
// notebook is publish-ready by scanning its latest snapshot in
// `notebook_cell_snapshots`. For that gate to mean "the user's latest
// edits", snapshots have to follow every save — which is what
// JupyterHub's `post_save_hook` is for. This endpoint is the
// server-to-server target that hook POSTs to on every .ipynb save.
//
// Auth + tenancy: the kernel token already binds (workspaceId,
// notebookId, userId, branchId). We don't accept a notebookId in the
// body — the URL must match the token's nb claim, otherwise the
// kernel is trying to snapshot someone else's notebook and we reject.
// Same logic for branchId: defaults to the token's branch claim;
// callers can override but must stay inside their workspace.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { setSdkRequestScope, withSdkInstrumentation } from '@/lib/sdk/instrumentation';
import { captureSnapshot, CellSnapshotError, type SnapshotTrigger } from '@/lib/notebooks/cellSnapshots';
import { getNotebookById } from '@/lib/notebooks/queries';

const ALLOWED_TRIGGERS: ReadonlyArray<SnapshotTrigger> = [
  'manual', 'pr_open', 'checkout', 'save_hook', 'merge',
];

interface RequestBody {
  /** Override the token's branch claim. Useful for the (rare) case where
   *  the hook fires while the notebook is on a branch the token doesn't
   *  know about (e.g. user just switched). Defaults to claims.br. */
  branchId?: string;
  /** Defaults to 'save_hook' — the canonical caller. Manual fetch from
   *  dev tools can pass 'manual'. */
  trigger?: SnapshotTrigger;
}

export const POST = withSdkInstrumentation(
  'POST /notebooks/:id/snapshot',
  async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;

    const { id: notebookId } = await params;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    // Tenancy gate: URL must match the kernel token's notebookId. The
    // kernel can't snapshot a notebook other than its own — same rule
    // as every other /api/sdk/v1/* surface that takes a notebook id.
    if (notebookId !== auth.claims.nb) {
      return sdkError(
        'AUTH_TOKEN_INVALID',
        `Token is bound to notebook ${auth.claims.nb}; cannot snapshot ${notebookId}.`,
      );
    }

    let body: RequestBody = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as RequestBody;
      }
    } catch {
      return sdkError('INVALID_INPUT', 'Body must be valid JSON if present.');
    }

    const branchId = body.branchId ?? auth.claims.br;
    if (!branchId) {
      return sdkError(
        'INVALID_INPUT',
        'No branchId in token claims and none supplied in body. Re-spawn the kernel to get a branch-aware token.',
      );
    }

    const trigger: SnapshotTrigger =
      body.trigger && ALLOWED_TRIGGERS.includes(body.trigger)
        ? body.trigger
        : 'save_hook';

    try {
      // We need the .ipynb path from the notebooks row. supabaseAdmin
      // bypasses RLS — auth + tenancy already guard this. The kernel
      // token's userId (`sub`) is the actor for the snapshot row.
      const notebook = await getNotebookById(supabaseAdmin, notebookId);
      if (!notebook.path) {
        return sdkError(
          'INVALID_INPUT',
          `Notebook ${notebookId} has no .ipynb path; cannot snapshot.`,
        );
      }

      const snapshot = await captureSnapshot(supabaseAdmin, {
        notebookId,
        branchId,
        actorClerkId: auth.claims.sub,
        notebookPath: notebook.path,
        trigger,
      });

      return NextResponse.json({
        snapshot: {
          id:               snapshot.id,
          notebookId:       snapshot.notebookId,
          branchId:         snapshot.branchId,
          capturedAt:       snapshot.capturedAt,
          capturedBy:       snapshot.capturedBy,
          trigger:          snapshot.trigger,
          cellCount:        snapshot.cellCount,
          totalSourceChars: snapshot.totalSourceChars,
        },
      }, { status: 200 });
    } catch (err) {
      if (err instanceof CellSnapshotError) {
        // Map captureSnapshot's internal codes to the SDK error union.
        // The user-facing message comes through verbatim.
        const code =
          err.code === 'NOTEBOOK_FILE_NOT_FOUND'   ? 'INVALID_INPUT' :
          err.code === 'NOTEBOOK_FILE_INVALID'     ? 'INVALID_INPUT' :
          'INTERNAL_ERROR';
        return sdkError(code, err.message);
      }
      // eslint-disable-next-line no-console
      console.error('[sdk/notebooks/snapshot]', err);
      return sdkError('INTERNAL_ERROR', 'Snapshot capture failed.');
    }
  },
);
