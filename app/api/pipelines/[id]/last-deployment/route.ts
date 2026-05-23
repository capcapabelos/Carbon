// app/api/pipelines/[id]/last-deployment/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET /api/pipelines/<id>/last-deployment
//   → { deployment: null } when no deploys recorded
//   → { deployment: { id, status, startedAt, finishedAt, createdAt,
//                     errorMessage } } for the most-recent attempt
//
// Powers the "Last deployment" chip in the right-rail deploy panel
// (header row above the tabs). RLS-scoped via supabaseRLS — the
// caller only sees their workspace's deployments. Used as a polled
// summary, not a real-time stream — the SSE endpoint owns the live
// view of an in-flight deploy.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface PipelineRow {
  id: string;
  workspace_id: string;
}

interface DeployedRow {
  id: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  error_message: string | null;
  /** Per-task snapshot the worker stamped — write results, error
   *  codes, specPatchFailed flags. Surfacing this lets the panel
   *  render the full chip state on cold-load (page refresh after
   *  the SSE stream closed) rather than collapsing to just the
   *  status badge. JSONB array on `deployed_pipelines.tasks`. */
  tasks: unknown;
}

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

    // Auth gate via the pipeline row.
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

    const { data: rows, error: dErr } = await supabaseRLS
      .from('deployed_pipelines')
      .select('id, status, started_at, finished_at, created_at, error_message, tasks')
      .eq('pipeline_id', pipelineId)
      .order('created_at', { ascending: false })
      .limit(1);

    if (dErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: dErr.message },
        { status: 500 },
      );
    }

    const row = (rows ?? [])[0] as DeployedRow | undefined;
    if (!row) {
      return NextResponse.json({ deployment: null });
    }

    return NextResponse.json({
      deployment: {
        id: row.id,
        status: row.status,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        createdAt: row.created_at,
        errorMessage: row.error_message,
        tasks: Array.isArray(row.tasks) ? row.tasks : [],
      },
    });
  });
}
