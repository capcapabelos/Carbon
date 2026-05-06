// app/api/notebooks/[id]/environment/manifest/route.ts
//
// PUT /api/notebooks/:id/environment/manifest
//   body: { manifestYaml: string }
//   → 200 { environment: NotebookEnvironment, normalizedYaml, validationIssues }
//   → 400 with { error, validationIssues } when manifest is malformed
//
// Persists a new manifest. The submitted YAML is validated +
// normalized first; only the normalized form is written, so what
// gets stored is deterministic regardless of the user's
// formatting choices. Status flips to 'idle' (cached lock no
// longer matches → user must Build again).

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
  updateManifest,
} from '@/lib/notebooks/environments/queries';
import { validateManifest } from '@/lib/notebooks/environments/manifest';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: { manifestYaml?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    if (typeof body.manifestYaml !== 'string') {
      return NextResponse.json(
        { error: 'manifest_yaml_required' },
        { status: 400 },
      );
    }

    try {
      // Workspace tenancy via the same notebook lookup the GET uses.
      const notebook = await getNotebookById(supabaseRLS, id);

      // Validate first — short-circuits before we hit the DB on a
      // structurally broken manifest. Returns the normalized YAML
      // plus warnings for things we auto-injected.
      const validation = validateManifest(body.manifestYaml);
      if (!validation.ok || !validation.normalizedYaml) {
        return NextResponse.json(
          {
            error: 'invalid_manifest',
            validationIssues: validation.issues,
          },
          { status: 400 },
        );
      }

      // Lazy seed if the env row doesn't exist yet (mirrors the
      // GET path's defensiveness).
      let current = await getEnvironmentByNotebookId(notebook.id);
      if (!current) {
        current = await seedDefaultEnvironment({
          notebookId: notebook.id,
          workspaceId: notebook.workspaceId,
        });
        if (!current) {
          return NextResponse.json(
            { error: 'environment_seed_failed' },
            { status: 500 },
          );
        }
      }

      // No-op short-circuit: the normalized manifest matches what's
      // already persisted. Skip the write so updated_at stays
      // honest (the user clicked Save but didn't actually change
      // anything).
      if (current.manifestYaml === validation.normalizedYaml) {
        return NextResponse.json(
          {
            environment: current,
            normalizedYaml: validation.normalizedYaml,
            validationIssues: validation.issues,
            unchanged: true,
          },
          { headers: { 'Cache-Control': 'no-store, max-age=0' } },
        );
      }

      const updated = await updateManifest({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        normalizedYaml: validation.normalizedYaml,
      });
      if (!updated) {
        return NextResponse.json(
          { error: 'manifest_update_failed' },
          { status: 500 },
        );
      }

      return NextResponse.json(
        {
          environment: updated,
          normalizedYaml: validation.normalizedYaml,
          validationIssues: validation.issues,
          unchanged: false,
        },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
