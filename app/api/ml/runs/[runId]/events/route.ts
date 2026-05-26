// app/api/ml/runs/:runId/events/route.ts
//
// SSE tail-and-follow of `ml_run_events` for a single run.
//
// GET /api/ml/runs/:runId/events
//   Query:
//     since=<event_id>   Optional. Replay events with id > since on
//                        connection open. Defaults to 0 (replay all).
//   Stream:
//     event: event
//     data:  { id, phase, ts, payload }
//     event: terminal
//     data:  { status: 'succeeded' | 'failed' | 'cancelled', run }
//     event: error
//     data:  { code, message }
//
// Polling strategy: Phase 3 ships a simple "poll every 500 ms until
// the run row is in a terminal state, then close". Phase 7 will
// upgrade this to LISTEN/NOTIFY when we have ml_run_events_notify
// triggers wired.
//
// RLS: every read goes through supabaseRLS, so a workspace that
// doesn't own the run can't read its events (404).

import { NextRequest } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const POLL_INTERVAL_MS = 500;
const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

// Cap a single SSE connection at 30 min so a frozen frontend can't pin
// a server slot forever. The frontend reconnects with the latest id
// in `since` if it wants to keep tailing.
const MAX_STREAM_DURATION_MS = 30 * 60 * 1000;

interface EventRow {
  id: number;
  phase: string;
  ts: string;
  payload: Record<string, unknown>;
}

interface RunStatusRow {
  status: string;
  error: string | null;
  error_code: string | null;
  finished_at: string | null;
  duration_ms: number | null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) {
      return new Response(JSON.stringify({ error: 'runId_required' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Pre-flight existence check (RLS-scoped). 404 if the workspace
    // doesn't own the run — same semantics as the run detail endpoint.
    const { data: existing } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, status')
      .eq('id', runId)
      .maybeSingle<{ id: string; status: string }>();
    if (!existing) {
      return new Response(JSON.stringify({ error: 'run_not_found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const since = Math.max(0, Number(request.nextUrl.searchParams.get('since') ?? 0));

    const encoder = new TextEncoder();
    const startedAt = Date.now();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const write = (event: string, data: unknown) => {
          const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        };

        let lastId = since;
        let aborted = false;
        request.signal.addEventListener('abort', () => {
          aborted = true;
        }, { once: true });

        try {
          // Tail loop. Stops on terminal status, client disconnect, or
          // the hard duration cap.
          while (!aborted) {
            if (Date.now() - startedAt >= MAX_STREAM_DURATION_MS) {
              write('error', { code: 'STREAM_TIMEOUT', message: 'connection cap reached; reconnect with ?since=<lastId>' });
              break;
            }

            const { data: events, error: eventsErr } = await supabaseRLS
              .from('ml_run_events')
              .select('id, phase, ts, payload')
              .eq('run_id', runId)
              .gt('id', lastId)
              .order('id', { ascending: true })
              .limit(500)
              .returns<EventRow[]>();

            if (eventsErr) {
              write('error', { code: 'EVENT_LOOKUP_FAILED', message: eventsErr.message });
              break;
            }

            if (events && events.length > 0) {
              for (const evt of events) {
                write('event', evt);
                lastId = evt.id;
              }
            }

            // Check the run status. If terminal, emit one last event
            // then close. We re-check after streaming events so the
            // 'terminal' event always lands AFTER the trailing events.
            const { data: runStatus } = await supabaseRLS
              .from('ml_training_runs')
              .select('status, error, error_code, finished_at, duration_ms')
              .eq('id', runId)
              .maybeSingle<RunStatusRow>();

            if (runStatus && TERMINAL_STATUSES.has(runStatus.status)) {
              write('terminal', { run: runStatus });
              break;
            }

            // Sleep before the next poll. We use a manual timeout so an
            // abort signal interrupts the wait — no orphan promises.
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, POLL_INTERVAL_MS);
              request.signal.addEventListener('abort', () => {
                clearTimeout(t);
                resolve();
              }, { once: true });
            });
          }
        } catch (err: any) {
          write('error', { code: 'STREAM_FAILURE', message: err?.message ?? 'unknown' });
        } finally {
          try { controller.close(); } catch { /* already closed */ }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Disable proxy buffering so events stream as they're produced.
        'x-accel-buffering': 'no',
      },
    });
  });
}
