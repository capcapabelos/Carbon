/**
 * GET /api/canvas-workflows/execution-stream?workflowId=Y
 *
 * Server-Sent Events stream for workflow execution updates.
 * Subscribes to the current user's Redis realtime channel and forwards
 * workflow:* events matching the given workflowId.
 *
 * v2.0 — workspace paradigm: userId is derived from the Clerk session
 * via requirePermission('view'). The old `?userId=` query param is gone.
 */

import { NextRequest } from 'next/server';
import Redis from 'ioredis';
import { requirePermission } from '@/lib/graphs/auth';

const HEARTBEAT_INTERVAL = 15_000;
const MAX_DURATION = 30 * 60_000; // 30 minutes

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // Gate the SSE connection with workspace auth (view-level).
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(request.url);
  const workflowId = searchParams.get('workflowId');

  if (!workflowId) {
    return new Response('Missing workflowId', { status: 400 });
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
      // Create a dedicated Redis subscriber for this SSE connection
      subscriber = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        lazyConnect: true,
        tls: redisUrl.includes('upstash.io') ? {} : undefined,
      });

      const channel = `rt:${userId}`;
      console.log(`[execution-stream] SSE connection opened for user=${userId} workflow=${workflowId} channel=${channel}`);

      subscriber.connect().then(() => {
        subscriber!.subscribe(channel, (err) => {
          if (err) {
            console.error('[execution-stream] Subscribe error:', err);
            controller.close();
          } else {
            console.log(`[execution-stream] Subscribed to ${channel}`);
            // Send initial connected event
            controller.enqueue(encoder.encode('event: connected\ndata: {"status":"ok"}\n\n'));
          }
        });
      }).catch((err) => {
        console.error('[execution-stream] Redis connect error:', err);
        controller.close();
      });

      subscriber.on('message', (_channel: string, message: string) => {
        try {
          const event = JSON.parse(message);
          const eventType: string = event.type || '';

          // Only forward workflow:* events for this specific workflow
          if (!eventType.startsWith('workflow:')) return;
          if (event.payload?.workflowId !== workflowId) return;

          // Map event type to SSE event name (strip 'workflow:' prefix)
          const sseEventName = eventType.replace('workflow:', '');
          console.log(`[execution-stream] Forwarding ${sseEventName} for workflow=${workflowId}`);

          const sseData = `event: ${sseEventName}\ndata: ${JSON.stringify(event.payload)}\n\n`;
          controller.enqueue(encoder.encode(sseData));
        } catch {
          // Ignore non-JSON messages
        }
      });

      // Heartbeat
      heartbeatTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          cleanup();
        }
      }, HEARTBEAT_INTERVAL);

      // Max duration
      maxDurationTimer = setTimeout(() => {
        try {
          controller.enqueue(encoder.encode('event: timeout\ndata: {"reason":"max_duration"}\n\n'));
        } catch {
          // ignore
        }
        cleanup();
        controller.close();
      }, MAX_DURATION);

      function cleanup() {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (maxDurationTimer) clearTimeout(maxDurationTimer);
        if (subscriber) {
          subscriber.unsubscribe().catch(() => {});
          subscriber.disconnect();
          subscriber = null;
        }
      }

      // Handle client disconnect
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
}
