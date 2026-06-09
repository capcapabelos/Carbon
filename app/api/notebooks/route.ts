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
  findNotebookByName,
  listNotebooks,
  notebookErrorResponse,
  pullNotebookDataset,
  validateNotebookName,
} from '@/lib/notebooks';
import type { NotebookState } from '@/lib/notebooks';
import {
  appendCellToNotebook,
  provisionNotebookServer,
  writeSeededNotebookFile,
} from '@/lib/notebooks/jupyterContents';
import { derivePythonVarName } from '@/lib/sdk/snippets';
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

    // Resolution path A: caller passes `fromDatasetId` — we resolve the
    // notebook's project + parent folder from the dataset's
    // `project_files` row. Used by canvas-side "Analyze in Jupyter"
    // affordances on deployed pipeline outputs so the user doesn't
    // have to pick a project + folder in a modal first; the notebook
    // lands next to the dataset it was launched from.
    let projectId: string;
    let folderId: string | null;
    // Captured here so both the find-or-append branch and the create
    // branch can register the notebook ↔ dataset binding via
    // `pullNotebookDataset` further down. Without the binding, the
    // notebook's Datasets side-panel renders empty even though the
    // seeded cell references the dataset by name — UX disconnect.
    let fromDatasetName: string | null = null;

    const fromDatasetId = typeof body?.fromDatasetId === 'string' && body.fromDatasetId.trim() !== ''
      ? body.fromDatasetId.trim()
      : '';

    if (fromDatasetId) {
      const { data: ds, error: dsErr } = await supabaseRLS
        .from('datasets')
        .select('project_id, file_id, name, display_name')
        .eq('id', fromDatasetId)
        .maybeSingle<{
          project_id: string;
          file_id: string | null;
          name: string | null;
          display_name: string | null;
        }>();

      if (dsErr) {
        return NextResponse.json(
          { error: 'dataset_lookup_failed', message: dsErr.message },
          { status: 500 },
        );
      }
      if (!ds) {
        return NextResponse.json({ error: 'source_dataset_not_found' }, { status: 404 });
      }
      projectId = ds.project_id;
      fromDatasetName = ds.display_name ?? ds.name ?? null;

      if (ds.file_id) {
        const { data: file } = await supabaseRLS
          .from('project_files')
          .select('parent_id')
          .eq('id', ds.file_id)
          .maybeSingle<{ parent_id: string | null }>();
        // Missing parent_id → dataset sits at the project root; notebook
        // joins it there. Soft fall-through preserves the principle
        // "land next to the dataset".
        folderId = file?.parent_id ?? null;
      } else {
        folderId = null;
      }
    } else {
      // Resolution path B: explicit projectId + optional folderId
      // (Files-tab "New notebook" / explicit modal path).
      projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
      if (!projectId) {
        return NextResponse.json({ error: 'projectId_required' }, { status: 400 });
      }
      folderId = typeof body?.folderId === 'string' && body.folderId.trim() !== ''
        ? body.folderId.trim()
        : null;
    }

    try {
      const name = validateNotebookName(body?.name);
      const description = typeof body?.description === 'string' ? body.description : undefined;
      const tags = Array.isArray(body?.tags)
        ? body.tags.filter((t: unknown): t is string => typeof t === 'string')
        : undefined;
      const userMetadata = body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
        ? body.metadata as Record<string, unknown>
        : {};

      // Pre-read the seed code once so both the find-or-append branch
      // (existing notebook) and the create-and-seed branch (new
      // notebook) can use it. Type-narrow up front so each branch
      // doesn't have to redo the runtime checks.
      const seedCellCode = typeof body?.seedCellCode === 'string' && body.seedCellCode
        ? body.seedCellCode
        : null;

      // Resolve the .ipynb filename once so both branches agree. We
      // derive it from the dataset name (when `fromDatasetId` is set)
      // so the file in JupyterLab's file browser reads the same as
      // the artifact tab — "new_dataset_tue_may_19_2026.ipynb" next
      // to the artifact "New dataset Tue, May 19, 2026". Falls back
      // to "analysis.ipynb" for the manual path (no fromDatasetId)
      // or when the dataset has no name (defensive).
      const ipynbName = fromDatasetId && fromDatasetName
        ? `${derivePythonVarName(fromDatasetName, 'analysis')}.ipynb`
        : 'analysis.ipynb';

      // ── Find-or-append branch (canvas "Analyze in Jupyter") ──
      // When the caller is the canvas-side affordance (signal: it
      // passed `fromDatasetId`), and a notebook with this name
      // already exists in the workspace, we treat the click as
      // "open + add another read cell" rather than failing with 409.
      // The user's mental model is "I want to look at this dataset
      // in Jupyter"; whether they did it before is implementation
      // detail. The notebook artifact + Hub server are already
      // provisioned, so we skip those steps and just append a cell
      // to the existing `analysis.ipynb` (or seed a fresh one if
      // they deleted it from the file browser).
      if (fromDatasetId) {
        const existing = await findNotebookByName(supabaseRLS, {
          workspaceId: ctx.workspaceId,
          name,
        });
        if (existing) {
          // Re-register the binding even on reuse. `pullNotebookDataset`
          // is idempotent so this is a no-op if the binding already
          // exists (the common case), but covers the edge where the
          // user pulled the notebook earlier without going through
          // "Analyze in Jupyter" and the binding is missing.
          if (fromDatasetName) {
            try {
              await pullNotebookDataset(supabaseRLS, {
                workspaceId: ctx.workspaceId,
                notebookId: existing.id,
                datasetId: fromDatasetId,
                sourceName: fromDatasetName,
                createdBy: ctx.userId ?? null,
              });
            } catch (bindErr) {
              console.warn(
                '[notebooks] dataset binding failed (reuse path; non-fatal):',
                existing.id, bindErr instanceof Error ? bindErr.message : bindErr,
              );
            }
          }

          let defaultTabPath: string | null = null;
          let seedError: string | null = null;
          if (seedCellCode) {
            try {
              await appendCellToNotebook({
                clerkUserId: ctx.userId,
                notebookId: existing.id,
                ipynbPath: ipynbName,
                code: seedCellCode,
              });
              defaultTabPath = ipynbName;
            } catch (appendErr) {
              // The .ipynb might not exist (user deleted it in Lab) —
              // fall back to seeding fresh rather than 502'ing the
              // whole request. Other Hub errors propagate as soft
              // warnings via `seedError`.
              const msg = appendErr instanceof Error ? appendErr.message : String(appendErr);
              const looksLikeMissingFile = /404|not[_ ]?found|no such file/i.test(msg);
              if (looksLikeMissingFile) {
                try {
                  await writeSeededNotebookFile({
                    clerkUserId: ctx.userId,
                    notebookId: existing.id,
                    ipynbName,
                    code: seedCellCode,
                  });
                  defaultTabPath = ipynbName;
                } catch (seedErr) {
                  seedError = seedErr instanceof Error ? seedErr.message : 'seed_failed';
                }
              } else {
                seedError = msg;
              }
            }
          }
          // Resolve the project_files row so the canvas can recreate
          // the same `{ notebook, file }` shape it gets from the
          // create branch — keeps the client-side response handling
          // uniform across both paths.
          const { data: file } = await supabaseRLS
            .from('project_files')
            .select('*')
            .eq('id', existing.fileId)
            .maybeSingle();
          return NextResponse.json(
            {
              notebook: existing,
              file,
              defaultTabPath,
              seedError,
              reused: true,
            },
            { status: 200 },
          );
        }
      }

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
        // Per-folder name uniqueness now lives on project_files
        // (ux_project_files_artifact_path) — a duplicate surfaces here as
        // 23505 rather than on the satellite insert below.
        if ((fileErr as { code?: string }).code === '23505') {
          return NextResponse.json(
            { error: 'notebook_name_taken', message: 'A notebook with that name already exists at this path.' },
            { status: 409 },
          );
        }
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

      // ── Step 4.5: optional seeded .ipynb (canvas "Analyze in Jupyter") ──
      // When a caller passes `seedCellCode` (the canvas-side affordance
      // does this with a `buildDatasetReadSnippet` output), we drop a
      // single-cell `analysis.ipynb` into the workspace dir so the
      // iframe can land directly on /lab/tree/analysis.ipynb. Without
      // this, the user would see an empty file browser and have to
      // create the notebook + paste the snippet manually.
      //
      // Best-effort: failure here does NOT roll back the notebook
      // artifact — the user still has a fully functional empty
      // notebook they can populate via the side-panel pickers. We
      // surface the issue via `seedError` in the response so the
      // client can show a soft warning toast rather than treating
      // the whole create as failed.
      let defaultTabPath: string | null = null;
      let seedError: string | null = null;
      if (seedCellCode) {
        try {
          await writeSeededNotebookFile({
            clerkUserId: ctx.userId,
            notebookId: notebook.id,
            ipynbName,
            code: seedCellCode,
          });
          defaultTabPath = ipynbName;
        } catch (seedErr) {
          seedError = seedErr instanceof Error ? seedErr.message : 'seed_failed';
          console.warn(
            '[notebooks] seed cell write failed (notebook still usable):',
            notebook.id, seedError,
          );
        }
      }

      // ── Step 4.6: register notebook ↔ dataset binding ──
      // Mirrors the side-panel "drop a dataset" flow so the new
      // notebook's Datasets panel is populated from first open. The
      // seeded cell already references the dataset by name; the
      // binding row makes the picker show it as bound + lets
      // downstream affordances (re-pull / write back) light up.
      if (fromDatasetId && fromDatasetName) {
        try {
          await pullNotebookDataset(supabaseRLS, {
            workspaceId: ctx.workspaceId,
            notebookId: notebook.id,
            datasetId: fromDatasetId,
            sourceName: fromDatasetName,
            createdBy: ctx.userId ?? null,
          });
        } catch (bindErr) {
          console.warn(
            '[notebooks] dataset binding failed (create path; non-fatal):',
            notebook.id, bindErr instanceof Error ? bindErr.message : bindErr,
          );
        }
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

      return NextResponse.json(
        { notebook, file, defaultTabPath, seedError },
        { status: 201 },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
