// app/api/ml/runs/[runId]/route.ts
//
// ML training run detail — run row + metric series + params + artifacts.
//
// GET /api/ml/runs/:runId
//   → { run, params, metrics, artifacts, snapshot }
//
// All queries go through supabaseRLS, so RLS hides runs from workspaces
// the caller doesn't belong to (404 instead of 403, by design).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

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
      .select('id, workspace_id, name, description, dataset_snapshot_id, config, purpose, config_version, status, error, error_code, bullmq_job_id, idempotency_key, started_at, finished_at, duration_ms, initiated_by, created_at, updated_at')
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
        .select('id, name, uri, hash, size_bytes, content_type, artifact_kind, created_at')
        .eq('run_id', runId)
        .order('created_at'),
    ]);

    return NextResponse.json({
      run,
      snapshot: snapshotRes.data ?? null,
      params: paramsRes.data ?? [],
      metrics: metricsRes.data ?? [],
      artifacts: artifactsRes.data ?? [],
    });
  });
}
