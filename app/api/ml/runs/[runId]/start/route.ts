// app/api/ml/runs/[runId]/start/route.ts
//
// POST /api/ml/runs/:runId/start
//   → 200 { run }                  — BullMQ job enqueued, run picked up by worker
//   → 404 run_not_found            — run absent (or hidden by RLS)
//   → 409 run_already_started      — status is not 'pending' (already running/done/cancelled)
//   → 409 workspace_training_busy  — another run is already active in this workspace
//
// Used by the overview's "Start training run" blue button to start a
// pending run that was created as a placeholder when the user saved a
// configuration in the changelog. Idempotent: a second POST on a row
// that's already running is a no-op (returns the current row).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getMLTrainingQueue } from '@/lib/queues/definitions';
import { queueLogger } from '@/lib/logger';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });

    // Read the row first so we can surface a typed error when the
    // status doesn't allow starting (already running / terminal).
    const { data: run, error: lookupErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, workspace_id, status, bullmq_job_id')
      .eq('id', runId)
      .maybeSingle<{ id: string; workspace_id: string; status: string; bullmq_job_id: string | null }>();

    if (lookupErr) {
      return NextResponse.json({ error: 'run_lookup_failed', message: lookupErr.message }, { status: 500 });
    }
    if (!run) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });

    if (run.status === 'running') {
      // Idempotent: already started.
      return NextResponse.json({ run, already: true });
    }
    if (run.status !== 'pending') {
      return NextResponse.json(
        { error: 'run_already_terminal', message: `cannot start a run with status='${run.status}'` },
        { status: 409 },
      );
    }

    // Concurrency cap is enforced by the partial UNIQUE index on
    // (workspace_id) WHERE status IN ('pending','running'). The cap=1
    // is satisfied here because the row is already in 'pending', which
    // means no OTHER row is pending or running for this workspace.
    // BullMQ will flip status to 'running' as the worker picks it up.

    // '-' separator, not ':' — BullMQ 5.x rejects colons in custom
    // jobIds unless they split into exactly 3 parts (legacy repeatable
    // job format). Matches the format createTrainingRunV2 uses.
    const jobId = run.bullmq_job_id ?? `ml-run-${run.id}`;
    try {
      const queue = getMLTrainingQueue();
      // The run is normally already enqueued with a 30s grace delay
      // (auto-train on Save). "Start training run" breaks that delay —
      // promote the delayed job so the worker picks it up now. If the
      // job isn't there (legacy placeholder with no job), enqueue it.
      const existing = run.bullmq_job_id ? await queue.getJob(run.bullmq_job_id) : null;
      if (existing) {
        try {
          await existing.promote();
        } catch {
          // Already promoted / waiting / active — nothing to do.
        }
      } else {
        await queue.add('train', { runId: run.id }, { jobId });
        await supabaseRLS.from('ml_training_runs').update({ bullmq_job_id: jobId }).eq('id', run.id);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown';
      return NextResponse.json({ error: 'enqueue_failed', message }, { status: 500 });
    }

    queueLogger.info({ runId: run.id, jobId, workspaceId: run.workspace_id }, '[ML v2] Pending run started');

    return NextResponse.json({
      run: { ...run, bullmq_job_id: jobId },
    });
  });
}
