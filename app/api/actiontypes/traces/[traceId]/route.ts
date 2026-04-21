// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/traces/[traceId]/route.ts
//
// Fase 0.6 — Consulta de cadena por traceId / rootTraceId.
//
// Dos modos (query param `scope`):
//   · scope=trace (default) → sólo la ejecución de ese traceId
//   · scope=chain           → TODA la cadena (rootTraceId) agrupada
//                             por ejecución, en orden cronológico.
//
// Valor principal: ver una run de canvas con 5 action types como una
// sola timeline anidada con padre/hijos reales.
//
// Forma de salida (chain)
// ───────────────────────
//   {
//     rootTraceId,
//     startedAt, endedAt, durationMs,
//     executions: [
//       {
//         id, actionTypeId, traceId, source, succeeded,
//         startedAt, endedAt, durationMs, offsetMs,
//         eventCount,
//       },
//       ...
//     ],
//     counts: { total, succeeded, failed },
//   }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const TRACE_HEX_RE = /^[0-9a-f]{32}$/;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ traceId: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { traceId } = await params;
  if (!traceId || !TRACE_HEX_RE.test(traceId)) {
    return NextResponse.json({ error: 'invalid_trace_id' }, { status: 400 });
  }

  const { searchParams } = new URL(req.url);
  const scope = searchParams.get('scope') === 'chain' ? 'chain' : 'trace';

  try {
    if (scope === 'trace') {
      return await handleSingleTrace(traceId);
    }
    return await handleChain(traceId);
  } catch (err: any) {
    console.error('[ActionType Traces] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ── Single trace: el row de executions + conteo de eventos ────────

async function handleSingleTrace(traceId: string) {
  const { data: execution, error: execErr } = await supabaseRLS
    .from('action_type_executions')
    .select('id, action_type_id, trace_id, root_trace_id, service, resource, operation, succeeded, error, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, event_count, created_at')
    .eq('trace_id', traceId)
    .maybeSingle();

  if (execErr) return NextResponse.json({ error: execErr.message }, { status: 500 });
  if (!execution) return NextResponse.json({ error: 'trace_not_found' }, { status: 404 });

  return NextResponse.json({ execution });
}

// ── Chain: toda la cadena por rootTraceId ─────────────────────────

async function handleChain(traceId: string) {
  // 1. Resolver rootTraceId a partir del traceId (puede venir el root directamente)
  const { data: anchor, error: anchorErr } = await supabaseRLS
    .from('action_type_executions')
    .select('root_trace_id, trace_id')
    .or(`trace_id.eq.${traceId},root_trace_id.eq.${traceId}`)
    .order('created_at', { ascending: true })
    .limit(1);

  if (anchorErr) return NextResponse.json({ error: anchorErr.message }, { status: 500 });
  if (!anchor || anchor.length === 0) {
    return NextResponse.json({ error: 'chain_not_found' }, { status: 404 });
  }

  const rootTraceId = anchor[0].root_trace_id || anchor[0].trace_id;

  // 2. Traer todas las executions de la cadena
  const { data: executions, error: execErr } = await supabaseRLS
    .from('action_type_executions')
    .select('id, action_type_id, trace_id, root_trace_id, service, resource, operation, succeeded, error, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, event_count, action_type_version_id, action_type_version_number, created_at')
    .eq('root_trace_id', rootTraceId)
    .order('created_at', { ascending: true });

  if (execErr) return NextResponse.json({ error: execErr.message }, { status: 500 });
  if (!executions || executions.length === 0) {
    return NextResponse.json({ error: 'chain_empty' }, { status: 404 });
  }

  // 3. Cálculos agregados
  const firstStart = new Date(executions[0].created_at).getTime();
  const lastEnd    = executions.reduce((max, e) => {
    const end = new Date(e.created_at).getTime() + (e.duration_ms || 0);
    return end > max ? end : max;
  }, firstStart);

  const counts = {
    total:     executions.length,
    succeeded: executions.filter(e => e.succeeded).length,
    failed:    executions.filter(e => !e.succeeded).length,
  };

  return NextResponse.json({
    rootTraceId,
    startedAt:   new Date(firstStart).toISOString(),
    endedAt:     new Date(lastEnd).toISOString(),
    durationMs:  lastEnd - firstStart,
    executions: executions.map(e => ({
      id:              e.id,
      actionTypeId:    e.action_type_id,
      traceId:         e.trace_id,
      rootTraceId:     e.root_trace_id,
      service:         e.service,
      resource:        e.resource,
      operation:       e.operation,
      succeeded:       e.succeeded,
      error:           e.error,
      itemsProduced:   e.items_produced,
      objectsUpserted: e.objects_upserted,
      objectsUpdated:  e.objects_updated,
      objectsSkipped:  e.objects_skipped,
      errorCount:      e.error_count,
      durationMs:      e.duration_ms,
      eventCount:      e.event_count,
      actionTypeVersionId:     e.action_type_version_id     ?? null,
      actionTypeVersionNumber: e.action_type_version_number ?? null,
      startedAt:       e.created_at,
      offsetMs:        new Date(e.created_at).getTime() - firstStart,
    })),
    counts,
  });
}
