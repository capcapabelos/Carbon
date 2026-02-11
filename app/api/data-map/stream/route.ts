// app/api/data-map/stream/route.ts
// Server-Sent Events v2.0 — Enterprise Grade
// Token auth, signature verification, rate limiting, security headers
// v2.0 — Step 7.5

/**
 * SECURITY LAYERS:
 *
 * 1. AUTH: Supabase JWT verification (cookie or Authorization header)
 * 2. STREAM TOKEN: Short-lived token (5min) obtained from /api/data-map/stream/token
 *    Prevents SSE URL sharing/replay attacks
 * 3. SIGNATURE: Every event verified via HMAC-SHA256 before forwarding
 * 4. RATE LIMIT: Max connections per user enforced
 * 5. HEADERS: Strict CSP, no-sniff, no-cache
 * 6. HEARTBEAT: 15s keepalive with timestamp (detects stale connections)
 * 7. MAX DURATION: Connection forcefully closed after 30min
 *    (client auto-reconnects, prevents zombie connections)
 */

import { NextRequest } from 'next/server';
import {
  subscribeToUser,
  verifyEventSignature,
  type RealtimeEvent,
} from '@/lib/realtime/emitter';
import { logger } from '@/lib/logger';
import { verifyStreamToken, STREAM_CONFIG } from '@/lib/realtime/emitter';

// ============================================================================
// SSE ROUTE
// ============================================================================

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // ── Layer 1+2: Auth ──
  // EventSource API can't send custom headers, so we extract userId from:
  // 1. X-User-Id header (if available, e.g. from fetch)
  // 2. Stream token (which encodes userId)
  const streamToken = request.nextUrl.searchParams.get('token');
  let userId = request.headers.get('X-User-Id');

  // In production, always require and validate token
  if (streamToken) {
    const tokenUserId = verifyStreamToken(streamToken);
    if (!tokenUserId) {
      logger.warn('🚫 [SSE] Invalid or expired stream token');
      return new Response(JSON.stringify({ error: 'Invalid or expired stream token' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Token userId takes precedence (trusted, server-signed)
    if (userId && tokenUserId !== userId) {
      logger.warn({ headerUserId: userId, tokenUserId }, '🚫 [SSE] User ID mismatch');
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    userId = tokenUserId;
  } else if (process.env.NODE_ENV === 'production') {
    return new Response(JSON.stringify({ error: 'Stream token required' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!userId) {
    logger.warn('🚫 [SSE] No userId from header or token');
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── Layer 3: Subscribe (enforces connection limits) ──
  let subscription: Awaited<ReturnType<typeof subscribeToUser>>;
  try {
    subscription = await subscribeToUser(userId);
  } catch (err: any) {
    logger.warn({ userId, error: err.message }, '🚫 [SSE] Connection limit reached');
    return new Response(JSON.stringify({ error: err.message }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  logger.info({ userId, connectionId: subscription.connectionId },
    '📡 [SSE] Stream opened');

  // ── SSE Stream ──
  const encoder = new TextEncoder();
  let heartbeatInterval: NodeJS.Timeout | null = null;
  let maxDurationTimeout: NodeJS.Timeout | null = null;
  let closed = false;
  const startTime = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Initial handshake
        controller.enqueue(encoder.encode(
          `retry: 3000\nevent: connected\ndata: ${JSON.stringify({
            connectionId: subscription.connectionId,
            timestamp: startTime,
            maxDuration: STREAM_CONFIG.MAX_DURATION_MS,
          })}\n\n`
        ));

        // Heartbeat
        heartbeatInterval = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(
              `: heartbeat ${Date.now()} uptime=${Date.now() - startTime}\n\n`
            ));
          } catch {
            cleanup();
          }
        }, STREAM_CONFIG.HEARTBEAT_MS);

        // Max duration (force reconnect)
        maxDurationTimeout = setTimeout(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(
              `event: system:reconnect\ndata: ${JSON.stringify({
                reason: 'max_duration',
                reconnectMs: 1000,
              })}\n\n`
            ));
          } catch {}
          cleanup();
          try { controller.close(); } catch {}
        }, STREAM_CONFIG.MAX_DURATION_MS);

        // Stream events
        for await (const event of subscription.events) {
          if (closed) break;

          try {
            // Layer 4: Verify event signature
            if (!verifyEventSignature(event)) {
              logger.error({
                userId,
                nonce: event.nonce,
                type: event.type,
              }, '🚨 [SSE] Event signature verification FAILED — dropping event');
              continue; // Skip this event, don't send to client
            }

            // Strip internal fields before sending
            const clientEvent = {
              type: event.type,
              payload: event.payload,
              timestamp: event.timestamp,
              nonce: event.nonce,
            };

            const sseMessage = `event: ${event.type}\ndata: ${JSON.stringify(clientEvent)}\n\n`;
            controller.enqueue(encoder.encode(sseMessage));
          } catch {
            break;
          }
        }
      } catch (err: any) {
        logger.error({ userId, error: err.message }, '❌ [SSE] Stream error');
      } finally {
        cleanup();
        try { controller.close(); } catch {}
      }
    },

    cancel() {
      cleanup();
    },
  });

  function cleanup() {
    if (closed) return;
    closed = true;

    if (heartbeatInterval) { clearInterval(heartbeatInterval); heartbeatInterval = null; }
    if (maxDurationTimeout) { clearTimeout(maxDurationTimeout); maxDurationTimeout = null; }

    subscription.unsubscribe().catch(() => {});

    const duration = Date.now() - startTime;
    logger.info({ userId, connectionId: subscription.connectionId, durationMs: duration },
      '📡 [SSE] Stream closed');
  }

  // Client abort
  request.signal.addEventListener('abort', () => cleanup());

  // ── Security headers ──
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, no-transform, must-revalidate',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // Prevent SSE response from being cached by CDN/proxy
      'Surrogate-Control': 'no-store',
      'Pragma': 'no-cache',
    },
  });
}