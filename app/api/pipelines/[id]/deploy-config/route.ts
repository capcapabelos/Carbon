// app/api/pipelines/[id]/deploy-config/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET  /api/pipelines/<id>/deploy-config
//   → { config: { outputFolderId: uuid | null,
//                 outputFolderPath: string | null },
//       resolvedFolder: { id, name, parentPath } | null }
//
// PATCH /api/pipelines/<id>/deploy-config
//   body: { outputFolderId: uuid | null,
//           outputFolderPath?: string | null }
//   → { config }
//
// Powers the "Output folder" picker in the deploy panel. The column
// lives outside `pipelines.spec` so the canvas's whole-spec PATCH
// auto-save never overwrites it. `resolvedFolder` is the server's
// freshest read of the folder row — if the user renamed / moved the
// folder since the chip's `outputFolderPath` was last saved, the
// resolved view wins; if the folder was deleted, `resolvedFolder` is
// null and the deploy will silently fall back to the project root.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface DeployConfig {
  outputFolderId?: string | null;
  outputFolderPath?: string | null;
  /** `true` once the user has explicitly assigned an output folder
   *  (either picked a custom folder or chose "same as source").
   *  Missing / `false` = no choice yet → deploy panel forces the
   *  user to make one before enabling "Save and deploy". Lets us
   *  distinguish "never touched" from "explicitly chose default". */
  chosen?: boolean;
}

interface PipelineRow {
  id: string;
  workspace_id: string;
  project_id: string;
  deploy_config: DeployConfig | null;
}

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  project_id: string;
  type: string;
}


// ──────────────────────────────────────────────────────────────────
// GET — read config + resolve the picked folder for display
// ──────────────────────────────────────────────────────────────────

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    const pipeline = await loadPipeline(pipelineId, ctx.workspaceId);
    if (pipeline.kind === 'error') return pipeline.response;

    const config: DeployConfig = pipeline.row.deploy_config ?? {};
    const outputFolderId = config.outputFolderId ?? null;

    // Re-resolve the folder from BD so the chip displays the freshest
    // name even if the user renamed / moved it elsewhere. RLS will
    // silently drop folders the user can't see → null fallback.
    let resolvedFolder: { id: string; name: string; parentPath: string } | null = null;
    if (outputFolderId) {
      const { data: f } = await supabaseRLS
        .from('project_files')
        .select('id, name, parent_id, project_id, type')
        .eq('id', outputFolderId)
        .eq('type', 'folder')
        .maybeSingle<FolderRow>();
      if (f && f.project_id === pipeline.row.project_id) {
        resolvedFolder = {
          id: f.id, name: f.name,
          parentPath: await walkParentPath(f.parent_id),
        };
      }
    }

    // Look up the pipeline's project name so the deploy panel can
    // constrain the picker to ONLY this project — picking a folder
    // in a different project would fail the cross-project guard on
    // PATCH and the user wouldn't know why their pick "didn't save".
    const { data: proj } = await supabaseRLS
      .from('user_projects')
      .select('name')
      .eq('id', pipeline.row.project_id)
      .maybeSingle<{ name: string }>();
    const pipelineProjectName = proj?.name ?? null;

    return NextResponse.json({
      config,
      resolvedFolder,
      pipelineProjectId: pipeline.row.project_id,
      pipelineProjectName,
    });
  });
}


