// app/api/pipelines/[id]/deployments/[deploymentId]/cancel/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/pipelines/<id>/deployments/<deploymentId>/cancel
//   → { cancelled: true }
//
// Soft-cancel for an in-flight deploy. Updates the row's status to
// 'cancelled' + stamps `finished_at`. The worker checks this status
// before each per-output materialisation step — if it sees
// 'cancelled', it stops pulling more outputs (in-flight one finishes
// naturally) and exits cleanly.
//
// No-op for deployments already in a terminal state (success /
// failed / cancelled). 404 if the deployment doesn't exist or
// doesn't belong to the caller's workspace.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import Redis from 'ioredis';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface DeployedRow {
  id: string;
  workspace_id: string;
  status: string;
  tasks: unknown;
  started_at: string | null;
}

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; deploymentId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId, deploymentId } = await params;
    if (!pipelineId || !deploymentId) {
      return NextResponse.json({ error: 'ids_required' }, { status: 400 });
    }

    const { data: row, error: fetchErr } = await supabaseRLS
      .from('deployed_pipelines')
      .select('id, workspace_id, status, tasks, started_at')
      .eq('id', deploymentId)
      .eq('pipeline_id', pipelineId)
      .maybeSingle<DeployedRow>();

    if (fetchErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: fetchErr.message },
        { status: 500 },
      );
    }
    if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (row.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    // Already terminal — idempotent no-op.
    if (row.status === 'success' || row.status === 'failed' || row.status === 'cancelled') {
      return NextResponse.json({ cancelled: true, alreadyTerminal: true });
    }

    // Mark every pending / running task as failed so the snapshot
    // reflects the cancellation cleanly (worker will write the same
    // shape if it picks up the status flip first; whichever wins is
    // identical).
    const cancelledTasks = Array.isArray(row.tasks)
      ? (row.tasks as Array<{ state?: string }>).map((t) =>
          t.state === 'pending' || t.state === 'running'
            ? { ...t, state: 'failed' as const }
            : t,
        )
      : [];

    const finishedAt = new Date().toISOString();
    const { error: updErr } = await supabaseRLS
      .from('deployed_pipelines')
      .update({
        status: 'cancelled',
        finished_at: finishedAt,
        tasks: cancelledTasks,
      })
      .eq('id', deploymentId);

    if (updErr) {
      return NextResponse.json(
        { error: 'cancel_failed', message: updErr.message },
        { status: 500 },
      );
    }

    // Push the cancellation snapshot to Redis so the SSE listener
    // closes the stream + the UI flips immediately, without waiting
    // for the worker to publish its next update.
    try {
      const redisUrl = process.env.REDIS_URL;
      if (redisUrl) {
        const pub = new Redis(redisUrl, {
          maxRetriesPerRequest: null,
          enableReadyCheck: false,
          lazyConnect: true,
          tls: redisUrl.includes('upstash.io') ? {} : undefined,
        });
        await pub.connect();
        await pub.publish(
          `deploy:${deploymentId}`,
          JSON.stringify({
            status: 'cancelled',
            tasks: cancelledTasks,
            startedAt: row.started_at,
            finishedAt,
            errorMessage: null,
          }),
        );
        pub.disconnect();
      }
    } catch {
      // SSE will catch up via its initial DB snapshot on reconnect.
    }

    return NextResponse.json({ cancelled: true });
  });
}
