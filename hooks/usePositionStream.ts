// ═══════════════════════════════════════════════════════════════════
// lib/hooks/usePositionStream.ts
// React hook for real-time position streaming via SSE
//
// USAGE:
//   const { livePositions, isStreaming, connectionState } = usePositionStream({
//     userId,
//     objectTypeId,
//     enabled: entities.length > 0,
//     onPosition: (frame) => { /* update map marker */ },
//   });
//
// BEHAVIOR:
//   1. Opens EventSource to /api/positions/stream
//   2. Parses position events, calls onPosition callback
//   3. Auto-reconnects on disconnect (exponential backoff, max 3 retries)
//   4. Falls back to polling /api/model/objects/positions every 3s if SSE fails
//   5. Cleans up on unmount
//
// The hook can be used ALONGSIDE the existing polling in ObjectTypeMapView.
// When SSE is active, polling becomes a fallback that fills gaps.
// ═══════════════════════════════════════════════════════════════════

import { useEffect, useRef, useCallback, useState } from 'react';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface StreamPositionFrame {
  objectId: string;
  lat: number;
  lng: number;
  altitude?: number;
  heading?: number;
  speed?: number;
  timestamp?: string;
  external_id?: string;
  source_id?: string;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error' | 'polling_fallback';

export interface UsePositionStreamOptions {
  userId: string;
  objectTypeId?: string;
  enabled?: boolean;
  /** Called for each position frame received */
  onPosition?: (frame: StreamPositionFrame) => void;
  /** Polling interval when SSE is down (ms). Default: 3000 */
  pollingFallbackMs?: number;
  /** Max SSE reconnect attempts before falling back to polling. Default: 3 */
  maxReconnectAttempts?: number;
}

export interface UsePositionStreamReturn {
  /** Current connection state */
  connectionState: ConnectionState;
  /** Whether we're receiving live data (SSE or polling) */
  isStreaming: boolean;
  /** Count of positions received in current session */
  positionCount: number;
  /** Force reconnect SSE */
  reconnect: () => void;
}

// ─────────────────────────────────────────────────────────────────
// HOOK
// ─────────────────────────────────────────────────────────────────

export function usePositionStream(opts: UsePositionStreamOptions): UsePositionStreamReturn {
  const {
    userId,
    objectTypeId,
    enabled = true,
    onPosition,
    pollingFallbackMs = 3000,
    maxReconnectAttempts = 3,
  } = opts;

  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [positionCount, setPositionCount] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectAttempts = useRef(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPositionRef = useRef(onPosition);
  const mountedRef = useRef(true);

  // Keep callback ref fresh without triggering reconnects
  useEffect(() => { onPositionRef.current = onPosition; }, [onPosition]);

  // ── Polling fallback ──
  const startPollingFallback = useCallback(() => {
    if (pollingRef.current) return; // Already polling
    setConnectionState('polling_fallback');

    const poll = async () => {
      if (!mountedRef.current) return;
      try {
        const url = objectTypeId
          ? `/api/model/objects/positions?objectTypeId=${objectTypeId}&userId=${userId}`
          : `/api/model/objects/positions?userId=${userId}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const { frames = [] } = await res.json();
        for (const f of frames) {
          const frame: StreamPositionFrame = {
            objectId: f.objectId,
            lat: f.lat,
            lng: f.lng,
            altitude: f.altitude,
            heading: f.heading,
            speed: f.speed,
            timestamp: f.timestamp,
          };
          onPositionRef.current?.(frame);
          setPositionCount(c => c + 1);
        }
      } catch {}
    };

    poll(); // Immediate first poll
    pollingRef.current = setInterval(poll, pollingFallbackMs);
  }, [userId, objectTypeId, pollingFallbackMs]);

  const stopPollingFallback = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  // ── SSE Connection ──
  const connectSSE = useCallback(() => {
    if (!mountedRef.current || !enabled) return;

    // Close existing connection
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    setConnectionState('connecting');

    const params = new URLSearchParams({ userId });
    if (objectTypeId) params.set('objectTypeId', objectTypeId);
    const url = `/api/positions/stream?${params}`;

    try {
      const es = new EventSource(url);
      esRef.current = es;

      // ── Connected ──
      es.addEventListener('connected', () => {
        if (!mountedRef.current) return;
        setConnectionState('connected');
        reconnectAttempts.current = 0;
        stopPollingFallback(); // SSE is working, stop polling
      });

      // ── Position frame ──
      es.addEventListener('position', (event) => {
        if (!mountedRef.current) return;
        try {
          const frame: StreamPositionFrame = JSON.parse(event.data);
          onPositionRef.current?.(frame);
          setPositionCount(c => c + 1);
        } catch {}
      });

      // ── Heartbeat ──
      es.addEventListener('heartbeat', () => {
        // Connection is alive — no action needed
      });

      // ── Server-requested reconnect ──
      es.addEventListener('reconnect', (event) => {
        const data = JSON.parse(event.data);
        es.close();
        esRef.current = null;
        setTimeout(() => connectSSE(), data.after_ms || 1000);
      });

      // ── Error / disconnect ──
      es.onerror = () => {
        if (!mountedRef.current) return;
        es.close();
        esRef.current = null;

        reconnectAttempts.current++;

        if (reconnectAttempts.current <= maxReconnectAttempts) {
          // Exponential backoff: 1s, 2s, 4s
          const delay = Math.min(1000 * Math.pow(2, reconnectAttempts.current - 1), 8000);
          setConnectionState('connecting');
          reconnectTimer.current = setTimeout(() => connectSSE(), delay);
        } else {
          // Give up on SSE, fall back to polling
          setConnectionState('polling_fallback');
          startPollingFallback();
        }
      };
    } catch {
      // EventSource constructor failed (e.g., SSR)
      setConnectionState('error');
      startPollingFallback();
    }
  }, [userId, objectTypeId, enabled, maxReconnectAttempts, startPollingFallback, stopPollingFallback]);

  // ── Lifecycle ──
  useEffect(() => {
    mountedRef.current = true;

    if (!enabled || !userId) {
      setConnectionState('disconnected');
      return;
    }

    connectSSE();

    return () => {
      mountedRef.current = false;
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      stopPollingFallback();
      setConnectionState('disconnected');
    };
  }, [userId, objectTypeId, enabled, connectSSE, stopPollingFallback]);

  // ── Manual reconnect ──
  const reconnect = useCallback(() => {
    reconnectAttempts.current = 0;
    stopPollingFallback();
    connectSSE();
  }, [connectSSE, stopPollingFallback]);

  return {
    connectionState,
    isStreaming: connectionState === 'connected' || connectionState === 'polling_fallback',
    positionCount,
    reconnect,
  };
}