// app/api/schedules/[id]/runs/route.ts
// GET /api/schedules/<id>/runs?limit=N  → recent runs for a schedule (history).
// RLS scopes to the caller's workspace. Powers the run history / Metrics view.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: scheduleId } = await params;
    if (!scheduleId) return NextResponse.json({ error: 'id required' }, { status: 400 });
    const limit = Math.min(Number(request.nextUrl.searchParams.get('limit')) || 25, 100);

    const { data, error } = await supabaseRLS
      .from('schedule_runs')
      .select('id, status, triggered_by, build_type, build_set, child_jobs, error_code, error_message, started_at, finished_at, created_at')
      .eq('schedule_id', scheduleId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ runs: data || [] });
  });
}
