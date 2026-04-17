// hooks/useRealtimeIntegration.ts
/**
 * Step 8 — Real-time Integration Bridge
 *
 * Connects useRealtimeStream (SSE) to the Nerve Center state.
 * - Incremental graph state updates (avoid full refetch on every event)
 * - Toast notification queue for critical patterns/actions
 * - Health pulse tracking (live graph metrics)
 * - Position interpolation buffer for smooth 3D globe movement
 * - Smart refetch scheduling (debounced, not per-event)
 *
 * @module hooks/useRealtimeIntegration
 */

'use client';

import { useCallback, useRef, useState, useEffect } from 'react';
import {
  useRealtimeStream,
  type StreamEvent,
  type ConnectionStatus,
} from './useRealtimeStream';

// ============================================================================
// TYPES
// ============================================================================

export interface ToastItem {
  id: string;
  type: 'pattern' | 'action' | 'ontology' | 'error' | 'sync';
  title: string;
  description?: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  timestamp: number;
  /** Auto-dismiss delay in ms (0 = sticky) */
  ttl: number;
}

export interface PositionFrame {
  entity_id: string;
  lat: number;
  lng: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  timestamp: number;
}

export interface HealthPulse {
  inferences: number;
  propositions: number;
  graph_writes: {
    properties_written: number;
    tags_written: number;
    links_created: number;
    patterns_created: number;
    actions_proposed: number;
  };
  duration_ms: number;
  timestamp: number;
}

export interface SyncStatus {
  state: 'idle' | 'processing' | 'completed' | 'error';
  signal_count?: number;
  success?: number;
  failed?: number;
  error_message?: string;
  last_activity: number;
}

export interface RealtimeIntegrationOptions {
  /** Enable the stream */
  enabled?: boolean;
  /** User ID for auth */
  userId?: string;
  /** Callback to trigger a full data refetch (debounced) */
  onRequestRefetch: () => void;
  /** Debounce delay for refetch (ms). Default: 3000 */
  refetchDebounceMs?: number;
  /** Max toasts visible at once. Default: 5 */
  maxToasts?: number;
  /** Toast auto-dismiss for non-critical (ms). Default: 6000 */
  toastTtlMs?: number;
}

export interface RealtimeIntegrationReturn {
  /** SSE connection status */
  connectionStatus: ConnectionStatus;
  /** Total events received this session */
  eventCount: number;
  /** Active toast notifications */
  toasts: ToastItem[];
  /** Dismiss a toast */
  dismissToast: (id: string) => void;
  /** Latest health pulse from deep reasoning */
  healthPulse: HealthPulse | null;
  /** Current sync status */
  syncStatus: SyncStatus;
  /** Position updates buffer (consumed by 3D globe) */
  positionFrames: PositionFrame[];
  /** Consume position frames (marks them read) */
  consumePositionFrames: () => PositionFrame[];
  /** Signal count processed this session */
  signalsProcessed: number;
  /** Manual reconnect */
  reconnect: () => void;
  /** Disconnect */
  disconnect: () => void;
}

// ============================================================================
// HOOK
// ============================================================================

