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
// in order — pushing per-task updates back to the row and to a Redis
// channel the SSE endpoint streams to the frontend.
//
// The tasks shape mirrors the frontend's DeployTask exactly:
//   { id: string; label: string; state: 'pending'|'running'|'done'|'failed';
//     progress?: { current: number; total: number } }
// so the SSE updates carry the full snapshot verbatim — zero shape
// translation between worker, DB, and UI.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getPipelineDeployQueue } from '@/lib/queues/definitions';

interface PipelineRow {
  id: string;
  workspace_id: string;
}

interface DeployedRow {
  id: string;
}

interface SeedTask {
  id: string;
  label: string;
  state: 'pending' | 'running';
  progress?: { current: number; total: number };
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

    // Auth gate — the caller must own the pipeline.
    const { data: pipeline, error: pErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id')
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

    // Seed the task list. Same two-step shape the frontend mock
    // already expects: deploy logic for N targets, then build each
    // output (current/total progress).
    const targets = selectedOutputIds.length;
    const tasks: SeedTask[] = [
      {
        id: 'logic',
        label: `Deploying logic for ${targets} target${targets === 1 ? '' : 's'}`,
        state: 'pending',
      },
      {
        id: 'build',
        label: 'Building outputs',
        state: 'pending',
        progress: { current: 0, total: targets },
      },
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
