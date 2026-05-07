// app/api/notebooks/[id]/environment/versions/route.ts
//
// GET /api/notebooks/:id/environment/versions
//   query: ?limit=50 (default 50, max 200)
//   → 200 { versions: NotebookEnvironmentVersion[] }
//
// Phase 6 — append-only history of every successful build of a
// notebook's environment. The Libraries panel uses this for the
// History dropdown; the rollback flow reads a single version
// from the same store via getEnvironmentVersionById.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import { listEnvironmentVersions } from '@/lib/notebooks/environments/queries';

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
      if (!Number.isFinite(parsed) || parsed <= 0) return 50;
      return Math.min(Math.floor(parsed), 200);
    })();

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      const versions = await listEnvironmentVersions({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        limit,
      });
      return NextResponse.json(
        { versions },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
