// app/api/notebooks/[id]/server/route.ts
//
// Lifecycle endpoints for the notebook artifact's JupyterHub named
// server. Each user of the workspace owns their own named server
// for the same artifact (Hub `users/<u>/servers/<notebookId>`),
// sharing the per-artifact filesystem at /workspace/<ws>/<notebookId>/.
//
//   GET    /api/notebooks/:id/server   → { status, pending }
//   POST   /api/notebooks/:id/server   → resume (idempotent)
//   DELETE /api/notebooks/:id/server   → pause (no remove)
//
// Restart lives at ./restart/route.ts so the verb stays unambiguous —
// POST here means "make sure it's running"; restart is its own thing.
//
// Every handler returns the FRESH status after the operation so the
// frontend can update its lifecycle state machine in a single
// round-trip instead of issuing a follow-up GET.

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import {
  getNamedServerStatus,
  pauseNamedServer,
  provisionNotebookServer,
} from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

// ─────────────────────────────────────────────────────────────────
// Shared error handling — every handler maps HubError → 502 (the
// upstream spoke is reachable but rejected us) and anything else →
// 500. notebookErrorResponse already handles DB-side notebook errors
// (404 / 403) so we only need this for Hub failures.
// ─────────────────────────────────────────────────────────────────

function hubErrorResponse(err: unknown): NextResponse {
  if (err instanceof HubError) {
    return NextResponse.json(
      { error: err.code, message: err.message },
      { status: 502 },
    );
  }
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'internal_error', message },
    { status: 500 },
  );
}

// ─────────────────────────────────────────────────────────────────
// GET — read the lifecycle status for the caller's named server.
// ─────────────────────────────────────────────────────────────────

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    // RLS-gated existence check; 404 if the artifact is hidden from
    // the caller. Status is meaningless if you can't see the row.
    try {
      await getNotebookById(supabaseRLS, id);
    } catch (err) {
      return notebookErrorResponse(err);
    }

    try {
      const info = await getNamedServerStatus({
        clerkUserId: ctx.userId,
        notebookId: id,
      });
      return NextResponse.json(info);
    } catch (err) {
      return hubErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// POST — resume (provision + ensure running). Idempotent:
// `provisionNotebookServer` short-circuits if the server is already
// ready, so calling this on an already-running server is a no-op
// from the user's perspective.
// ─────────────────────────────────────────────────────────────────

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      await getNotebookById(supabaseRLS, id);
    } catch (err) {
      return notebookErrorResponse(err);
    }

    const { getToken } = await auth();
    const userToken = await getToken();
    if (!userToken) {
      return NextResponse.json(
        {
          error: 'no_clerk_token',
          message: 'Could not obtain a session JWT to spawn Jupyter on the user\'s behalf.',
        },
        { status: 401 },
      );
    }

    try {
      await provisionNotebookServer({
        clerkUserId: ctx.userId,
        clerkUserToken: userToken,
        notebookId: id,
      });
      const info = await getNamedServerStatus({
        clerkUserId: ctx.userId,
        notebookId: id,
      });
      return NextResponse.json(info);
    } catch (err) {
      return hubErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// DELETE — pause. Stops the named server WITHOUT removing the Hub
// record, so a subsequent POST resumes the SAME server (and thus
// the same notebook_dir on disk). For hard-delete of the artifact
// itself, see /api/notebooks/[id] DELETE which uses ?remove=true.
// ─────────────────────────────────────────────────────────────────

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      await getNotebookById(supabaseRLS, id);
    } catch (err) {
      return notebookErrorResponse(err);
    }

    try {
      await pauseNamedServer({
        clerkUserId: ctx.userId,
        notebookId: id,
      });
      const info = await getNamedServerStatus({
        clerkUserId: ctx.userId,
        notebookId: id,
      });
      return NextResponse.json(info);
    } catch (err) {
      return hubErrorResponse(err);
    }
  });
}
