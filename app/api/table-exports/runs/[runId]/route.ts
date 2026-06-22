// app/api/table-exports/runs/[runId]/route.ts
// Build-status read for a single export run. The Build tab polls this until
// the run reaches a terminal state. table_export_runs is the source of truth
// (the worker writes status + structured error here).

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
    if (!runId) return NextResponse.json({ error: 'runId required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('table_export_runs')
      .select('id, export_id, status, export_mode, destination, dataset_name, rows_exported, error_code, error_message, error_columns, started_at, finished_at, created_at')
      .eq('id', runId)
      .maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
    return NextResponse.json({ run: data });
  });
}
