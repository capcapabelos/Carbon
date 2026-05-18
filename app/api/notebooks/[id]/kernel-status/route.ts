// app/api/notebooks/[id]/kernel-status/route.ts
//
// GET /api/notebooks/:id/kernel-status
//
// Lightweight proxy that returns the lifecycle status of the
// JupyterHub named-server backing a notebook artifact.
//
// Response:
//   { status: 'running' | 'paused' | 'resuming' | 'pausing' }
//
// Used by useHubBridge on the client for adaptive polling:
//   • 2 s while running
//   • 10 s while idle / pausing
//   • 30 s while paused / dead
//
// Auth: requirePermission('view') — any workspace member can check
// kernel status; they cannot start/stop a server through this route.

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { withRLSContext } from '@/lib/db/supabase-rls';
import { getNamedServerStatus } from '@/lib/notebooks/jupyterContents';
import { auth } from '@clerk/nextjs/server';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) {
      return NextResponse.json({ error: 'notebook_id_required' }, { status: 400 });
    }

    // Resolve the Clerk user so we can look up their Hub server.
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
    }

    try {
      const info = await getNamedServerStatus({ clerkUserId: userId, notebookId });

      // Map Hub's 4-state enum to the simpler 5-state vocabulary
      // that useHubBridge expects, adding a synthetic 'idle' state
      // for when the kernel is running but the Hub reports 'idle'
      // execution_state (polled separately in the future).
      const status: 'running' | 'idle' | 'starting' | 'paused' | 'dead' =
        info.status === 'running'  ? 'running' :
        info.status === 'resuming' ? 'starting' :
        info.status === 'pausing'  ? 'paused'   :
        'paused'; // 'paused' Hub state → dead for our purposes

      return NextResponse.json({ status });
    } catch (err) {
      // Hub unreachable → treat as 'dead' so the client shows
      // "Start your kernel" rather than an error screen.
      console.error('[kernel-status] hub error:', err);
      return NextResponse.json({ status: 'dead' });
    }
  });
}
