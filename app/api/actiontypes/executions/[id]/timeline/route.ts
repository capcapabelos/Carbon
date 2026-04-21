// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/executions/[id]/timeline/route.ts
//
// Fase 0.6 — Waterfall pre-computado.
//
// Devuelve los spans de una ejecución ya correlacionados (started ↔
// completed/failed por span_id), con offsets relativos al inicio y
// duraciones. Consumer principal: UI timeline. Servido lista para
// render sin post-procesado cliente.
//
// Forma de salida
// ───────────────
//   {
//     execution: { id, traceId, rootTraceId, startedAt, endedAt, durationMs, succeeded, eventCount },
//     spans: [
//       {
//         spanId, parentSpanId, phase, level,
//         tsStart, tsEnd, durationMs, offsetMs,
//         startPayload, endPayload,
//         status: 'completed' | 'failed' | 'open' | 'point',
//       },
//       ...
//     ],
//     standaloneEvents: [ ... eventos puntuales no pertenecientes a spans ... ]
//   }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface RawEvent {
  id: number;
  span_id: string;
  parent_span_id: string | null;
  phase: string;
  level: string;
  ts: string;
  duration_ms: number | null;
  payload: Record<string, any>;
  source: string;
  hostname: string | null;
}

interface TimelineSpan {
  spanId: string;
  parentSpanId: string | null;
  phase: string;          // phase base (sin .started / .completed / .failed)
  level: string;
  tsStart: string;
  tsEnd: string;
  durationMs: number;
  offsetMs: number;       // ms desde el inicio de la ejecución
  startPayload: Record<string, any>;
  endPayload: Record<string, any>;
  status: 'completed' | 'failed' | 'open' | 'point';
  source: string;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id: executionId } = await params;
  if (!executionId) {
    return NextResponse.json({ error: 'Missing executionId' }, { status: 400 });
  }

  try {
    const { data: execution, error: execErr } = await supabaseRLS
      .from('action_type_executions')
      .select('id, action_type_id, trace_id, root_trace_id, succeeded, event_count, created_at, duration_ms, action_type_version_id, action_type_version_number')
      .eq('id', executionId)
      .maybeSingle();

    if (execErr) return NextResponse.json({ error: execErr.message }, { status: 500 });
    if (!execution) return NextResponse.json({ error: 'execution_not_found' }, { status: 404 });

    // Pedimos TODOS los eventos — limit alto; si una ejecución tiene
    // >5000 eventos es anómala y el waterfall no rinde de igual modo.
    const { data: rawEvents, error: evErr } = await supabaseRLS
      .from('action_type_events')
      .select('id, span_id, parent_span_id, phase, level, ts, duration_ms, payload, source, hostname')
      .eq('execution_id', executionId)
      .order('ts', { ascending: true })
      .limit(5000);

    if (evErr) return NextResponse.json({ error: evErr.message }, { status: 500 });

    const events = (rawEvents || []) as RawEvent[];

    if (events.length === 0) {
      return NextResponse.json({
        execution: {
          id:                   execution.id,
          traceId:              execution.trace_id,
          rootTraceId:          execution.root_trace_id,
          startedAt:            null,
          endedAt:              null,
          durationMs:           execution.duration_ms ?? 0,
          succeeded:            execution.succeeded,
          eventCount:           0,
          actionTypeVersionId:     execution.action_type_version_id ?? null,
          actionTypeVersionNumber: execution.action_type_version_number ?? null,
        },
        spans: [],
        standaloneEvents: [],
      });
    }

    const executionStartTs = new Date(events[0].ts).getTime();
    const executionEndTs   = new Date(events[events.length - 1].ts).getTime();

    // ── Correlacionar started ↔ completed/failed por span_id ─────
    //
    // La convención es:
    //   {base}.started  → open span
    //   {base}.completed / {base}.failed → close span
    //
    // Si aparece uno sin pareja, queda como 'open' (started sin
    // close → ejecución rota) o 'point' (evento suelto).
    //
    const openByPhaseSpan = new Map<string, RawEvent>();   // key = `${base}:${span_id}`
    const spans: TimelineSpan[] = [];
    const standaloneEvents: RawEvent[] = [];

    const startedSuffix    = /\.started$/;
    const completedSuffix  = /\.completed$/;
    const failedSuffix     = /\.failed$/;

    for (const ev of events) {
      if (startedSuffix.test(ev.phase)) {
        const base = ev.phase.replace(startedSuffix, '');
        openByPhaseSpan.set(`${base}:${ev.span_id}`, ev);
        continue;
      }

      if (completedSuffix.test(ev.phase) || failedSuffix.test(ev.phase)) {
        const base = ev.phase.replace(/\.(completed|failed)$/, '');
        const key = `${base}:${ev.span_id}`;
        const opened = openByPhaseSpan.get(key);

        if (opened) {
          openByPhaseSpan.delete(key);
          const tsStart = new Date(opened.ts).getTime();
          const tsEnd   = new Date(ev.ts).getTime();
          const durationMs = ev.duration_ms ?? (tsEnd - tsStart);
          const status = failedSuffix.test(ev.phase) ? 'failed' : 'completed';

          spans.push({
            spanId:        ev.span_id,
            parentSpanId:  ev.parent_span_id,
            phase:         base,
            level:         status === 'failed' ? 'error' : ev.level,
            tsStart:       opened.ts,
            tsEnd:         ev.ts,
            durationMs,
            offsetMs:      tsStart - executionStartTs,
            startPayload:  opened.payload || {},
            endPayload:    ev.payload || {},
            status,
            source:        ev.source,
          });
          continue;
        }
        // Close sin open previo — tratamos como punto (algo raro pero mostrable)
        standaloneEvents.push(ev);
        continue;
      }

      // Evento puntual (tier_decision, batch.*, ot_sync.row.*, legacy.summary, etc.)
      standaloneEvents.push(ev);
    }

    // Started sin close → span abierto (ejecución abortada mid-flight)
    for (const [, opened] of openByPhaseSpan) {
      const tsStart = new Date(opened.ts).getTime();
      spans.push({
        spanId:        opened.span_id,
        parentSpanId:  opened.parent_span_id,
        phase:         opened.phase.replace(startedSuffix, ''),
        level:         'warn',
        tsStart:       opened.ts,
        tsEnd:         opened.ts,
        durationMs:    0,
        offsetMs:      tsStart - executionStartTs,
        startPayload:  opened.payload || {},
        endPayload:    {},
        status:        'open',
        source:        opened.source,
      });
    }

    // Orden cronológico natural del waterfall
    spans.sort((a, b) => a.offsetMs - b.offsetMs);

    return NextResponse.json({
      execution: {
        id:                      execution.id,
        actionTypeId:            execution.action_type_id,
        traceId:                 execution.trace_id,
        rootTraceId:             execution.root_trace_id,
        startedAt:               new Date(executionStartTs).toISOString(),
        endedAt:                 new Date(executionEndTs).toISOString(),
        durationMs:              execution.duration_ms ?? (executionEndTs - executionStartTs),
        succeeded:               execution.succeeded,
        eventCount:              events.length,
        actionTypeVersionId:     execution.action_type_version_id     ?? null,
        actionTypeVersionNumber: execution.action_type_version_number ?? null,
      },
      spans,
      standaloneEvents: standaloneEvents.map(e => ({
        spanId:       e.span_id,
        parentSpanId: e.parent_span_id,
        phase:        e.phase,
        level:        e.level,
        ts:           e.ts,
        offsetMs:     new Date(e.ts).getTime() - executionStartTs,
        durationMs:   e.duration_ms,
        payload:      e.payload,
        source:       e.source,
      })),
    });
  } catch (err: any) {
    console.error('[ActionType Timeline] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
