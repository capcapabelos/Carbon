// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/chains/[rootId]/stats/route.ts
//
// Fase 6.8 — Diagnostics granular de una chain.
//
// Más profundo que `/chains/:rootId` — expone contadores de events
// canónicos (loop_blocked, max_depth, dispatcher.matched, etc.) que
// el dispatcher emitió durante la vida de la chain. Queries sobre
// action_type_events filtrando por (execution_id IN chain).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const TRACKED_PHASES = [
  'chain.triggered',
  'chain.loop_blocked',
  'chain.max_depth',
  'dispatcher.matched',
  'dispatcher.fanout',
  'ontology.changed',
  'permission.denied',
  'expression.failed',
] as const;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ rootId: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { rootId } = await params;
  if (!rootId) {
    return NextResponse.json({ error: 'bad_request', message: 'rootId required' }, { status: 400 });
  }

  try {
    // 1. IDs de todas las executions en la cadena.
    const { data: execs, error: execErr } = await supabaseRLS
      .from('action_type_executions')
      .select('id, depth, succeeded, error_code, duration_ms, items_produced, objects_upserted, objects_updated')
      .eq('root_execution_id', rootId);

    if (execErr) {
      return NextResponse.json({ error: execErr.message }, { status: 500 });
    }

    const executions = execs ?? [];
    if (executions.length === 0) {
      return NextResponse.json({ error: 'chain_not_found' }, { status: 404 });
    }

    const execIds = executions.map(e => (e as any).id);

    // 2. Events relevantes de la cadena (batch single query).
    const { data: events, error: evErr } = await supabaseRLS
      .from('action_type_events')
      .select('execution_id, phase, level, duration_ms')
      .in('execution_id', execIds)
      .in('phase', TRACKED_PHASES as unknown as string[]);

    if (evErr) {
      return NextResponse.json({ error: evErr.message }, { status: 500 });
    }

    // 3. Aggregate events by phase.
    const eventsByPhase: Record<string, number> = {};
    for (const phase of TRACKED_PHASES) eventsByPhase[phase] = 0;
    for (const e of events ?? []) {
      const p = (e as any).phase as string;
      if (p in eventsByPhase) eventsByPhase[p] += 1;
    }

    // 4. Execution counters.
    const byStatus = { succeeded: 0, failed: 0, denied: 0 };
    const depthHistogram: Record<number, number> = {};
    let maxDepth = 0;
    let totalDurationMs = 0;
    let totalItemsProduced = 0;
    let totalObjectsWritten = 0;

    for (const e of executions as any[]) {
      if (e.error_code === 'PERMISSION_DENIED') byStatus.denied += 1;
      else if (e.succeeded) byStatus.succeeded += 1;
      else byStatus.failed += 1;

      const d = Number(e.depth ?? 0);
      depthHistogram[d] = (depthHistogram[d] ?? 0) + 1;
      if (d > maxDepth) maxDepth = d;

      totalDurationMs     += Number(e.duration_ms ?? 0);
      totalItemsProduced  += Number(e.items_produced ?? 0);
      totalObjectsWritten += Number(e.objects_upserted ?? 0) + Number(e.objects_updated ?? 0);
    }

    // 5. Fanout per depth: avg children per node at each depth.
    //    Para cada depth d: fanout_d = count(depth=d+1) / count(depth=d).
    const fanoutByDepth: Record<number, number> = {};
    for (let d = 0; d <= maxDepth; d++) {
      const at     = depthHistogram[d] ?? 0;
      const below  = depthHistogram[d + 1] ?? 0;
      fanoutByDepth[d] = at > 0 ? Math.round((below / at) * 100) / 100 : 0;
    }

    return NextResponse.json({
      rootExecutionId: rootId,
      totalExecutions: executions.length,
      maxDepth,
      byStatus,
      depthHistogram,
      fanoutByDepth,
      totals: {
        durationMs:     totalDurationMs,
        itemsProduced:  totalItemsProduced,
        objectsWritten: totalObjectsWritten,
      },
      events: eventsByPhase,
      health: {
        loopBlocked:   eventsByPhase['chain.loop_blocked']    ?? 0,
        maxDepthHits:  eventsByPhase['chain.max_depth']       ?? 0,
        permissionDenied: eventsByPhase['permission.denied']   ?? 0,
        expressionFail:   eventsByPhase['expression.failed']   ?? 0,
      },
    });
  } catch (err: any) {
    console.error('[chains/stats] GET error:', err);
    return NextResponse.json(
      { error: 'internal_error', message: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
