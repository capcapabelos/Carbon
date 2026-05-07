// app/api/notebooks/[id]/environment/events/route.ts
//
// GET /api/notebooks/:id/environment/events
//   query:
//     ?limit=200 (default 200, max 1000)
//     ?jobId=<env-builder job uuid>  — narrow to a single build
//   → 200 { events: NotebookEnvironmentBuildEvent[] }
//
// Phase 7.1 — drill-down timeline for a single notebook's environment
// builds. Returns events newest-first; the UI renders the full
// timeline (queued → solving → building → ready/failed) keyed by
// job_id, and computes per-phase deltas client-side from emittedAt.
//
// Auth: 'view' permission on the notebook is enough; the events
// table is observability metadata, not the env contents themselves.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import { listBuildEvents } from '@/lib/notebooks/environments/events';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const url = new URL(request.url);
    const rawLimit = url.searchParams.get('limit');
    const limit = (() => {
      const parsed = rawLimit ? Number(rawLimit) : NaN;
      if (!Number.isFinite(parsed) || parsed <= 0) return 200;
      return Math.min(Math.floor(parsed), 1000);
    })();
    const jobId = url.searchParams.get('jobId') ?? undefined;

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      const events = await listBuildEvents({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        limit,
        jobId,
      });
      return NextResponse.json(
        { events },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
