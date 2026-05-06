// app/api/notebooks/[id]/environment/route.ts
//
// GET /api/notebooks/:id/environment
//   → { environment: NotebookEnvironment }
//
// Reads the persisted manifest + lock + build state for a notebook.
// Mirrors the auth pattern of the rest of /api/notebooks/[id]:
// withRLSContext + requirePermission('view') + a notebook lookup
// that fails closed via RLS if the caller doesn't share workspace.
//
// On the rare race where a notebook exists but its env row doesn't
// (Phase 1 backfill skipped, partial create rollback, etc.), we
// lazy-seed the default and return it. Idempotent.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import {
  getEnvironmentByNotebookId,
  seedDefaultEnvironment,
} from '@/lib/notebooks/environments/queries';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      // Notebook lookup confirms workspace tenancy via RLS — if the
      // caller isn't in the workspace, the query returns NotFound.
      const notebook = await getNotebookById(supabaseRLS, id);

      let env = await getEnvironmentByNotebookId(notebook.id);
      if (!env) {
        // Lazy seed for the rare race where backfill missed this
        // notebook (e.g. it was created mid-migration). Seed is
        // idempotent via ON CONFLICT.
        env = await seedDefaultEnvironment({
          notebookId: notebook.id,
          workspaceId: notebook.workspaceId,
        });
        if (!env) {
          return NextResponse.json(
            {
              error: 'environment_seed_failed',
              message:
                "Couldn't initialise the default environment for this notebook.",
            },
            { status: 500 },
          );
        }
      }

      return NextResponse.json(
        { environment: env },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
