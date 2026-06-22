// app/api/schedules/[id]/pause/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/schedules/<id>/pause  → pause / resume a schedule.
//   body: { paused: boolean }
//   → 200 { schedule }
//
// Pausing stops all FUTURE executions until resumed; in-progress runs continue
// to completion (the worker only checks `paused` when it starts a run). There is
// NO max run-time cap — how long a run takes is governed by the schedule's own
// build. Pausing removes the time repeatable; resuming re-registers it.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { activateScheduleRepeatable, deactivateScheduleRepeatable } from '@/lib/schedules/repeatable';
import { apiLogger } from '@/lib/logger';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: scheduleId } = await params;
    if (!scheduleId) return NextResponse.json({ error: 'id required' }, { status: 400 });

    let body: any = {};
    try { body = await request.json(); } catch { /* default below */ }
    const paused = body?.paused !== false; // default to pausing

    // RLS scopes the update to the caller's workspace; the state='active' filter
    // refuses pausing an archived (lifecycle-retired) schedule. Returns the fresh row.
    const { data: sched, error } = await supabaseRLS
      .from('schedules')
      .update({ paused })
      .eq('id', scheduleId)
      .eq('state', 'active')
      .select('*')
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!sched) return NextResponse.json({ error: 'schedule_not_found_or_inactive' }, { status: 404 });

    // Mirror the repeatable: gone while paused, restored on resume (time only).
    try {
      if (paused) {
        await deactivateScheduleRepeatable(sched.id, sched.workspace_id);
      } else if (sched.trigger_type === 'time' && sched.config?.time) {
        await activateScheduleRepeatable({
          scheduleId: sched.id,
          workspaceId: sched.workspace_id,
          time: sched.config.time,
          anchor: sched.created_at ? new Date(sched.created_at) : undefined,
        });
      }
    } catch (e: any) {
      // Queue hiccup must not fail the toggle — the row is the SSOT and the worker
      // re-checks `paused` before any run. Log so an orphaned repeatable is visible.
      apiLogger.warn({ scheduleId: sched.id, paused, error: e?.message }, '[SchedulePause] repeatable sync failed; job may be orphaned');
    }

    return NextResponse.json({ schedule: sched });
  });
}
