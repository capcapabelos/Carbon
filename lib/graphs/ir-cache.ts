// lib/graphs/ir-cache.ts
// ═══════════════════════════════════════════════════════════════════
// In-memory subgraph cache — dedupes identical queries by IR hash.
// LRU eviction, TTL expiry. Swap with Redis/Upstash by replacing
// only this module.
// ═══════════════════════════════════════════════════════════════════

import { createHash } from 'crypto';
import type { GraphQueryIR } from './graph-query-ir';

// ── Types ───────────────────────────────────────────────────────

export interface CachedResult {
  nodes: any[];
  edges: any[];
  route: string;
  elapsed: number;
  /** Timestamp when this entry was cached. */
  cachedAt: number;
}

interface CacheEntry {
  result: CachedResult;
  expiresAt: number;
  /** Last access time for LRU eviction. */
  lastAccessed: number;
}

// ── Configuration ───────────────────────────────────────────────

const DEFAULT_TTL_MS = 60_000;    // 60 seconds
const MAX_ENTRIES = 200;           // LRU cap
const CLEANUP_INTERVAL_MS = 30_000; // Garbage collect every 30s

// ── Cache store ─────────────────────────────────────────────────

const cache = new Map<string, CacheEntry>();
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Start the background cleanup timer.
 * Safe to call multiple times — only one timer runs.
 */
function ensureCleanup(): void {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of cache) {
      if (now > entry.expiresAt) {
        cache.delete(key);
      }
    }
  }, CLEANUP_INTERVAL_MS);
  // Don't block Node.js from exiting
  if (cleanupTimer && typeof cleanupTimer === 'object' && 'unref' in cleanupTimer) {
    cleanupTimer.unref();
  }
}

// ── Public API ──────────────────────────────────────────────────

/** SHA-256(IR JSON), truncated to 16 hex chars. */
export function irCacheKey(ir: GraphQueryIR): string {
  const json = JSON.stringify(ir);
  return createHash('sha256').update(json).digest('hex').slice(0, 16);
}

/** Look up a cached result. Returns null if not found or expired. */
export function cacheGet(ir: GraphQueryIR): CachedResult | null {
  ensureCleanup();

  const key = irCacheKey(ir);
  const entry = cache.get(key);

  if (!entry) return null;

  // Check expiry
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }

  // Update LRU timestamp
  entry.lastAccessed = Date.now();
  return entry.result;
}

/** Store a query result. Evicts oldest entry if at capacity. */
export function cacheSet(
  ir: GraphQueryIR,
  result: CachedResult,
  ttlMs = DEFAULT_TTL_MS,
): void {
  ensureCleanup();

  const key = irCacheKey(ir);

  // LRU eviction: if at max capacity, remove the oldest entry
  if (cache.size >= MAX_ENTRIES && !cache.has(key)) {
    evictOldest();
  }

  cache.set(key, {
    result,
    expiresAt: Date.now() + ttlMs,
    lastAccessed: Date.now(),
  });
}

/**
 * Invalidate a specific cached entry.
 */
export function cacheInvalidate(ir: GraphQueryIR): boolean {
  const key = irCacheKey(ir);
  return cache.delete(key);
}

/**
 * Clear the entire cache. Useful after schema recompilation.
 */
export function cacheClear(): void {
  cache.clear();
}

/**
 * Get current cache stats for monitoring/debugging.
 */
export function cacheStats(): { size: number; maxSize: number; ttlMs: number } {
  return {
    size: cache.size,
    maxSize: MAX_ENTRIES,
    ttlMs: DEFAULT_TTL_MS,
  };
}

// ── Internals ───────────────────────────────────────────────────

function evictOldest(): void {
  let oldestKey: string | null = null;
  let oldestTime = Infinity;

  for (const [key, entry] of cache) {
    if (entry.lastAccessed < oldestTime) {
      oldestTime = entry.lastAccessed;
      oldestKey = key;
    }
  }

  if (oldestKey) cache.delete(oldestKey);
}