export function useRealtimeIntegration(
  options: RealtimeIntegrationOptions,
): RealtimeIntegrationReturn {
  const {
    enabled = true,
    userId,
    onRequestRefetch,
    refetchDebounceMs = 3_000,
    maxToasts = 5,
    toastTtlMs = 6_000,
  } = options;

  // ── State ──
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [healthPulse, setHealthPulse] = useState<HealthPulse | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    state: 'idle',
    last_activity: Date.now(),
  });
  const [signalsProcessed, setSignalsProcessed] = useState(0);

  // ── Refs (avoid stale closures) ──
  const positionBuffer = useRef<PositionFrame[]>([]);
  const refetchTimer = useRef<NodeJS.Timeout | null>(null);
  const refetchFnRef = useRef(onRequestRefetch);
  refetchFnRef.current = onRequestRefetch;

  // ── Toast helpers ──
  const addToast = useCallback((toast: Omit<ToastItem, 'id' | 'timestamp'>) => {
    const item: ToastItem = {
      ...toast,
      id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
    };

    setToasts(prev => {
      const next = [item, ...prev];
      // Trim to max, keeping critical ones
      if (next.length > maxToasts) {
        const criticals = next.filter(t => t.priority === 'critical');
        const others = next.filter(t => t.priority !== 'critical');
        return [...criticals, ...others].slice(0, maxToasts);
      }
      return next;
    });

    // Auto-dismiss
    if (toast.ttl > 0) {
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== item.id));
      }, toast.ttl);
    }
  }, [maxToasts]);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  // ── Debounced refetch ──
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => {
      refetchFnRef.current();
      refetchTimer.current = null;
    }, refetchDebounceMs);
  }, [refetchDebounceMs]);

  // ── Position frame consumer ──
  const consumePositionFrames = useCallback((): PositionFrame[] => {
    const frames = [...positionBuffer.current];
    positionBuffer.current = [];
    return frames;
  }, []);

  // ── Event handlers ──
  const handlePatternDetected = useCallback((payload: any) => {
    const priority = payload.priority || 'low';

    // Toast for high/critical patterns
    if (priority === 'critical' || priority === 'high') {
      addToast({
        type: payload.pattern_type?.startsWith('action:') ? 'action' : 'pattern',
        title: payload.title || 'New insight detected',
        description: payload.description?.substring(0, 120),
        priority,
        ttl: priority === 'critical' ? 0 : toastTtlMs,
      });
    }

    // Schedule refetch so graph data refreshes
    scheduleRefetch();
  }, [addToast, toastTtlMs, scheduleRefetch]);

  const handlePositionUpdate = useCallback((payload: any) => {
    if (payload.entity_id && payload.lat != null && payload.lng != null) {
      positionBuffer.current.push({
        entity_id: payload.entity_id,
        lat: payload.lat,
        lng: payload.lng,
        altitude: payload.altitude,
        speed: payload.speed,
        heading: payload.heading,
        timestamp: payload.timestamp || Date.now(),
      });

      // Cap buffer to prevent memory leak
      if (positionBuffer.current.length > 500) {
        positionBuffer.current = positionBuffer.current.slice(-200);
      }
    }
  }, []);

  const handleHealthUpdate = useCallback((payload: any) => {
    setHealthPulse({
      inferences: payload.inferences || 0,
      propositions: payload.propositions || 0,
      graph_writes: payload.graph_writes || {
        properties_written: 0, tags_written: 0,
        links_created: 0, patterns_created: 0, actions_proposed: 0,
      },
      duration_ms: payload.duration_ms || 0,
      timestamp: payload.timestamp || Date.now(),
    });

    // Refetch after deep reasoning to show new data
    scheduleRefetch();
  }, [scheduleRefetch]);

  const handleSyncStatus = useCallback((payload: any) => {
    // Determine state from the event structure
    if (payload.started_at || payload.signal_count != null) {
      setSyncStatus({
        state: 'processing',
        signal_count: payload.signal_count,
        last_activity: Date.now(),
      });
    } else if (payload.completed_at != null || payload.success != null) {
      setSyncStatus({
        state: 'completed',
        signal_count: payload.total_signals,
        success: payload.success,
        failed: payload.failed,
        last_activity: Date.now(),
      });
      setSignalsProcessed(prev => prev + (payload.success || 0));
      // Refetch after sync completes
      scheduleRefetch();
    } else if (payload.error) {
      setSyncStatus({
        state: 'error',
        error_message: payload.error,
        last_activity: Date.now(),
      });
    }
  }, [scheduleRefetch]);

  const handleOntologyEvolved = useCallback((payload: any) => {
    if (payload.auto_applied > 0 || payload.discoveries > 0) {
      addToast({
        type: 'ontology',
        title: 'Ontology evolved',
        description: `${payload.discoveries || 0} new types discovered, ${payload.auto_applied || 0} auto-applied`,
        priority: 'medium',
        ttl: toastTtlMs,
      });
    }

    // Refetch to get new ontology types
    scheduleRefetch();
  }, [addToast, toastTtlMs, scheduleRefetch]);

  const handleSignalProcessed = useCallback((_payload: any) => {
    setSyncStatus(prev => ({
      ...prev,
      state: 'processing',
      last_activity: Date.now(),
    }));
  }, []);

  const handleEvent = useCallback((event: StreamEvent) => {
    // Route events via the generic handler
    // (type-specific callbacks below handle the important ones)
    switch (event.type) {
      case 'sync:started':
      case 'sync:completed':
      case 'sync:error':
        handleSyncStatus(event.payload);
        break;
    }
  }, [handleSyncStatus]);

  // ── Connect stream ──
  const stream = useRealtimeStream({
    enabled,
    userId,
    onEvent: handleEvent,
    onPatternDetected: handlePatternDetected,
    onPositionUpdate: handlePositionUpdate,
    onHealthUpdate: handleHealthUpdate,
    onOntologyEvolved: handleOntologyEvolved,
    onSyncStatus: handleSignalProcessed,
  });

  // ── Cleanup refetch timer ──
  useEffect(() => {
    return () => {
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, []);

  // ── Reset sync status to idle after 10s of inactivity ──
  useEffect(() => {
    if (syncStatus.state === 'completed' || syncStatus.state === 'error') {
      const timer = setTimeout(() => {
        setSyncStatus(prev => ({ ...prev, state: 'idle' }));
      }, 10_000);
      return () => clearTimeout(timer);
    }
  }, [syncStatus.state]);

  return {
    connectionStatus: stream.status,
    eventCount: stream.eventCount,
    toasts,
    dismissToast,
    healthPulse,
    syncStatus,
    positionFrames: positionBuffer.current,
    consumePositionFrames,
    signalsProcessed,
    reconnect: stream.reconnect,
    disconnect: stream.disconnect,
  };
}

export default useRealtimeIntegration;
