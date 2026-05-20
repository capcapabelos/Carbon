// app/api/pipelines/[id]/deployments/[deploymentId]/stream/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET /api/pipelines/<id>/deployments/<deploymentId>/stream  (SSE)
//
// Server-Sent Events feed of a single deployment's progress.
// Subscribes to Redis channel `deploy:<deploymentId>` — the worker
// publishes a full snapshot of the row's status + tasks every time
// it transitions a task, and this endpoint forwards it to the
// frontend's DeployingView.
//
// Connection lifecycle:
//   1. Auth + workspace check.
//   2. Read the row's current state and push it as the FIRST event
//      so a late-subscribing client (e.g. user refreshed the page
//      after deploy started) sees the latest snapshot immediately
//      — no flash of empty state while waiting for the worker's
//      next publish.
//   3. Subscribe to `deploy:<deploymentId>` and forward each
//      message as an SSE `progress` event.
//   4. Heartbeat every 15s; max duration 30 minutes; cleanup on
//      client abort.
//
// Events emitted to the client:
//   event: progress
//   data: { status, tasks, startedAt, finishedAt, errorMessage }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest } from 'next/server';
import Redis from 'ioredis';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const HEARTBEAT_INTERVAL = 15_000;
const MAX_DURATION = 30 * 60_000;

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface DeployedRow {
  id: string;
  workspace_id: string;
  status: string;
  tasks: unknown;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
}

function snapshotFromRow(row: DeployedRow) {
  return {
    status: row.status,
    tasks: row.tasks,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    errorMessage: row.error_message,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; deploymentId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId, deploymentId } = await params;
    if (!pipelineId || !deploymentId) {
      return new Response('Missing ids', { status: 400 });
    }

    // Auth + initial snapshot in one round-trip. RLS prunes the
    // row if the caller doesn't own this workspace.
    const { data: row, error } = await supabaseRLS
      .from('deployed_pipelines')
      .select('id, workspace_id, status, tasks, started_at, finished_at, error_message')
      .eq('id', deploymentId)
      .eq('pipeline_id', pipelineId)
      .maybeSingle<DeployedRow>();

    if (error) {
      return new Response(`Fetch failed: ${error.message}`, { status: 500 });
    }
    if (!row) {
      return new Response('Deployment not found', { status: 404 });
    }
    if (row.workspace_id !== ctx.workspaceId) {
      return new Response('Not in workspace', { status: 403 });
    }

    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      return new Response('Redis not configured', { status: 500 });
    }

    const encoder = new TextEncoder();
    let subscriber: Redis | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const pushEvent = (name: string, payload: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`),
            );
          } catch { /* controller closed — cleanup will handle */ }
        };

        // 1. Initial snapshot from DB so the UI never sits empty.
        pushEvent('progress', snapshotFromRow(row));

        // If the deployment is already in a terminal state when the
        // client connects, there's nothing more the worker will say
        // — close cleanly after the snapshot.
        if (row.status === 'success' || row.status === 'failed' || row.status === 'cancelled') {
          try { controller.close(); } catch { /* ignore */ }
          return;
        }

        // 2. Subscribe for live updates.
        subscriber = new Redis(redisUrl, {
          maxRetriesPerRequest: null,
          enableReadyCheck: false,
          lazyConnect: true,
          tls: redisUrl.includes('upstash.io') ? {} : undefined,
        });

        const channel = `deploy:${deploymentId}`;
        subscriber.connect().then(() => {
          subscriber!.subscribe(channel, (err) => {
            if (err) {
              console.error('[deploy-stream] Subscribe error:', err);
              cleanup();
              try { controller.close(); } catch { /* ignore */ }
            }
          });
        }).catch((err) => {
          console.error('[deploy-stream] Redis connect error:', err);
          cleanup();
          try { controller.close(); } catch { /* ignore */ }
        });

        subscriber.on('message', (_channel: string, message: string) => {
          try {
            const payload = JSON.parse(message);
            pushEvent('progress', payload);
            // Close on terminal status so the EventSource on the
            // client doesn't keep idle-reconnecting forever.
            if (payload.status === 'success' || payload.status === 'failed' || payload.status === 'cancelled') {
              setTimeout(() => {
                cleanup();
                try { controller.close(); } catch { /* ignore */ }
              }, 50);
            }
          } catch {
            // Drop non-JSON / malformed messages silently.
          }
        });

        // Heartbeat — keeps intermediaries (proxies, load balancers)
        // from closing the idle connection.
        heartbeatTimer = setInterval(() => {
          try { controller.enqueue(encoder.encode(': heartbeat\n\n')); }
          catch { cleanup(); }
        }, HEARTBEAT_INTERVAL);

        // Hard upper bound. Long deploys should reconnect.
        maxDurationTimer = setTimeout(() => {
          pushEvent('timeout', { reason: 'max_duration' });
          cleanup();
          try { controller.close(); } catch { /* ignore */ }
        }, MAX_DURATION);

        function cleanup() {
          if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
          if (maxDurationTimer) { clearTimeout(maxDurationTimer); maxDurationTimer = null; }
          if (subscriber) {
            subscriber.unsubscribe().catch(() => {});
            subscriber.disconnect();
            subscriber = null;
          }
        }

        request.signal.addEventListener('abort', () => {
          cleanup();
          try { controller.close(); } catch { /* already closed */ }
        });
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });
}
