// app/api/ml/runs/[runId]/route.ts
//
// ML training run detail — run row + metric series + params + artifacts.
//
// GET /api/ml/runs/:runId
//   → { run, params, metrics, artifacts, snapshot }
//
// DELETE /api/ml/runs/:runId   (Phase 5.1)
//   → 200 { run }                 — cancel succeeded, status='cancelled'
//   → 404 run_not_found           — run absent (or hidden by RLS)
//   → 409 run_already_terminal    — status already succeeded/failed/cancelled
//
// All queries go through supabaseRLS, so RLS hides runs from workspaces
// the caller doesn't belong to (404 instead of 403, by design).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getMLTrainingQueue } from '@/lib/queues/definitions';
import { queueLogger } from '@/lib/logger';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });

    const { data: run, error: runErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, workspace_id, name, description, dataset_snapshot_id, model_id, config, purpose, config_version, status, error, error_code, bullmq_job_id, idempotency_key, started_at, finished_at, duration_ms, initiated_by, created_at, updated_at')
      .eq('id', runId)
      .maybeSingle();

    if (runErr) return NextResponse.json({ error: 'run_lookup_failed', message: runErr.message }, { status: 500 });
    if (!run) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });

    const [snapshotRes, paramsRes, metricsRes, artifactsRes] = await Promise.all([
      supabaseRLS
        .from('ml_dataset_snapshots')
        .select('id, dataset_id, version, row_count, schema_hash, columns, storage_uri, storage_format, created_at')
        .eq('id', run.dataset_snapshot_id)
        .maybeSingle(),
      supabaseRLS
        .from('ml_run_params')
        .select('key, value, created_at')
        .eq('run_id', runId)
        .order('key'),
      supabaseRLS
        .from('ml_run_metrics')
        .select('key, step, value, timestamp_ms')
        .eq('run_id', runId)
        .order('step'),
      supabaseRLS
        .from('ml_run_artifacts')
        .select('id, name, uri, hash, size_bytes, content_type, artifact_kind, inline_content, created_at')
        .eq('run_id', runId)
        .order('created_at'),
    ]);

    // Resolve dataset name + file_id for the snapshot so the Overview's
    // "Input datasets" row shows a clickable label that deep-links to
    // the Datasets tab with that dataset pre-selected.
    let snapshot:
      | (NonNullable<typeof snapshotRes.data> & {
          dataset_name?: string | null;
          dataset_file_id?: string | null;
        })
      | null = snapshotRes.data ?? null;
    if (snapshot?.dataset_id) {
      const { data: ds } = await supabaseRLS
        .from('datasets')
        .select('id, name, file_id')
        .eq('id', snapshot.dataset_id)
        .maybeSingle<{ id: string; name: string | null; file_id: string | null }>();
      let datasetName: string | null = ds?.name ?? null;
      const fileId: string | null = ds?.file_id ?? null;
      if (!datasetName && fileId) {
        const { data: pf } = await supabaseRLS
          .from('project_files')
          .select('name')
          .eq('id', fileId)
          .maybeSingle<{ name: string | null }>();
        datasetName = pf?.name ?? null;
      }
      snapshot = { ...snapshot, dataset_name: datasetName, dataset_file_id: fileId };
    }

    return NextResponse.json({
      run,
      snapshot,
      params: paramsRes.data ?? [],
      metrics: metricsRes.data ?? [],
      artifacts: artifactsRes.data ?? [],
    });
  });
}


