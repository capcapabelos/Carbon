// ============================================================================
// lib/surfaces/SurfaceEventBus.ts — Inter-Surface Communication
// ============================================================================
// THE pub/sub bus that connects all surfaces together.
//
// Events flow:
//   ObjectTable row click → SELECT_OBJECT → Graph highlights + ObjectView opens
//   Chart segment click  → FILTER_BY     → ObjectTable filters + Graph dims
//   ObjectView navigate  → SELECT_OBJECT → Everything syncs
//   Explorer search      → FILTER_SET    → Table/Chart/Graph all filter
//
// Design:
//   - Typed events with payloads
//   - Wildcard listeners (listen to all events)
//   - Source tracking (avoid echo loops)
//   - Debounced batch dispatch for performance
//   - Singleton instance per workspace
// ============================================================================

// ── Event Types ──

export type SurfaceEventType =
  | 'SELECT_OBJECT'       // User selected an object (click row, click node, etc.)
  | 'DESELECT_OBJECT'     // Clear selection
  | 'MULTI_SELECT'        // Multiple objects selected (shift+click, lasso, etc.)
  | 'HOVER_OBJECT'        // Mouse hover on an object
  | 'UNHOVER'             // Mouse left object
  | 'FILTER_BY_TYPE'      // Filter all surfaces by entity type
  | 'FILTER_BY_PROPERTY'  // Filter by a property key=value
  | 'FILTER_BY_SET'       // Apply an object set as filter
  | 'CLEAR_FILTERS'       // Remove all cross-surface filters
  | 'HIGHLIGHT_OBJECTS'   // Temporarily highlight specific objects
  | 'CLEAR_HIGHLIGHTS'    // Remove highlights
  | 'NAVIGATE_TO'         // Navigate to a specific object (center graph, scroll table)
  | 'SORT_CHANGE'         // Sort changed in one surface — others may sync
  | 'DATA_CHANGED'        // Underlying data was mutated (refresh needed)
  | 'SURFACE_READY'       // A surface has mounted and is ready
  | 'SURFACE_DESTROYED'   // A surface has unmounted
  | 'ZOOM_TO_FIT'         // Request graph to fit view
  | 'OPEN_OBJECT_VIEW'    // Request to open ObjectView panel for an object
  | 'SEARCH_AROUND'       // Request Search Around for an object
  | 'EXPORT_REQUEST';     // Request data export from a surface

// ── Event Payloads ──

