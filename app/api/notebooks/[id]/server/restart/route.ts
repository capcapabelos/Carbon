// app/api/notebooks/[id]/server/restart/route.ts
//
// POST /api/notebooks/:id/server/restart
//
// Pause then resume the caller's named server in one operation. Both
// halves are idempotent — pause swallows 404 ("never running"), and
// provision short-circuits if already ready — so a restart against a
// missing/paused/running server all converge to "running" without
// surprises.
//
// Lives at its own route so the verb is unambiguous: POST on
// .../server means "ensure running"; restart means "tear down then
// bring back up". Mixing them via a query param would invite
// ambiguity in logs and tests.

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
      // Tear down — pause is idempotent so 404 / already-stopped
      // both succeed silently.
      await pauseNamedServer({
        clerkUserId: ctx.userId,
        notebookId: id,
      });
      // Bring back up — populates auth_state then spawns the named
      // server. Same notebook_dir as before because the server name
      // is stable (= notebook UUID).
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
