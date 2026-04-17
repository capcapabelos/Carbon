// ═══════════════════════════════════════════════════════════════════
// app/api/positions/stream/route.ts
// Server-Sent Events — Real-time Position Streaming
//
// FLOW:
//   Frontend opens EventSource → SSE connection held open →
//   Redis SUBSCRIBE `positions:{userId}` → filter by objectTypeId →
//   emit `data: {...}` → frontend updates live positions instantly
//
// QUERY PARAMS:
//   userId       — required
//   objectTypeId — optional (filter to specific type)
//
// EVENTS EMITTED:
//   event: position   — { objectId, lat, lng, heading, speed, ... }
//   event: heartbeat  — { ts } every 15s to keep connection alive
//   event: error      — { message } on Redis/system errors
//
// USAGE:
//   const es = new EventSource('/api/positions/stream?userId=X&objectTypeId=Y');
//   es.addEventListener('position', (e) => {
//     const frame = JSON.parse(e.data);
//     updateMarker(frame.objectId, frame.latitude, frame.longitude);
//   });
// ═══════════════════════════════════════════════════════════════════

import { NextRequest } from 'next/server';
import Redis from 'ioredis';

// ─────────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────────

const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_CONNECTION_DURATION_MS = 5 * 60 * 1000; // 5 min max, then client reconnects

// ─────────────────────────────────────────────────────────────────
// SSE HANDLER
// ─────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const objectTypeId = searchParams.get('objectTypeId');

  if (!userId) {
    return new Response(JSON.stringify({ error: 'userId required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Create a readable stream for SSE ──
  const encoder = new TextEncoder();
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  let subscriber: Redis | null = null;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: any) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Controller closed
          cleanup();
        }
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (maxDurationTimer) clearTimeout(maxDurationTimer);
        if (subscriber) {
          subscriber.unsubscribe().catch(() => {});
          subscriber.disconnect();
          subscriber = null;
        }
        try { controller.close(); } catch {}
      };

      // ── Connect to Redis pub/sub ──
      try {
        subscriber = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
          maxRetriesPerRequest: null,
          lazyConnect: false,
          retryStrategy: (times) => {
            if (times > 3) return null; // Give up after 3 retries
            return Math.min(times * 200, 1000);
          },
        });

        const channel = `positions:${userId}`;

        subscriber.on('message', (_ch: string, message: string) => {
          if (closed) return;
          try {
            const pos = JSON.parse(message);

            // Filter by objectTypeId if specified
            // The ingest route publishes raw position data with source_id
            // We need to match resolved positions that have been linked to objects
            // For now, emit all positions — the frontend filters by its entity list
            if (objectTypeId && pos.object_type_id && pos.object_type_id !== objectTypeId) {
              return;
            }

            // Normalize to frontend PositionFrame format
            const frame = {
              objectId: pos.object_id || pos.external_id,
              lat: pos.latitude,
              lng: pos.longitude,
              altitude: pos.altitude,
              heading: pos.heading,
              speed: pos.speed,
              timestamp: pos.timestamp || pos.ingested_at,
              external_id: pos.external_id,
              source_id: pos.source_id,
            };

            send('position', frame);
          } catch {
            // Malformed message, skip
          }
        });

        subscriber.on('error', (err) => {
          console.error('[SSE] Redis subscriber error:', err.message);
          send('error', { message: 'Redis connection error' });
        });

        await subscriber.subscribe(channel);

        // Send initial connected event
        send('connected', {
          channel,
          objectTypeId: objectTypeId || 'all',
          ts: Date.now(),
        });

      } catch (err: any) {
        console.error('[SSE] Failed to connect to Redis:', err.message);
        send('error', { message: 'Failed to connect to position stream' });
        // Fall through — heartbeats will still work, positions won't stream
      }

      // ── Heartbeat to keep connection alive ──
      heartbeatTimer = setInterval(() => {
        send('heartbeat', { ts: Date.now() });
      }, HEARTBEAT_INTERVAL_MS);

      // ── Max connection duration ──
      maxDurationTimer = setTimeout(() => {
        send('reconnect', { reason: 'max_duration', after_ms: 1000 });
        cleanup();
      }, MAX_CONNECTION_DURATION_MS);

      // ── Handle client disconnect ──
      request.signal.addEventListener('abort', () => {
        cleanup();
      });
    },

    cancel() {
      closed = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (maxDurationTimer) clearTimeout(maxDurationTimer);
      if (subscriber) {
        subscriber.unsubscribe().catch(() => {});
        subscriber.disconnect();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // Nginx: disable buffering
    },
  });
}
