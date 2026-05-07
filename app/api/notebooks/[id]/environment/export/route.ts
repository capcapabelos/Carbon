// app/api/notebooks/[id]/environment/export/route.ts
//
// GET /api/notebooks/:id/environment/export
//   → 200 attachment .json { manifest, lock, exportedAt, fromNotebookId }
//   → 404 if the notebook has no env yet (truly fresh, never built)
//
// Phase 6 — packs the current (manifest, lock) pair as a portable
// JSON bundle the user can download and re-apply to another
// notebook via /environment/import. Foundry-style cross-notebook
// reproducibility without leaving our app.
//
// Cache-Control: no-store. Each download stamps `exportedAt` so two
// consecutive exports differ — the user can tell them apart in
// their downloads folder.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import { getEnvironmentByNotebookId } from '@/lib/notebooks/environments/queries';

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
      const notebook = await getNotebookById(supabaseRLS, id);
      const env = await getEnvironmentByNotebookId(notebook.id);
      if (!env) {
        return NextResponse.json(
          {
            error: 'no_environment',
            message:
              'This notebook has no environment yet. Click Build first, then export.',
          },
          { status: 404 },
        );
      }
      if (!env.lockYaml) {
        return NextResponse.json(
          {
            error: 'no_lockfile',
            message:
              "No lockfile yet — exports require at least one successful build so the recipient can install the EXACT same packages. Click Build first.",
          },
          { status: 404 },
        );
      }

      const filename = `node-env-${notebook.id.slice(0, 8)}.json`;
      const body = JSON.stringify(
        {
          format: 'node-env-bundle',
          version: 1,
          exportedAt: new Date().toISOString(),
          fromNotebookId: notebook.id,
          manifest: env.manifestYaml,
          lock: env.lockYaml,
        },
        null,
        2,
      );
      return new NextResponse(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store, max-age=0',
        },
      });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