// ─────────────────────────────────────────────────────────────────
// DELETE — cancel a non-terminal run
// ─────────────────────────────────────────────────────────────────
//
// Lifecycle invariants we honour:
//   1. Idempotent on terminal state: a second cancel against an
//      already-cancelled run returns 409 instead of double-mutating.
//   2. RLS-gated: the supabaseRLS UPDATE only succeeds when the
//      caller belongs to the run's workspace. 404 on miss.
//   3. Status transition is atomic: a single UPDATE flips status +
//      stamps finished_at + error_code. No race with the worker
//      because the worker either (a) hasn't picked up the BullMQ
//      job yet (we remove it below) or (b) is already running, in
//      which case the next status check on its side will see
//      'cancelled' and bail out.
//   4. BullMQ removal is best-effort: a removal failure does NOT
//      undo the DB cancel. We log it and let the caller move on.
//
// Phase 5.1 limitation: when the Python runner is mid-stream we
// don't yet forward an AbortSignal end-to-end, so the in-flight
// /train/v2 SSE will keep running until it finishes (its work is
// then wasted — the DB row is already cancelled). Wiring the
// AbortController through processTrainingRun → PythonRunnerV2 is a
// later iteration; the DB + queue surfaces are enough to unblock
// the workspace concurrency cap immediately.

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) {
      return NextResponse.json({ error: 'runId_required' }, { status: 400 });
    }

    // Pre-flight: load the current state so we can reject a cancel
    // on an already-terminal run with a meaningful 409 instead of a
    // silent UPDATE no-op.
    const { data: existing, error: lookupErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, status, bullmq_job_id, started_at')
      .eq('id', runId)
      .maybeSingle<{
        id: string;
        status: string;
        bullmq_job_id: string | null;
        started_at: string | null;
      }>();

    if (lookupErr) {
      return NextResponse.json(
        { error: 'run_lookup_failed', message: lookupErr.message },
        { status: 500 },
      );
    }
    if (!existing) {
      return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
    }
    if (TERMINAL_STATUSES.has(existing.status)) {
      return NextResponse.json(
        { error: 'run_already_terminal', status: existing.status },
        { status: 409 },
      );
    }

    // Compute duration_ms relative to started_at when present.
    const durationMs = existing.started_at
      ? Math.max(0, Date.now() - new Date(existing.started_at).getTime())
      : null;

    const { data: updated, error: updateErr } = await supabaseRLS
      .from('ml_training_runs')
      .update({
        status: 'cancelled',
        error: 'Cancelled by user',
        error_code: 'USER_CANCELLED',
        finished_at: new Date().toISOString(),
        duration_ms: durationMs,
      })
      .eq('id', runId)
      // Defense in depth: only flip if still non-terminal. Protects
      // against a race where the worker marks the run succeeded
      // between our lookup and our update.
      .in('status', ['pending', 'running'])
      .select('id, status, error, error_code, finished_at, duration_ms')
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json(
        { error: 'cancel_failed', message: updateErr.message },
        { status: 500 },
      );
    }
    if (!updated) {
      // The race materialised — the worker beat us to a terminal
      // status. Re-read to report what happened.
      const { data: latest } = await supabaseRLS
        .from('ml_training_runs')
        .select('status')
        .eq('id', runId)
        .maybeSingle<{ status: string }>();
      return NextResponse.json(
        { error: 'run_already_terminal', status: latest?.status ?? 'unknown' },
        { status: 409 },
      );
    }

    // Best-effort BullMQ removal. The worker uses jobId = `ml-run-${id}`
    // (deterministic per createTrainingRun); removing the job stops
    // queued work immediately. If the job is already active, BullMQ
    // returns false and we log but don't fail the cancel.
    try {
      const queue = getMLTrainingQueue();
      const jobId = existing.bullmq_job_id ?? `ml-run-${runId}`;
      const job = await queue.getJob(jobId);
      if (job) {
        const removed = await job.remove().catch(() => false);
        queueLogger.info(
          { runId, jobId, removed: removed !== false },
          '[ML cancel] BullMQ job removal attempt',
        );
      }
    } catch (err: any) {
      queueLogger.warn(
        { runId, error: err?.message ?? 'unknown' },
        '[ML cancel] BullMQ removal failed — DB cancel still applied',
      );
    }

    return NextResponse.json({ run: updated });
  });
}
