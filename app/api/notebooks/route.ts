// app/api/notebooks/route.ts
//
// Notebooks — list + create.
//
// GET  /api/notebooks?state=active&limit=100
//   → { notebooks: Notebook[] }
// POST /api/notebooks
//   body: { projectId, folderId?, name, description?, tags?, metadata? }
//   → 201 { notebook, file }
//
// Create flow (Phase 3 — named-server model):
//   1. INSERT project_files (Files-tab citizenship)
//   2. INSERT notebooks (1:1 satellite, FK → project_files)
//   3. Provision the JupyterHub named server backing this artifact
//      (each artifact = one named server with /workspace/<ws>/<id>/
//       as its private filesystem)
//
// On failure at any step, previous steps are rolled back so we never
// leave dangling rows or orphan named servers. The notebook id IS the
// named-server name on the Hub side.

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { auth } from '@clerk/nextjs/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  createNotebook,
  listNotebooks,
  notebookErrorResponse,
  validateNotebookName,
} from '@/lib/notebooks';
import type { NotebookState } from '@/lib/notebooks';
import { provisionNotebookServer } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';
import {
  enqueueBuild,
  seedDefaultEnvironment,
} from '@/lib/notebooks/environments/queries';
import {
  dispatchBuildToEnvBuilder,
  isEnvBuilderConfigured,
} from '@/lib/notebooks/environments/dispatcher';
import { checkBuildQuotas } from '@/lib/notebooks/environments/quotas';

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
      const description = typeof body?.description === 'string' ? body.description : undefined;
      const tags = Array.isArray(body?.tags)
        ? body.tags.filter((t: unknown): t is string => typeof t === 'string')
        : undefined;
      const userMetadata = body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
        ? body.metadata as Record<string, unknown>
        : {};

      const id = randomUUID();

      // ── Step 1: insert the project_files row (Files-tab citizenship) ──
      // Mirrors the dataset pattern: type='notebook', source_id points
      // at notebooks.id. metadata is the user-supplied free-form map
      // plus a back-reference to the satellite for callers that don't
      // join `notebooks`.
      const fileMetadata: Record<string, unknown> = {
        ...userMetadata,
        notebook_id: id,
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
          tags,
          metadata: userMetadata,
          createdBy: ctx.userId,
        });
      } catch (satelliteErr) {
        await supabaseRLS.from('project_files').delete().eq('id', file.id);
        return notebookErrorResponse(satelliteErr);
      }

      // ── Step 3: provision the JupyterHub named server ──
      // Each notebook artifact = one named server with its own
      // /workspace/<ws>/<notebookId>/ directory (Foundry model).
      // We /hub/login first with the user's JWT to seed auth_state,
      // then POST the named server. Failure → roll BOTH DB rows
      // back so the home grid never lists an artifact whose Hub
      // server failed to spawn.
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

      // ── Step 4: seed the per-notebook environment ──
      // Phase 1 of the per-notebook conda env paradigm (see
      // docs/notebook-envs-phase-0-decisions.md). The default
      // manifest is identical to what the backfill in
      // 20260630_notebook_environments.sql writes for existing
      // notebooks. status='idle' — the actual env on disk doesn't
      // exist yet; first kernel spawn falls back to baseline until
      // the user clicks Build (Phase 2 wires the real builder).
      //
      // Best-effort: if this fails we don't roll back the notebook.
      // The next GET /environment lazy-seeds via the same helper.
      try {
        const seeded = await seedDefaultEnvironment({
          notebookId: notebook.id,
          workspaceId: ctx.workspaceId,
        });
        if (!seeded) {
          console.warn(
            '[notebooks] seedDefaultEnvironment returned null for',
            notebook.id,
            '— GET /environment will lazy-seed.',
          );
        }
      } catch (seedErr) {
        console.error(
          '[notebooks] seedDefaultEnvironment threw for',
          notebook.id,
          ':',
          seedErr instanceof Error ? seedErr.message : seedErr,
        );
      }

      try {
        await provisionNotebookServer({
          clerkUserId: ctx.userId,
          clerkUserToken: userToken,
          notebookId: notebook.id,
        });
      } catch (provErr) {
        await supabaseRLS.from('notebooks').delete().eq('id', notebook.id);
        await supabaseRLS.from('project_files').delete().eq('id', file.id);
        if (provErr instanceof HubError) {
          return NextResponse.json(
            { error: provErr.code, message: provErr.message },
            { status: 502 },
          );
        }
        return NextResponse.json(
          {
            error: 'provision_failed',
            message: provErr instanceof Error ? provErr.message : 'unknown',
          },
          { status: 502 },
        );
      }

      // ── Step 5: auto-build the per-notebook environment ──
      // Foundry-style: notebook creation triggers the first build
      // automatically. By the time the user opens the notebook the
      // env is either ready or mid-build (panel shows "Building…").
      // No "click Build to start" friction, no extra UI — save-as-
      // apply on manifest.yaml covers every subsequent rebuild,
      // and this initial dispatch covers the first one.
      //
      // Best-effort: if dispatch fails (env-builder down, quota
      // exceeded, network blip), the notebook is still fully usable
      // on the baseline image. Recovery paths:
      //   · User saves manifest in JupyterLab → save-as-apply
      //     re-dispatches.
      //   · Periodic janitor (Phase 7.2) reconciles stuck rows.
      //
      // We do NOT block the response on the dispatch ack because
      // env-builder's /jobs returns immediately after enqueueing —
      // total added latency is ~100-300ms, well within the
      // notebook-creation budget.
      try {
        const quota = await checkBuildQuotas({ workspaceId: ctx.workspaceId });
        if (!quota.ok) {
          console.info(
            '[notebooks] auto-build skipped (quota exceeded) for',
            notebook.id, ':', quota.violation,
          );
        } else if (!isEnvBuilderConfigured()) {
          console.info(
            '[notebooks] auto-build skipped (env-builder not configured) for',
            notebook.id,
          );
        } else {
          const buildResult = await enqueueBuild({
            notebookId: notebook.id,
            workspaceId: ctx.workspaceId,
            triggeredBy: ctx.userId,
          });
          if (buildResult && !buildResult.alreadyInFlight) {
            const dispatch = await dispatchBuildToEnvBuilder({
              notebookId: notebook.id,
              workspaceId: ctx.workspaceId,
              manifestYaml: buildResult.env.manifestYaml,
              triggeredBy: ctx.userId ?? null,
            });
            if (!dispatch.ok) {
              console.warn(
                '[notebooks] auto-build dispatch failed for',
                notebook.id, ':', dispatch.reason, dispatch.detail,
              );
            }
          }
        }
      } catch (autoBuildErr) {
        console.warn(
          '[notebooks] auto-build threw for',
          notebook.id, ':',
          autoBuildErr instanceof Error ? autoBuildErr.message : autoBuildErr,
        );
      }

      return NextResponse.json({ notebook, file }, { status: 201 });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
