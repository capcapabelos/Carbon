// hooks/useRealtimeStream.ts
// React hook for SSE real-time stream v2.0
// Token-based auth, signature-verified events, auto-reconnect
// v2.0 — Step 7.5

'use client';

import { useEffect, useRef, useCallback, useState } from 'react';

// ============================================================================
// TYPES
// ============================================================================

export type RealtimeEventType =
  | 'entity:created' | 'entity:updated' | 'entity:deleted'
  | 'link:created' | 'link:updated' | 'link:deleted'
  | 'pattern:detected' | 'pattern:resolved'
  | 'action:proposed' | 'action:executed'
  | 'ontology:proposal' | 'ontology:evolved'
  | 'health:update'
  | 'sync:started' | 'sync:completed' | 'sync:error'
  | 'position:update' | 'metric:update' | 'signal:processed'
  | 'system:backpressure' | 'system:reconnect';

export interface StreamEvent {
  type: RealtimeEventType;
  payload: Record<string, any>;
  timestamp: number;
  nonce?: string;
}

export type ConnectionStatus = 'idle' | 'fetching_token' | 'connecting' | 'connected' | 'disconnected' | 'error';

export interface RealtimeStreamOptions {
  /** Enable/disable the stream */
  enabled?: boolean;
  /** User ID for auth (sent as X-User-Id header) */
  userId?: string;
  /** Callback for each event */
  onEvent?: (event: StreamEvent) => void;
  /** Type-specific callbacks */
  onEntityCreated?: (payload: any) => void;
  onEntityUpdated?: (payload: any) => void;
  onEntityDeleted?: (payload: any) => void;
  onLinkCreated?: (payload: any) => void;
  onPatternDetected?: (payload: any) => void;
  onHealthUpdate?: (payload: any) => void;
  onPositionUpdate?: (payload: any) => void;
  onSyncStatus?: (payload: any) => void;
  onOntologyEvolved?: (payload: any) => void;
  /** Connection events */
  onStatusChange?: (status: ConnectionStatus) => void;
  onBackpressure?: () => void;
}

export interface RealtimeStreamReturn {
  status: ConnectionStatus;
  eventCount: number;
  lastEvent: StreamEvent | null;
  connectionId: string | null;
  reconnect: () => void;
  disconnect: () => void;
}

// ============================================================================
// HOOK
// ============================================================================

