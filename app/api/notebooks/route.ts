// app/api/notebooks/route.ts
//
// Notebooks — list + create.
//
// GET  /api/notebooks?state=active&limit=100
//   → { notebooks: Notebook[] }
// POST /api/notebooks
//   body: { projectId, folderId?, name, description?, kernelSpec?, tags?, metadata? }
//   → 201 { notebook, file }
//
// Create flow:
//   1. INSERT project_files (so the notebook is a Files-tab citizen)
//   2. INSERT notebooks (1:1 satellite, FK → project_files)
//   3. Materialize the .ipynb on disk via the Hub Contents API
//      (Phase 2.1 — without this step the iframe lands on
//      "Could not find path" because JupyterLab can't open a row
//      that has no file behind it)
//
// On failure at any step, the previous steps are rolled back so we
// never leave dangling rows or orphan files. Path is generated
// server-side from the freshly minted notebook id; callers never
// supply it.

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { auth } from '@clerk/nextjs/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  createNotebook,
  listNotebooks,
  notebookErrorResponse,
  pathForNotebookId,
  validateKernelSpec,
  validateNotebookName,
} from '@/lib/notebooks';
import type { NotebookState } from '@/lib/notebooks';
import { materializeNotebook } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const stateParam = request.nextUrl.searchParams.get('state');
    const limitParam = request.nextUrl.searchParams.get('limit');

    const state: NotebookState | undefined =
      stateParam === 'active' || stateParam === 'archived' ? stateParam : undefined;
    const limit = limitParam
      ? Math.min(Math.max(Number(limitParam), 1), 500)
      : undefined;

    try {
      const notebooks = await listNotebooks(supabaseRLS, {
        workspaceId: ctx.workspaceId,
        state,
        limit,
      });
      return NextResponse.json({ notebooks });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
    if (!projectId) {
      return NextResponse.json({ error: 'projectId_required' }, { status: 400 });
    }
    const folderId = typeof body?.folderId === 'string' && body.folderId.trim() !== ''
      ? body.folderId.trim()
      : null;

    try {
      const name = validateNotebookName(body?.name);
      const kernelSpec = validateKernelSpec(body?.kernelSpec);
      const description = typeof body?.description === 'string' ? body.description : undefined;
      const tags = Array.isArray(body?.tags)
        ? body.tags.filter((t: unknown): t is string => typeof t === 'string')
        : undefined;
      const userMetadata = body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
        ? body.metadata as Record<string, unknown>
        : {};

      const id = randomUUID();
      const path = pathForNotebookId(id);

      // ── Step 1: insert the project_files row (Files-tab citizenship) ──
      // Mirrors the dataset pattern: type='notebook', metadata snapshots
      // the satellite essentials (path, kernel_spec) so list endpoints
      // that don't join `notebooks` still have enough context to render.
      const fileMetadata: Record<string, unknown> = {
        ...userMetadata,
        notebook_id: id,
        kernel_spec: kernelSpec,
        path,
      };

      const { data: file, error: fileErr } = await supabaseRLS
        .from('project_files')
        .insert({
          project_id: projectId,
          workspace_id: ctx.workspaceId,
          created_by: ctx.userId,
          parent_id: folderId,
          name,
          type: 'notebook',
          source_id: id,                  // satellite key — points at notebooks.id
          metadata: fileMetadata,
        })
        .select()
        .single();

      if (fileErr) {
        return NextResponse.json(
          { error: 'project_file_insert_failed', message: fileErr.message },
          { status: 500 },
        );
      }

      // ── Step 2: insert the notebooks satellite row ──
      // If this fails we roll back the project_files row so we never
      // leave a dangling Files entry without its satellite.
      let notebook: Awaited<ReturnType<typeof createNotebook>>;
      try {
        notebook = await createNotebook(supabaseRLS, {
          id,
          workspaceId: ctx.workspaceId,
          projectId,
          fileId: file.id,
          name,
          description,
          path,
          kernelSpec,
          tags,
          metadata: userMetadata,
          createdBy: ctx.userId,
        });
      } catch (satelliteErr) {
        await supabaseRLS.from('project_files').delete().eq('id', file.id);
        return notebookErrorResponse(satelliteErr);
      }

      // ── Step 3: materialize the .ipynb on disk ──
      // Without this, JupyterLab can't open the path the iframe
      // points at and shows "Could not find path". We spawn the
      // creator's user-server (cold start ~5-15s) and PUT an empty
      // notebook through the Contents API. Failure → roll BOTH DB
      // rows back so the home grid never lists a notebook whose
      // file doesn't exist.
      //
      // The user's Clerk JWT is fed to /hub/login server-side first
      // so the Hub authenticator populates auth_state — without that
      // step pre_spawn_hook raises "auth_state missing". The token
      // belongs to the same Clerk session that's making this request,
      // so requirePermission has already validated it for us.
      const { getToken } = await auth();
      const userToken = await getToken();
      if (!userToken) {
        await supabaseRLS.from('notebooks').delete().eq('id', notebook.id);
        await supabaseRLS.from('project_files').delete().eq('id', file.id);
        return NextResponse.json(
          { error: 'no_clerk_token', message: 'Could not obtain a session JWT to spawn Jupyter on the user\'s behalf.' },
          { status: 401 },
        );
      }

      try {
        await materializeNotebook({
          clerkUserId: ctx.userId,
          clerkUserToken: userToken,
          path,
          kernelSpec,
        });
      } catch (matErr) {
        await supabaseRLS.from('notebooks').delete().eq('id', notebook.id);
        await supabaseRLS.from('project_files').delete().eq('id', file.id);
        if (matErr instanceof HubError) {
          return NextResponse.json(
            { error: matErr.code, message: matErr.message },
            { status: 502 },
          );
        }
        return NextResponse.json(
          {
            error: 'materialize_failed',
            message: matErr instanceof Error ? matErr.message : 'unknown',
          },
          { status: 502 },
        );
      }

      return NextResponse.json({ notebook, file }, { status: 201 });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
