// ============================================================================
// hooks/useSurfaceEvents.ts — React Hook for Surface Event Bus
// ============================================================================
// Every surface component uses this hook to emit and listen to events.
// Auto-subscribes on mount, auto-unsubscribes on unmount.
//
// Usage:
//   const events = useSurfaceEvents('object-table');
//   events.on('SELECT_OBJECT', (e) => { ... });
//   events.selectObject('abc-123');
//   events.filterByType('company');
// ============================================================================

'use client';

import { useEffect, useRef, useCallback, useMemo } from 'react';
import {
  SurfaceEventBus,
  type SurfaceEventType,
  type SurfaceEvent,
} from '@/lib/surfaces/SurfaceEventBus';

interface UseSurfaceEventsOptions {
  /** Auto-emit SURFACE_READY on mount and SURFACE_DESTROYED on unmount */
  announceLifecycle?: boolean;
}

export function useSurfaceEvents(
  surfaceId: string,
  options: UseSurfaceEventsOptions = {},
) {
  const { announceLifecycle = true } = options;
  const unsubsRef = useRef<Array<() => void>>([]);

  // Lifecycle announcements
  useEffect(() => {
    if (announceLifecycle) {
      SurfaceEventBus.emit('SURFACE_READY', surfaceId, { surfaceId });
    }
    return () => {
      if (announceLifecycle) {
        SurfaceEventBus.emit('SURFACE_DESTROYED', surfaceId, { surfaceId });
      }
      // Clean up all subscriptions
      for (const unsub of unsubsRef.current) unsub();
      unsubsRef.current = [];
    };
  }, [surfaceId, announceLifecycle]);

  // ── Subscribe to specific event type ──
  const on = useCallback((
    type: SurfaceEventType,
    handler: (event: SurfaceEvent) => void,
    /** Ignore events from self? Default: true */
    ignoreSelf = true,
  ) => {
    const wrappedHandler = (event: SurfaceEvent) => {
      if (ignoreSelf && event.source === surfaceId) return;
      handler(event);
    };
    const unsub = SurfaceEventBus.on(type, wrappedHandler);
    unsubsRef.current.push(unsub);
    return unsub;
  }, [surfaceId]);

  // ── Subscribe to all events ──
  const onAny = useCallback((
    handler: (event: SurfaceEvent) => void,
    ignoreSelf = true,
  ) => {
    const wrappedHandler = (event: SurfaceEvent) => {
      if (ignoreSelf && event.source === surfaceId) return;
      handler(event);
    };
    const unsub = SurfaceEventBus.onAny(wrappedHandler);
    unsubsRef.current.push(unsub);
    return unsub;
  }, [surfaceId]);

  // ── Emit ──
  const emit = useCallback((
    type: SurfaceEventType,
    payload: Record<string, unknown> = {},
  ) => {
    SurfaceEventBus.emit(type, surfaceId, payload);
  }, [surfaceId]);

  const emitBatched = useCallback((
    type: SurfaceEventType,
    payload: Record<string, unknown> = {},
  ) => {
    SurfaceEventBus.emitBatched(type, surfaceId, payload);
  }, [surfaceId]);

  // ── Convenience methods ──
  const selectObject = useCallback((
    objectId: string,
    opts?: { objectName?: string; typeId?: string; additive?: boolean },
  ) => {
    SurfaceEventBus.selectObject(surfaceId, objectId, opts);
  }, [surfaceId]);

  const deselectObject = useCallback(() => {
    SurfaceEventBus.deselectObject(surfaceId);
  }, [surfaceId]);

  const filterByType = useCallback((typeId: string | null, typeName?: string) => {
    SurfaceEventBus.filterByType(surfaceId, typeId, typeName);
  }, [surfaceId]);

  const highlightObjects = useCallback((objectIds: string[], duration?: number) => {
    SurfaceEventBus.highlightObjects(surfaceId, objectIds, duration);
  }, [surfaceId]);

  const dataChanged = useCallback((
    changeType: 'create' | 'update' | 'delete' | 'bulk',
    objectIds?: string[],
  ) => {
    SurfaceEventBus.dataChanged(surfaceId, changeType, objectIds);
  }, [surfaceId]);

  const navigateTo = useCallback((objectId: string, zoom?: number) => {
    SurfaceEventBus.emit('NAVIGATE_TO', surfaceId, { objectId, zoom, animate: true });
  }, [surfaceId]);

  const searchAround = useCallback((objectId: string, objectName?: string) => {
    SurfaceEventBus.emit('SEARCH_AROUND', surfaceId, { objectId, objectName });
  }, [surfaceId]);

  const getLastEvent = useCallback((type: SurfaceEventType) => {
    return SurfaceEventBus.getLastEvent(type);
  }, []);

  return useMemo(() => ({
    on,
    onAny,
    emit,
    emitBatched,
    selectObject,
    deselectObject,
    filterByType,
    highlightObjects,
    dataChanged,
    navigateTo,
    searchAround,
    getLastEvent,
    surfaceId,
  }), [on, onAny, emit, emitBatched, selectObject, deselectObject, filterByType, highlightObjects, dataChanged, navigateTo, searchAround, getLastEvent, surfaceId]);
}
