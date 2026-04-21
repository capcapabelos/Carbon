// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/executions/[id]/events/route.ts
//
// Fase 0.6 — Lectura del stream de eventos de una ejecución concreta.
//
// Consumidores:
//   · UI History → detalle de una run (evento por evento)
//   · CLI/debug  → `curl /api/.../events?level=error`
//
// Append-only a nivel DB → el endpoint es 100% lectura (GET only).
// RLS en action_type_events ya restringe a workspaces del caller,
// pero además verificamos requirePermission('view') para bloquear
// roles sin acceso de lectura al workspace.
//
// Query params
// ────────────
//   ?level=error|warn|info|debug   filtra por severity (repetible)
//   ?phase=delegate.*|load.failed  glob literal (contains) + exact
//   ?since=ISO                     ts >=
//   ?before=ISO                    ts <  (cursor pagination)
//   ?limit=N                       default 200, max 1000
//   ?order=asc|desc                default asc (timeline natural)
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id: executionId } = await params;
  if (!executionId) {
    return NextResponse.json({ error: 'Missing executionId' }, { status: 400 });
  }

  const { searchParams } = new URL(req.url);
  const levels       = searchParams.getAll('level');       // repetible
  const phaseFilter  = searchParams.get('phase');          // substring match
  const since        = searchParams.get('since');
  const before       = searchParams.get('before');
  const limit        = Math.min(1000, Math.max(1, Number(searchParams.get('limit') || 200)));
  const order        = searchParams.get('order') === 'desc' ? 'desc' : 'asc';

  try {
    // 1. Resolver la ejecución (RLS-guarded → cross-workspace rechaza aquí)
    const { data: execution, error: execErr } = await supabaseRLS
      .from('action_type_executions')
      .select('id, action_type_id, trace_id, root_trace_id, succeeded, event_count, created_at')
      .eq('id', executionId)
      .maybeSingle();

    if (execErr) return NextResponse.json({ error: execErr.message }, { status: 500 });
    if (!execution) return NextResponse.json({ error: 'execution_not_found' }, { status: 404 });

    // 2. Query de eventos
    let q = supabaseRLS
      .from('action_type_events')
      .select('id, trace_id, span_id, parent_span_id, root_trace_id, action_type_id, phase, level, ts, duration_ms, payload, source, hostname, created_at')
      .eq('execution_id', executionId)
      .order('ts', { ascending: order === 'asc' })
      .limit(limit);

    if (levels.length > 0)  q = q.in('level', levels);
    if (phaseFilter)        q = q.ilike('phase', `%${phaseFilter}%`);
    if (since)              q = q.gte('ts', since);
    if (before)             q = q.lt('ts', before);

    const { data: events, error: evErr } = await q;
    if (evErr) return NextResponse.json({ error: evErr.message }, { status: 500 });

    // 3. Cursor — ts del último evento si se alcanza el limit
    const nextCursor = events && events.length === limit
      ? { before: events[events.length - 1].ts }
      : null;

    return NextResponse.json({
      execution: {
        id:            execution.id,
        actionTypeId:  execution.action_type_id,
        traceId:       execution.trace_id,
        rootTraceId:   execution.root_trace_id,
        succeeded:     execution.succeeded,
        eventCount:    execution.event_count,
        createdAt:     execution.created_at,
      },
      events: events || [],
      nextCursor,
    });
  } catch (err: any) {
    console.error('[ActionType Events] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
