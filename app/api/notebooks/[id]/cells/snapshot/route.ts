// app/api/notebooks/[id]/cells/snapshot/route.ts
//
// POST /api/notebooks/:id/cells/snapshot
//   Body: { branchId: string, trigger?: SnapshotTrigger }
//   → 200 { snapshot: { id, notebookId, branchId, capturedAt, ... } }
//
// Captures the current state of the notebook's .ipynb file (read
// from the user's JupyterHub server) as an immutable snapshot row
// keyed to the given branch.
//
// Phase 4.0 — manual trigger. Future:
//   • Auto-snapshot on PR open (already wired in pull-requests POST)
//   • Auto-snapshot on checkout (post-MVP — needs save-before-switch)
//   • Auto-snapshot on JupyterHub save (post-MVP — requires hub hook)
//
// Authorization: write tier. Snapshotting is non-destructive but
// touches the user's named server (reads the .ipynb) so view-only
// users can't do it.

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
  CaptureCellSnapshotRequest,
  CaptureCellSnapshotResponse,
} from '@/lib/branches/types';
import { captureSnapshot, CellSnapshotError, type SnapshotTrigger } from '@/lib/notebooks/cellSnapshots';
import { getNotebookById } from '@/lib/notebooks/queries';

const ALLOWED_TRIGGERS: ReadonlyArray<SnapshotTrigger> = [
  'manual', 'pr_open', 'checkout', 'save_hook', 'merge',
];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'notebookId is required' },
        { status: 400 },
      );
    }

    let body: CaptureCellSnapshotRequest;
    try {
      body = (await req.json()) as CaptureCellSnapshotRequest;
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'body must be valid JSON' },
        { status: 400 },
      );
    }

    const trigger: SnapshotTrigger =
      body.trigger && ALLOWED_TRIGGERS.includes(body.trigger)
        ? body.trigger
        : 'manual';

    try {
      const nb = await resolveNotebookForBranches(supabaseRLS, notebookId, ctx);
      // We need the .ipynb path. getNotebookById returns it on the
      // resolved row (NotebookContext doesn't carry it because most
      // branch handlers don't need the path).
      const notebook = await getNotebookById(supabaseRLS, notebookId);
      if (!notebook.path) {
        throw new BranchError(
          'INTERNAL_ERROR',
          `notebook ${notebookId} has no .ipynb path; cannot snapshot`,
        );
      }

      // Default branchId to the notebook's current branch — the
      // common case is "snapshot the branch I'm working on". Caller
      // can still pin a specific branch (manual UI testing, PR open).
      // Tenancy gate on the branch — surfaces a clean 404 if the
      // caller tries to snapshot under a branch they don't see.
      const branchId =
        (body?.branchId && typeof body.branchId === 'string')
          ? body.branchId
          : notebook.currentBranchId;
      if (!branchId) {
        return NextResponse.json(
          { error: 'INVALID_INPUT', message: 'no branchId in body and notebook has no current_branch_id' },
          { status: 400 },
        );
      }
      await resolveBranchInNotebook(supabaseRLS, branchId, nb);

      const snapshot = await captureSnapshot(supabaseAdmin, {
        notebookId,
        branchId,
        actorClerkId: nb.actor,
        notebookPath: notebook.path,
        trigger,
      });

      const res: CaptureCellSnapshotResponse = {
        snapshot: {
          id:                 snapshot.id,
          notebookId:         snapshot.notebookId,
          branchId:           snapshot.branchId,
          capturedAt:         snapshot.capturedAt,
          capturedBy:         snapshot.capturedBy,
          trigger:            snapshot.trigger,
          cellCount:          snapshot.cellCount,
          totalSourceChars:   snapshot.totalSourceChars,
        },
      };
      return NextResponse.json(res, { status: 200 });
    } catch (err) {
      // Surface CellSnapshotError codes cleanly so the UI can show
      // "open the notebook to create it" instead of a generic 500.
      if (err instanceof CellSnapshotError) {
        const status =
          err.code === 'NOTEBOOK_FILE_NOT_FOUND'  ? 404 :
          err.code === 'NOTEBOOK_FILE_UNREACHABLE' ? 502 :
          err.code === 'NOTEBOOK_FILE_INVALID'    ? 422 :
          500;
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status },
        );
      }
      return branchErrorResponse(err);
    }
  });
}