export interface SurfaceEvent {
  type: SurfaceEventType;
  source: string;           // Surface ID that emitted (e.g., 'object-table', 'chart-bar', 'graph')
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface SelectObjectPayload {
  objectId: string;
  objectName?: string;
  typeId?: string;
  /** If true, add to multi-selection instead of replacing */
  additive?: boolean;
}

export interface FilterByTypePayload {
  typeId: string | null;    // null = clear type filter
  typeName?: string;
}

export interface FilterByPropertyPayload {
  key: string;
  op: 'equals' | 'contains' | 'gt' | 'lt' | 'exists';
  value?: string;
}

export interface FilterBySetPayload {
  setId: string;
  setName: string;
  objectIds?: string[];     // For static sets
  queryParams?: Record<string, unknown>; // For dynamic sets
}

export interface HighlightObjectsPayload {
  objectIds: string[];
  color?: string;           // Default: cyan
  duration?: number;        // Auto-clear after ms (0 = manual clear)
}

export interface NavigateToPayload {
  objectId: string;
  zoom?: number;
  animate?: boolean;
}

export interface SortChangePayload {
  field: string;
  direction: 'asc' | 'desc';
}

export interface DataChangedPayload {
  changeType: 'create' | 'update' | 'delete' | 'bulk';
  objectIds?: string[];
}

// ── Listener Types ──

type EventListener = (event: SurfaceEvent) => void;
type UnsubscribeFn = () => void;

// ============================================================================
// BUS IMPLEMENTATION
// ============================================================================

class SurfaceEventBusImpl {
  private listeners = new Map<SurfaceEventType | '*', Set<EventListener>>();
  private lastEvents = new Map<SurfaceEventType, SurfaceEvent>();
  private batchQueue: SurfaceEvent[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private batchDelay = 16; // ~1 frame

  // ── Subscribe ──

  /** Listen to a specific event type */
  on(type: SurfaceEventType, listener: EventListener): UnsubscribeFn {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
    return () => this.off(type, listener);
  }

  /** Listen to ALL events (useful for debugging or logging) */
  onAny(listener: EventListener): UnsubscribeFn {
    if (!this.listeners.has('*')) {
      this.listeners.set('*', new Set());
    }
    this.listeners.get('*')!.add(listener);
    return () => this.off('*', listener);
  }

  /** Unsubscribe */
  off(type: SurfaceEventType | '*', listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  // ── Emit ──

  /** Dispatch an event immediately */
  emit(type: SurfaceEventType, source: string, payload: Record<string, unknown> = {}): void {
    const event: SurfaceEvent = {
      type,
      source,
      timestamp: Date.now(),
      payload,
    };

    this.lastEvents.set(type, event);

    // Notify specific listeners
    const specific = this.listeners.get(type);
    if (specific) {
      for (const fn of specific) {
        try { fn(event); } catch (e) { console.error(`[SurfaceEventBus] Error in ${type} listener:`, e); }
      }
    }

    // Notify wildcard listeners
    const wildcard = this.listeners.get('*');
    if (wildcard) {
      for (const fn of wildcard) {
        try { fn(event); } catch (e) { console.error(`[SurfaceEventBus] Error in wildcard listener:`, e); }
      }
    }
  }

  /** Queue an event for batched dispatch (next frame) */
  emitBatched(type: SurfaceEventType, source: string, payload: Record<string, unknown> = {}): void {
    this.batchQueue.push({
      type, source, timestamp: Date.now(), payload,
    });

    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        const queue = [...this.batchQueue];
        this.batchQueue = [];
        this.batchTimer = null;

        // Deduplicate: keep last event of each type from each source
        const deduped = new Map<string, SurfaceEvent>();
        for (const evt of queue) {
          deduped.set(`${evt.type}:${evt.source}`, evt);
        }

        for (const evt of deduped.values()) {
          this.emit(evt.type, evt.source, evt.payload);
        }
      }, this.batchDelay);
    }
  }

  // ── Helpers ──

  /** Get the last event of a given type (for late-joining surfaces) */
  getLastEvent(type: SurfaceEventType): SurfaceEvent | undefined {
    return this.lastEvents.get(type);
  }

  /** Convenience: emit SELECT_OBJECT */
  selectObject(source: string, objectId: string, opts?: Partial<SelectObjectPayload>): void {
    this.emit('SELECT_OBJECT', source, { objectId, ...opts });
  }

  /** Convenience: emit DESELECT_OBJECT */
  deselectObject(source: string): void {
    this.emit('DESELECT_OBJECT', source, {});
  }

  /** Convenience: emit FILTER_BY_TYPE */
  filterByType(source: string, typeId: string | null, typeName?: string): void {
    this.emit('FILTER_BY_TYPE', source, { typeId, typeName });
  }

  /** Convenience: emit HIGHLIGHT_OBJECTS */
  highlightObjects(source: string, objectIds: string[], duration?: number, color?: string): void {
    this.emit('HIGHLIGHT_OBJECTS', source, { objectIds, duration, color });
  }

  /** Convenience: emit DATA_CHANGED */
  dataChanged(source: string, changeType: DataChangedPayload['changeType'], objectIds?: string[]): void {
    this.emit('DATA_CHANGED', source, { changeType, objectIds });
  }

  /** Clear all listeners (for cleanup) */
  clear(): void {
    this.listeners.clear();
    this.lastEvents.clear();
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    this.batchQueue = [];
  }

  /** Debug: list active listeners */
  debug(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [type, set] of this.listeners) {
      result[type] = set.size;
    }
    return result;
  }
}

// ── Singleton ──
export const SurfaceEventBus = new SurfaceEventBusImpl();
export default SurfaceEventBus;
