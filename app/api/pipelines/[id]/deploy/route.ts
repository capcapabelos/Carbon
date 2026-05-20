// app/api/pipelines/[id]/deploy/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/pipelines/<id>/deploy
//   body: { selectedOutputIds: string[] }
//   → { deploymentId: string }
//
// Two-step: insert a `deployed_pipelines` row with status='pending'
// and the seeded `tasks` array, then enqueue a BullMQ job carrying
// the deploymentId. The worker picks up the job, transitions status
// to 'running' (stamping `started_at`), and materialises each output
// in order — flipping that output's task state and publishing the
// snapshot back to Redis, which the SSE endpoint streams to the
// frontend's DeployingView.
//
// The tasks shape mirrors the frontend's DeployTask exactly:
//   { id, label, state: 'pending'|'running'|'done'|'failed', outputKind? }
//
// Seeded with one row per selected output (label = the output's
// canvas-side name, id = `output:<outputId>`, outputKind = the
// node's kind) + a leading `logic` row for the prep step. The SSE
// updates carry the full snapshot verbatim — zero shape translation
// between worker, DB, and UI.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getPipelineDeployQueue } from '@/lib/queues/definitions';

type OutputKind = 'dataset' | 'object_type' | 'time_series';

interface PipelineRow {
  id: string;
  workspace_id: string;
  project_id: string;
  spec: PipelineSpec | null;
  deploy_config: { outputFolderId?: string | null } | null;
}

interface PipelineSpec {
  nodes?: Array<{
    type?: string;
    data?: { outputId?: string; name?: string; kind?: OutputKind };
  }>;
}

interface DeployedRow {
  id: string;
}

interface SeedTask {
  id: string;
  label: string;
  state: 'pending' | 'running';
  /** Discriminator + kind for output rows. Absent on the leading
   *  `logic` row. Used by the deploy panel to render a kind icon
   *  next to the output name. */
  outputKind?: OutputKind;
}

