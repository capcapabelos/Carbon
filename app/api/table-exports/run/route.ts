// app/api/table-exports/run/route.ts
// Trigger a table-export run. Mirrors the pipeline-deploy enqueue pattern:
// insert a table_export_runs row (status='queued') + enqueue a BullMQ job
// (jobId = runId for idempotency). The table-export-worker consumes it and
// progresses the run; the UI polls GET /api/table-exports/runs/<id>.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getTableExportQueue } from '@/lib/queues/definitions';

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const exportId = typeof body?.exportId === 'string' ? body.exportId : '';
  if (!exportId) return NextResponse.json({ error: 'exportId required' }, { status: 400 });

  // Validate the export exists (RLS scopes it to the caller's workspace).
  const { data: exp, error: expErr } = await supabaseRLS
    .from('table_exports')
    .select('id, export_mode, destination_schema, destination_table, dataset_name')
    .eq('id', exportId)
    .maybeSingle();
  if (expErr) return NextResponse.json({ error: expErr.message }, { status: 500 });
  if (!exp) return NextResponse.json({ error: 'export_not_found' }, { status: 404 });

  const destination = exp.destination_schema && exp.destination_table
    ? `${exp.destination_schema}.${exp.destination_table}`
    : (exp.destination_table || null);

  // Seed the run row (queued).
  const { data: run, error: runErr } = await supabaseRLS
    .from('table_export_runs')
    .insert({
      export_id: exportId,
      workspace_id: workspaceId,
      status: 'queued',
      export_mode: exp.export_mode,
      destination,
      dataset_name: exp.dataset_name,
      triggered_by: userId,
    })
    .select('id')
    .single();
  if (runErr) return NextResponse.json({ error: runErr.message }, { status: 500 });

  // Enqueue the job (jobId = runId → idempotent on rapid re-clicks).
  try {
    const queue = getTableExportQueue();
    await queue.add('run', { runId: run.id, exportId }, { jobId: run.id });
  } catch (e: any) {
    await supabaseRLS
      .from('table_export_runs')
      .update({ status: 'failed', error_code: 'enqueue_failed', error_message: e?.message ?? 'Failed to enqueue', finished_at: new Date().toISOString() })
      .eq('id', run.id);
    return NextResponse.json({ error: 'enqueue_failed', message: e?.message }, { status: 500 });
  }

  return NextResponse.json({ runId: run.id }, { status: 202 });
}
