// app/api/schedules/[id]/run/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/schedules/<id>/run  → trigger a manual "Run now".
//   body: { force?: boolean }
//   → 202 { runId }
//
// Mirrors the deploy/table-export enqueue pattern: insert a schedule_runs row
// (status='queued') + enqueue a SCHEDULE_RUN job (jobId=runId for idempotency).
// Overlap guard: refuse if a run is already in flight unless force=true.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getScheduleRunQueue } from '@/lib/queues/definitions';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId } = ctx;

    const { id: scheduleId } = await params;
    if (!scheduleId) return NextResponse.json({ error: 'id required' }, { status: 400 });

    let body: any = {};
    try { body = await request.json(); } catch { /* empty body is fine */ }
    const force = body?.force === true;

    // RLS scopes the read to the caller's workspace.
    const { data: sched, error: sErr } = await supabaseRLS
      .from('schedules')
      .select('id, workspace_id, state, build_type, paused')
      .eq('id', scheduleId)
      .maybeSingle();
    if (sErr) return NextResponse.json({ error: sErr.message }, { status: 500 });
    if (!sched) return NextResponse.json({ error: 'schedule_not_found' }, { status: 404 });
    if (sched.state !== 'active') return NextResponse.json({ error: 'schedule_not_active' }, { status: 400 });
    if (sched.paused) return NextResponse.json({ error: 'schedule_paused' }, { status: 400 });

    if (!force) {
      const { data: inflight } = await supabaseRLS
        .from('schedule_runs')
        .select('id')
        .eq('schedule_id', scheduleId)
        .in('status', ['queued', 'running'])
        .limit(1);
      if (inflight && inflight.length > 0) {
        return NextResponse.json({ error: 'run_in_progress', runId: inflight[0].id }, { status: 409 });
      }
    }

    const { data: run, error: runErr } = await supabaseRLS
      .from('schedule_runs')
      .insert({
        schedule_id: scheduleId,
        workspace_id: sched.workspace_id,
        status: 'queued',
        build_type: sched.build_type,
        triggered_by: `manual:${userId}`,
      })
      .select('id')
      .single();
    if (runErr || !run) return NextResponse.json({ error: runErr?.message ?? 'insert_failed' }, { status: 500 });

    try {
      await getScheduleRunQueue().add(
        'run',
        { runId: run.id, scheduleId, workspaceId: sched.workspace_id, triggeredBy: `manual:${userId}` },
        { jobId: run.id },
      );
    } catch (e: any) {
      await supabaseRLS
        .from('schedule_runs')
        .update({ status: 'failed', error_code: 'enqueue_failed', error_message: e?.message ?? 'Failed to enqueue', finished_at: new Date().toISOString() })
        .eq('id', run.id);
      return NextResponse.json({ error: 'enqueue_failed', message: e?.message }, { status: 500 });
    }

    return NextResponse.json({ runId: run.id }, { status: 202 });
  });
}