// ──────────────────────────────────────────────────────────────────
// PATCH — write outputFolderId + cached path
// ──────────────────────────────────────────────────────────────────

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    let body: any;
    try { body = await request.json(); }
    catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

    // Allow explicit null to mean "clear the override" — same as the
    // initial default state ("Same folder as source datasets"). Any
    // other type is a malformed input.
    if (body?.outputFolderId !== null && typeof body?.outputFolderId !== 'string') {
      return NextResponse.json({ error: 'invalid_outputFolderId' }, { status: 400 });
    }
    const outputFolderId: string | null = body.outputFolderId;
    const outputFolderPath: string | null =
      typeof body?.outputFolderPath === 'string' ? body.outputFolderPath : null;
    const chosen: boolean = body?.chosen === true;

    const pipeline = await loadPipeline(pipelineId, ctx.workspaceId);
    if (pipeline.kind === 'error') return pipeline.response;

    // Sanity-check the folder if one was supplied — refuse cross-project
    // / cross-workspace / non-folder ids up front. The deploy worker
    // also re-validates at job pickup time (folder may be deleted
    // between PATCH and deploy), so this isn't a hard guarantee — but
    // it catches the obvious mistakes before they reach the worker.
    if (outputFolderId) {
      const { data: f } = await supabaseRLS
        .from('project_files')
        .select('id, project_id, type')
        .eq('id', outputFolderId)
        .maybeSingle<{ id: string; project_id: string; type: string }>();
      if (!f) return NextResponse.json({ error: 'folder_not_found' }, { status: 404 });
      if (f.type !== 'folder') {
        return NextResponse.json({ error: 'not_a_folder' }, { status: 400 });
      }
      if (f.project_id !== pipeline.row.project_id) {
        return NextResponse.json({ error: 'cross_project_folder' }, { status: 400 });
      }
    }

    const nextConfig: DeployConfig = {
      ...(pipeline.row.deploy_config ?? {}),
      outputFolderId,
      outputFolderPath,
      chosen,
    };

    const { data, error } = await supabaseRLS
      .from('pipelines')
      .update({ deploy_config: nextConfig })
      .eq('id', pipelineId)
      .select('id, deploy_config')
      .maybeSingle<{ id: string; deploy_config: DeployConfig }>();

    if (error) {
      return NextResponse.json(
        { error: 'update_failed', message: error.message },
        { status: 500 },
      );
    }
    if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    return NextResponse.json({ config: data.deploy_config });
  });
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

type PipelineLoad =
  | { kind: 'ok'; row: PipelineRow }
  | { kind: 'error'; response: NextResponse };

async function loadPipeline(
  pipelineId: string,
  callerWorkspaceId: string,
): Promise<PipelineLoad> {
  const { data, error } = await supabaseRLS
    .from('pipelines')
    .select('id, workspace_id, project_id, deploy_config')
    .eq('id', pipelineId)
    .maybeSingle<PipelineRow>();

  if (error) {
    return {
      kind: 'error',
      response: NextResponse.json(
        { error: 'fetch_failed', message: error.message },
        { status: 500 },
      ),
    };
  }
  if (!data) {
    return {
      kind: 'error',
      response: NextResponse.json({ error: 'not_found' }, { status: 404 }),
    };
  }
  if (data.workspace_id !== callerWorkspaceId) {
    return {
      kind: 'error',
      response: NextResponse.json({ error: 'not_in_workspace' }, { status: 403 }),
    };
  }
  return { kind: 'ok', row: data };
}

/** Walk up the project_files tree from a folder's parent_id, building
 *  a "/Root/Sub/…" path. Stops at the project root (parent_id is null).
 *  Bounded at 12 levels so a malformed cycle can't pin the request. */
interface FolderWalkRow {
  id: string;
  name: string;
  parent_id: string | null;
}

async function walkParentPath(parentId: string | null): Promise<string> {
  if (!parentId) return '';
  const segments: string[] = [];
  let cursor: string = parentId;
  for (let i = 0; i < 12; i += 1) {
    const res: { data: FolderWalkRow | null } = await supabaseRLS
      .from('project_files')
      .select('id, name, parent_id')
      .eq('id', cursor)
      .maybeSingle<FolderWalkRow>();
    const row = res.data;
    if (!row) break;
    segments.unshift(row.name);
    if (!row.parent_id) break;
    cursor = row.parent_id;
  }
  return `/${segments.join('/')}`;
}
