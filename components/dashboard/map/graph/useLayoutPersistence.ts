// components/dashboard/map/graph/useLayoutPersistence.ts
// Phase 3 — Layout persistence
//
// Saves and restores:
//   - User-dragged node positions (manual overrides)
//   - Preferred layout strategy per graph context
//   - Viewport position/zoom
//
// Storage key is derived from the set of object IDs to handle
// different graph contexts independently.
//
// USAGE:
//   const { saveNodePosition, getSavedPositions, saveStrategy,
//           getSavedStrategy, saveViewport, getSavedViewport, clearAll }
//     = useLayoutPersistence(graphKey);

import { useCallback, useMemo } from 'react';
import type { LayoutStrategy } from './useGraphLayout';

// ============================================================================
// TYPES
// ============================================================================

interface SavedPositions {
  [nodeId: string]: { x: number; y: number };
}

interface SavedViewport {
  x: number;
  y: number;
  zoom: number;
}

interface SavedLayout {
  positions: SavedPositions;
  strategy: LayoutStrategy | null;
  viewport: SavedViewport | null;
  timestamp: number;
}

export interface UseLayoutPersistenceResult {
  saveNodePosition: (nodeId: string, x: number, y: number) => void;
  saveNodePositions: (positions: Map<string, { x: number; y: number }>) => void;
  getSavedPositions: () => Map<string, { x: number; y: number }>;
  hasSavedPositions: () => boolean;
  saveStrategy: (strategy: LayoutStrategy) => void;
  getSavedStrategy: () => LayoutStrategy | null;
  saveViewport: (x: number, y: number, zoom: number) => void;
  getSavedViewport: () => SavedViewport | null;
  clearAll: () => void;
  clearPositions: () => void;
}

// ============================================================================
// STORAGE KEY
// ============================================================================

const STORAGE_PREFIX = 'storely_graph_layout_';
const MAX_STORED_GRAPHS = 20; // LRU eviction

function getStorageKey(graphKey: string): string {
  return `${STORAGE_PREFIX}${graphKey}`;
}

// ============================================================================
// HELPERS
// ============================================================================

function readLayout(key: string): SavedLayout | null {
  try {
    const raw = localStorage.getItem(getStorageKey(key));
    if (!raw) return null;
    return JSON.parse(raw) as SavedLayout;
  } catch {
    return null;
  }
}

function writeLayout(key: string, layout: SavedLayout): void {
  try {
    localStorage.setItem(getStorageKey(key), JSON.stringify(layout));
    evictOldEntries();
  } catch {
    // Storage full or unavailable — silently fail
  }
}

function evictOldEntries(): void {
  try {
    const entries: Array<{ key: string; timestamp: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        try {
          const data = JSON.parse(localStorage.getItem(k) || '{}');
          entries.push({ key: k, timestamp: data.timestamp || 0 });
        } catch {
          entries.push({ key: k, timestamp: 0 });
        }
      }
    }
    if (entries.length > MAX_STORED_GRAPHS) {
      entries.sort((a, b) => a.timestamp - b.timestamp);
      const toRemove = entries.slice(0, entries.length - MAX_STORED_GRAPHS);
      for (const entry of toRemove) {
        localStorage.removeItem(entry.key);
      }
    }
  } catch {
    // Ignore
  }
}

// ============================================================================
// MAIN HOOK
// ============================================================================

export function useLayoutPersistence(graphKey: string): UseLayoutPersistenceResult {

  const saveNodePosition = useCallback((nodeId: string, x: number, y: number) => {
    const existing = readLayout(graphKey) || { positions: {}, strategy: null, viewport: null, timestamp: 0 };
    existing.positions[nodeId] = { x, y };
    existing.timestamp = Date.now();
    writeLayout(graphKey, existing);
  }, [graphKey]);

  const saveNodePositions = useCallback((positions: Map<string, { x: number; y: number }>) => {
    const existing = readLayout(graphKey) || { positions: {}, strategy: null, viewport: null, timestamp: 0 };
    for (const [id, pos] of positions) {
      existing.positions[id] = pos;
    }
    existing.timestamp = Date.now();
    writeLayout(graphKey, existing);
  }, [graphKey]);

  const getSavedPositions = useCallback((): Map<string, { x: number; y: number }> => {
    const layout = readLayout(graphKey);
    if (!layout?.positions) return new Map();
    const map = new Map<string, { x: number; y: number }>();
    for (const [id, pos] of Object.entries(layout.positions)) {
      map.set(id, pos);
    }
    return map;
  }, [graphKey]);

  const hasSavedPositions = useCallback((): boolean => {
    const layout = readLayout(graphKey);
    return !!layout?.positions && Object.keys(layout.positions).length > 0;
  }, [graphKey]);

  const saveStrategy = useCallback((strategy: LayoutStrategy) => {
    const existing = readLayout(graphKey) || { positions: {}, strategy: null, viewport: null, timestamp: 0 };
    existing.strategy = strategy;
    existing.timestamp = Date.now();
    writeLayout(graphKey, existing);
  }, [graphKey]);

  const getSavedStrategy = useCallback((): LayoutStrategy | null => {
    return readLayout(graphKey)?.strategy || null;
  }, [graphKey]);

  const saveViewport = useCallback((x: number, y: number, zoom: number) => {
    const existing = readLayout(graphKey) || { positions: {}, strategy: null, viewport: null, timestamp: 0 };
    existing.viewport = { x, y, zoom };
    existing.timestamp = Date.now();
    writeLayout(graphKey, existing);
  }, [graphKey]);

  const getSavedViewport = useCallback((): SavedViewport | null => {
    return readLayout(graphKey)?.viewport || null;
  }, [graphKey]);

  const clearAll = useCallback(() => {
    try { localStorage.removeItem(getStorageKey(graphKey)); } catch {}
  }, [graphKey]);

  const clearPositions = useCallback(() => {
    const existing = readLayout(graphKey);
    if (existing) {
      existing.positions = {};
      existing.timestamp = Date.now();
      writeLayout(graphKey, existing);
    }
  }, [graphKey]);

  return {
    saveNodePosition, saveNodePositions, getSavedPositions, hasSavedPositions,
    saveStrategy, getSavedStrategy, saveViewport, getSavedViewport,
    clearAll, clearPositions,
  };
}

// ============================================================================
// GRAPH KEY GENERATOR
// ============================================================================

/** Generate a stable key from object IDs for persistence context */
export function generateGraphKey(objectIds: string[]): string {
  // Use a hash of sorted IDs for stability
  const sorted = [...objectIds].sort();
  let hash = 0;
  const str = sorted.join(',');
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return `g_${Math.abs(hash).toString(36)}_${sorted.length}`;
}