export function useRealtimeStream(options: RealtimeStreamOptions = {}): RealtimeStreamReturn {
  const {
    enabled = true,
    userId,
    onEvent,
    onEntityCreated, onEntityUpdated, onEntityDeleted,
    onLinkCreated, onPatternDetected, onHealthUpdate,
    onPositionUpdate, onSyncStatus, onOntologyEvolved,
    onStatusChange, onBackpressure,
  } = options;

  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [eventCount, setEventCount] = useState(0);
  const [lastEvent, setLastEvent] = useState<StreamEvent | null>(null);
  const [connectionId, setConnectionId] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const tokenRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const mountedRef = useRef(true);
  const reconnectAttemptsRef = useRef(0);

  const callbacksRef = useRef({
    onEvent, onEntityCreated, onEntityUpdated, onEntityDeleted,
    onLinkCreated, onPatternDetected, onHealthUpdate,
    onPositionUpdate, onSyncStatus, onOntologyEvolved,
    onStatusChange, onBackpressure,
  });
  callbacksRef.current = {
    onEvent, onEntityCreated, onEntityUpdated, onEntityDeleted,
    onLinkCreated, onPatternDetected, onHealthUpdate,
    onPositionUpdate, onSyncStatus, onOntologyEvolved,
    onStatusChange, onBackpressure,
  };

  const updateStatus = useCallback((s: ConnectionStatus) => {
    if (!mountedRef.current) return;
    setStatus(s);
    callbacksRef.current.onStatusChange?.(s);
  }, []);

  const handleEvent = useCallback((event: StreamEvent) => {
    if (!mountedRef.current) return;

    setEventCount(c => c + 1);
    setLastEvent(event);
    callbacksRef.current.onEvent?.(event);

    const cb = callbacksRef.current;
    switch (event.type) {
      case 'entity:created': cb.onEntityCreated?.(event.payload); break;
      case 'entity:updated': cb.onEntityUpdated?.(event.payload); break;
      case 'entity:deleted': cb.onEntityDeleted?.(event.payload); break;
      case 'link:created': cb.onLinkCreated?.(event.payload); break;
      case 'pattern:detected': cb.onPatternDetected?.(event.payload); break;
      case 'health:update': cb.onHealthUpdate?.(event.payload); break;
      case 'position:update': cb.onPositionUpdate?.(event.payload); break;
      case 'ontology:evolved': cb.onOntologyEvolved?.(event.payload); break;
      case 'sync:started':
      case 'sync:completed':
      case 'sync:error':
        cb.onSyncStatus?.(event.payload); break;
      case 'system:backpressure':
        cb.onBackpressure?.(); break;
      case 'system:reconnect':
        // Server requested reconnect — do it after short delay
        setTimeout(() => connect(), event.payload?.reconnectMs || 1000);
        break;
    }
  }, []);

  // ── Fetch stream token ──
  const fetchToken = useCallback(async (): Promise<string | null> => {
    // Check cached token
    if (tokenRef.current && tokenRef.current.expiresAt > Date.now() + 30_000) {
      return tokenRef.current.token;
    }

    try {
      updateStatus('fetching_token');
      const res = await fetch('/api/data-map/stream/token', {
        method: 'POST',
        credentials: 'include',
        headers: userId ? { 'X-User-Id': userId } : undefined,
      });

      if (!res.ok) {
        throw new Error(`Token fetch failed: ${res.status}`);
      }

      const data = await res.json();
      tokenRef.current = { token: data.token, expiresAt: data.expiresAt };
      return data.token;
    } catch (err: any) {
      updateStatus('error');
      return null;
    }
  }, [updateStatus]);

  // ── Connect ──
  const connect = useCallback(async () => {
    if (!mountedRef.current || !enabled) return;

    // Cleanup existing
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    // Get token
    const token = await fetchToken();
    if (!token) {
      // Retry with backoff
      const delay = Math.min(30_000, 1_000 * Math.pow(2, reconnectAttemptsRef.current));
      reconnectAttemptsRef.current++;
      reconnectTimeoutRef.current = setTimeout(() => connect(), delay);
      return;
    }

    updateStatus('connecting');

    const streamUrl = `/api/data-map/stream?token=${encodeURIComponent(token)}`;
    const es = new EventSource(streamUrl);
    eventSourceRef.current = es;

    // Connected
    es.addEventListener('connected', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (data.connectionId) setConnectionId(data.connectionId);
      } catch {}
      updateStatus('connected');
      reconnectAttemptsRef.current = 0; // Reset backoff on success
    });

    // All event types
    const eventTypes: RealtimeEventType[] = [
      'entity:created', 'entity:updated', 'entity:deleted',
      'link:created', 'link:updated', 'link:deleted',
      'pattern:detected', 'pattern:resolved',
      'action:proposed', 'action:executed',
      'ontology:proposal', 'ontology:evolved',
      'health:update',
      'sync:started', 'sync:completed', 'sync:error',
      'position:update', 'metric:update', 'signal:processed',
      'system:backpressure', 'system:reconnect',
    ];

    for (const type of eventTypes) {
      es.addEventListener(type, (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data);
          handleEvent({
            type: data.type || type,
            payload: data.payload || data,
            timestamp: data.timestamp || Date.now(),
            nonce: data.nonce,
          });
        } catch {}
      });
    }

    es.onerror = () => {
      if (!mountedRef.current) return;

      if (es.readyState === EventSource.CLOSED) {
        updateStatus('disconnected');
        // Token might be expired — clear it to force refetch
        tokenRef.current = null;
      } else {
        updateStatus('error');
      }
    };
  }, [enabled, fetchToken, updateStatus, handleEvent]);

  const disconnect = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setConnectionId(null);
    updateStatus('disconnected');
  }, [updateStatus]);

  const reconnect = useCallback(() => {
    disconnect();
    reconnectAttemptsRef.current = 0;
    setTimeout(() => connect(), 300);
  }, [disconnect, connect]);

  useEffect(() => {
    mountedRef.current = true;
    if (enabled) connect();
    else disconnect();

    return () => {
      mountedRef.current = false;
      disconnect();
    };
  }, [enabled, connect, disconnect]);

  return { status, eventCount, lastEvent, connectionId, reconnect, disconnect };
}

export default useRealtimeStream;