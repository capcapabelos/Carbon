// app/api/table-exports/runs/route.ts
// Latest run for an export. The Build tab fetches this on mount so a finished
// run's success/error state (and an in-flight run) survives a page refresh —
// table_export_runs is the source of truth, same shape as runs/[runId].

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const exportId = url.searchParams.get('exportId');
    if (!exportId) return NextResponse.json({ error: 'exportId required' }, { status: 400 });

    // History mode: every SUCCESSFUL build for this export, newest first, with
    // its transaction details. Powers the export detail "History" tab.
    if (url.searchParams.get('history')) {
      const { data, error } = await supabaseRLS
        .from('table_export_runs')
        .select('id, export_id, status, export_mode, destination, dataset_name, rows_exported, started_at, finished_at, created_at, triggered_by')
        .eq('export_id', exportId)
        .eq('status', 'succeeded')
        .order('finished_at', { ascending: false, nullsFirst: false })
        .limit(100);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ runs: data ?? [] });
    }

    const { data, error } = await supabaseRLS
      .from('table_export_runs')
      .select('id, export_id, status, export_mode, destination, dataset_name, rows_exported, error_code, error_message, error_columns, started_at, finished_at, created_at')
      .eq('export_id', exportId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ run: data ?? null });
  });
}
