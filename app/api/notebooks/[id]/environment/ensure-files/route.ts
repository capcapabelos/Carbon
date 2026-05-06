// app/api/notebooks/[id]/environment/ensure-files/route.ts
//
// POST /api/notebooks/:id/environment/ensure-files
//   body: { force?: boolean }
//   → 200 { created, exists, overwritten }
//
// Phase 5 — bootstraps `.env-meta/manifest.yaml` on the shared
// Railway volume so the user can open it in JupyterLab BEFORE the
// first build has ever run. Without this, opening the Manifest
// button on a fresh notebook would land on a 404 — the file only
// gets written by the env-builder after a successful build.
//
// Flow: Vercel reads the current manifest_yaml from the DB, then
// asks the Hub-side managed service (storely_fs_service.py) to
// write it to disk. The Hub service path-validates + atomic-writes
// + returns whether it was created or already existed.
//
// Idempotent. Safe to call on every Manifest button click — the
// Hub returns `{ created: false, exists: true }` if the file is
// already there.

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
import { ensureEnvManifestFile } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: { force?: unknown };
    try {
      body = await request.json();
    } catch {
      // Empty body is fine — defaults to force=false.
      body = {};
    }
    const force = body.force === true;

    try {
      // Workspace tenancy via the same notebook lookup the rest of
      // /api/notebooks uses. RLS does the heavy lifting.
      const notebook = await getNotebookById(supabaseRLS, id);

      // Lazy-seed the env row if missing (defensive — same pattern
      // as GET /environment).
      let env = await getEnvironmentByNotebookId(notebook.id);
      if (!env) {
        env = await seedDefaultEnvironment({
          notebookId: notebook.id,
          workspaceId: notebook.workspaceId,
        });
        if (!env) {
          return NextResponse.json(
            { error: 'environment_seed_failed' },
            { status: 500 },
          );
        }
      }

      // Hand off to the Hub-side service for the actual disk write.
      // Vercel doesn't share the Railway volume; the Hub does.
      const result = await ensureEnvManifestFile({
        workspaceId: notebook.workspaceId,
        notebookId: notebook.id,
        manifestYaml: env.manifestYaml,
        force,
      });

      return NextResponse.json(result, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      if (err instanceof HubError) {
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status: 502 },
        );
      }
      return notebookErrorResponse(err);
    }
  });
}