export async function POST(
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

    // Parse + validate body.
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    const raw = (body as { selectedOutputIds?: unknown })?.selectedOutputIds;
    if (!Array.isArray(raw)) {
      return NextResponse.json({ error: 'selectedOutputIds_required' }, { status: 400 });
    }
    const selectedOutputIds = Array.from(new Set(
      raw.filter((v): v is string => typeof v === 'string' && v.length > 0),
    ));
    if (selectedOutputIds.length === 0) {
      return NextResponse.json({ error: 'no_outputs_selected' }, { status: 400 });
    }

    // Auth gate — the caller must own the pipeline. Spec is loaded
    // here too so we can seed the task list with real output names /
    // kinds (no hardcoded "Building outputs (N)" copy on the frontend);
    // deploy_config carries the user-picked output folder (or null).
    const { data: pipeline, error: pErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id, project_id, spec, deploy_config')
      .eq('id', pipelineId)
      .maybeSingle<PipelineRow>();

    if (pErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: pErr.message },
        { status: 500 },
      );
    }
    if (!pipeline) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    if (pipeline.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    // Index the canvas's pipeline_output nodes by outputId so we can
    // pull the user-facing name + kind onto each task row. Anything in
    // selectedOutputIds that isn't a pipeline_output on the spec is
    // rejected up front rather than letting the worker fail the run.
    const byOutputId = new Map<string, { name: string; kind: OutputKind }>();
    for (const n of pipeline.spec?.nodes ?? []) {
      if (!n || n.type !== 'pipeline_output') continue;
      const oid = n.data?.outputId;
      const name = n.data?.name;
      const kind = n.data?.kind;
      if (!oid || !name || !kind) continue;
      byOutputId.set(oid, { name, kind });
    }
    const missing = selectedOutputIds.filter((id) => !byOutputId.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        { error: 'unknown_outputs', missing },
        { status: 400 },
      );
    }

    // Resolve the output folder, with the user's three-tier fallback:
    //   1. No user pick      → undefined → worker uses source dataset's parent
    //   2. User pick valid   → uuid      → worker uses that folder
    //   3. User pick missing → null      → worker uses project root
    // Validation happens HERE (not in the worker) so a stale picker
    // pointing at a deleted folder fails fast at submit time but
    // still proceeds (folded into the project-root fallback case).
    let resolvedOutputFolderId: string | null | undefined;
    const cfgFolderId = pipeline.deploy_config?.outputFolderId ?? null;
    let validationDetail: string;
    if (!cfgFolderId) {
      resolvedOutputFolderId = undefined;
      validationDetail = 'no_user_pick → using source parent';
    } else {
      const { data: f } = await supabaseRLS
        .from('project_files')
        .select('id, project_id, type')
        .eq('id', cfgFolderId)
        .maybeSingle<{ id: string; project_id: string; type: string }>();
      const valid = !!f
        && f.type === 'folder'
        && f.project_id === pipeline.project_id;
      resolvedOutputFolderId = valid ? cfgFolderId : null;
      validationDetail = !f
        ? `folder_not_found (${cfgFolderId})`
        : f.type !== 'folder'
          ? `not_a_folder (type=${f.type})`
          : f.project_id !== pipeline.project_id
            ? `cross_project (folder.project=${f.project_id}, pipeline.project=${pipeline.project_id})`
            : `valid → using folder ${cfgFolderId}`;
    }
    // Surface the resolution decision in the server logs so the user
    // can diagnose "dataset landed in wrong place" reports without
    // having to instrument the worker. One line per deploy.
    console.log('[PipelineDeploy] folder resolution:', {
      pipelineId,
      pipelineProjectId: pipeline.project_id,
      savedDeployConfig: pipeline.deploy_config,
      cfgFolderId,
      validationDetail,
      resolvedOutputFolderId,
    });

    // Seed the task list: one `logic` row + one row per output, in
    // the order the user submitted. The worker flips each output's
    // state as it materialises so the panel shows progress by name.
    const tasks: SeedTask[] = [
      { id: 'logic', label: 'Deploy pipeline logic', state: 'pending' },
      ...selectedOutputIds.map<SeedTask>((oid) => {
        const meta = byOutputId.get(oid)!;
        return {
          id: `output:${oid}`,
          label: meta.name,
          state: 'pending',
          outputKind: meta.kind,
        };
      }),
    ];

    // Insert the row first so the deploymentId exists before the
    // worker can ever pick up the job.
    const { data: deployed, error: insErr } = await supabaseRLS
      .from('deployed_pipelines')
      .insert({
        pipeline_id: pipelineId,
        workspace_id: pipeline.workspace_id,
        status: 'pending',
        selected_output_ids: selectedOutputIds,
        tasks,
        triggered_by: ctx.userId,
      })
      .select('id')
      .single<DeployedRow>();

    if (insErr || !deployed) {
      return NextResponse.json(
        { error: 'insert_failed', message: insErr?.message ?? 'unknown' },
        { status: 500 },
      );
    }

    // Enqueue. jobId mirrors deploymentId so a duplicate POST (e.g.
    // rapid double-click) would be a no-op at the BullMQ level too.
    try {
      const queue = getPipelineDeployQueue();
      await queue.add(
        'deploy',
        {
          deploymentId: deployed.id,
          pipelineId,
          workspaceId: pipeline.workspace_id,
          selectedOutputIds,
          outputFolderId: resolvedOutputFolderId,
        },
        { jobId: deployed.id },
      );
    } catch (e: any) {
      // Mark the row failed so the UI can surface the queue error.
      await supabaseRLS
        .from('deployed_pipelines')
        .update({
          status: 'failed',
          finished_at: new Date().toISOString(),
          error_message: e?.message ?? 'Failed to enqueue deploy',
        })
        .eq('id', deployed.id);
      return NextResponse.json(
        { error: 'enqueue_failed', message: e?.message ?? 'unknown' },
        { status: 500 },
      );
    }

    return NextResponse.json({ deploymentId: deployed.id });
  });
}
