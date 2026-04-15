// services/kuzu-service/src/graph-manager.ts
// ═══════════════════════════════════════════════════════════════════
// GraphManager — owns the lifecycle of cached Kuzu Database instances.
//
// One Database per graphId (per-graph isolation). Concurrent queries
// against the same graph are serialized via a promise-chain lock, since
// a Kuzu Connection is not safe for parallel use. Concurrent hydrations
// of the same graph deduplicate so only one COPY pass runs.
//
// Eviction is LRU, bounded by:
//   - kuzuMaxGraphs        (hard cap on Database instance count)
//   - kuzuMemoryBudgetMb   (soft cap on estimated RSS contribution)
//
// The estimated memory is a heuristic — Kuzu lazy-loads pages, so true
// RSS is bounded per-Database by bufferPoolBytes. The estimate exists
// to (a) rank LRU candidates beyond pure recency and (b) report a
// useful gauge in /metrics for capacity planning.
//
// Eviction defers the actual close until any in-flight query on that
// graph finishes — never tear down a Connection mid-query.
// ═══════════════════════════════════════════════════════════════════

import { config } from './config';
import { logger } from './logger';
import {
  cacheHitsCounter,
  cacheMemoryGauge,
  cacheMissesCounter,
  cacheSizeGauge,
  evictionsCounter,
  hydrationDurationHistogram,
} from './metrics';
import {
  closeKuzu,
  createKuzu,
  hydrateFullGraph,
  hydrateScopedGraph,
  type KuzuHandle,
} from './hydrator';
import type { HydrationScope } from './types';

// ── Memory estimation heuristic ─────────────────────────────────
// Numbers chosen conservatively from observed Kuzu memory footprint
// in the existing in-process engine. Adjust once we have prod metrics.

const PER_NODE_BYTES = 512;
const PER_EDGE_LABEL_BYTES = 16 * 1024;
const BASE_DB_BYTES = 16 * 1024 * 1024;

function estimateBytes(nodeCount: number, edgeCount: number): number {
  return BASE_DB_BYTES + nodeCount * PER_NODE_BYTES + edgeCount * PER_EDGE_LABEL_BYTES;
}

// ── Cached graph entry ──────────────────────────────────────────

interface CachedGraph {
  graphId: string;
  handle: KuzuHandle;
  hydratedAt: number;
  lastAccessedAt: number;
  estimatedBytes: number;
  /** Promise-chain lock — every consumer awaits the prior tail before running. */
  queryLock: Promise<void>;
}

export interface ManagerStats {
  size: number;
  estimatedBytes: number;
  budgetBytes: number;
  maxGraphs: number;
  graphIds: string[];
}

// ── Manager ─────────────────────────────────────────────────────

class GraphManager {
  private readonly cache = new Map<string, CachedGraph>();
  private readonly pendingHydrations = new Map<string, Promise<CachedGraph>>();
  private readonly budgetBytes = config.kuzuMemoryBudgetMb * 1024 * 1024;
  private shuttingDown = false;

  /** Runs `fn` against a hydrated graph's Connection, with serialization
   *  so concurrent callers on the same graph never share an open query.
   *  This is the only public entry for issuing Cypher work. */
  async withGraph<T>(
    graphId: string,
    fn: (handle: KuzuHandle) => Promise<T>,
  ): Promise<T> {
    const entry = await this.getOrHydrate(graphId);
    return this.runUnderLock(entry, fn);
  }

  /** Runs `fn` against an ephemeral, scoped graph. Used for guided queries
   *  where hydrating the full graph would be wasteful. The DB is closed
   *  immediately on completion — never cached. */
  async withScopedGraph<T>(
    scope: HydrationScope,
    fn: (handle: KuzuHandle) => Promise<T>,
  ): Promise<T> {
    if (this.shuttingDown) throw new Error('graph-manager: shutting down');

    const handle = await createKuzu('scoped');
    try {
      const t0 = Date.now();
      await hydrateScopedGraph(handle, scope);
      hydrationDurationHistogram.observe((Date.now() - t0) / 1000);
      return await fn(handle);
    } finally {
      await closeKuzu(handle);
    }
  }

  /** Force-evict a single graph. Safe to call mid-query — actual close
   *  happens after the in-flight lock drains. */
  evict(graphId: string, reason: 'invalidation' | 'lru' | 'shutdown' = 'invalidation'): void {
    const entry = this.cache.get(graphId);
    if (!entry) return;
    this.cache.delete(graphId);
    this.publishGauges();
    evictionsCounter.inc({ reason });

    // Defer teardown until the queryLock chain drains. New queries can't
    // attach because we already removed the entry from the cache.
    void entry.queryLock.then(async () => {
      await closeKuzu(entry.handle);
      logger.info({ graphId, reason }, 'graph evicted');
    });
  }

  /** Drain everything — called on SIGTERM. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const ids = [...this.cache.keys()];
    for (const id of ids) this.evict(id, 'shutdown');
    // Wait for all teardown promises to resolve. We chain through queryLocks
    // by awaiting them directly here.
    await Promise.allSettled(
      ids.map((id) => this.cache.get(id)?.queryLock ?? Promise.resolve()),
    );
  }

  stats(): ManagerStats {
    let bytes = 0;
    for (const e of this.cache.values()) bytes += e.estimatedBytes;
    return {
      size: this.cache.size,
      estimatedBytes: bytes,
      budgetBytes: this.budgetBytes,
      maxGraphs: config.kuzuMaxGraphs,
      graphIds: [...this.cache.keys()],
    };
  }

  // ── Internals ─────────────────────────────────────────────────

  private async getOrHydrate(graphId: string): Promise<CachedGraph> {
    if (this.shuttingDown) throw new Error('graph-manager: shutting down');

    const hit = this.cache.get(graphId);
    if (hit) {
      hit.lastAccessedAt = Date.now();
      cacheHitsCounter.inc();
      return hit;
    }

    cacheMissesCounter.inc();

    // Dedup concurrent hydrations of the same graphId
    const inflight = this.pendingHydrations.get(graphId);
    if (inflight) return inflight;

    const promise = this.hydrate(graphId);
    this.pendingHydrations.set(graphId, promise);
    try {
      const entry = await promise;
      // Make room before insertion — eviction may free enough budget
      this.evictUntilFits(entry.estimatedBytes);
      this.cache.set(graphId, entry);
      this.publishGauges();
      return entry;
    } finally {
      this.pendingHydrations.delete(graphId);
    }
  }

  private async hydrate(graphId: string): Promise<CachedGraph> {
    const t0 = Date.now();
    const handle = await createKuzu(`g-${graphId.slice(0, 8)}`);
    try {
      const { nodeCount, edgeCount } = await hydrateFullGraph(handle, graphId);
      hydrationDurationHistogram.observe((Date.now() - t0) / 1000);
      return {
        graphId,
        handle,
        hydratedAt: Date.now(),
        lastAccessedAt: Date.now(),
        estimatedBytes: estimateBytes(nodeCount, edgeCount),
        queryLock: Promise.resolve(),
      };
    } catch (err) {
      // Hydration failed — tear down the partial DB before propagating
      await closeKuzu(handle);
      throw err;
    }
  }

  private async runUnderLock<T>(
    entry: CachedGraph,
    fn: (handle: KuzuHandle) => Promise<T>,
  ): Promise<T> {
    let release!: () => void;
    const myTurn = entry.queryLock;
    entry.queryLock = new Promise<void>((resolve) => { release = resolve; });

    await myTurn;
    try {
      entry.lastAccessedAt = Date.now();
      return await fn(entry.handle);
    } finally {
      release();
    }
  }

  private evictUntilFits(incomingBytes: number): void {
    const targetBytes = this.budgetBytes;
    let currentBytes = 0;
    for (const e of this.cache.values()) currentBytes += e.estimatedBytes;

    const overCapacity = () => this.cache.size >= config.kuzuMaxGraphs;
    const overBudget = () => currentBytes + incomingBytes > targetBytes;

    while (this.cache.size > 0 && (overCapacity() || overBudget())) {
      // Find LRU entry (lowest lastAccessedAt)
      let oldest: CachedGraph | null = null;
      for (const e of this.cache.values()) {
        if (!oldest || e.lastAccessedAt < oldest.lastAccessedAt) oldest = e;
      }
      if (!oldest) break;
      currentBytes -= oldest.estimatedBytes;
      this.evict(oldest.graphId, 'lru');
    }
  }

  private publishGauges(): void {
    cacheSizeGauge.set(this.cache.size);
    let bytes = 0;
    for (const e of this.cache.values()) bytes += e.estimatedBytes;
    cacheMemoryGauge.set(bytes);
  }
}

// ── Singleton — one manager per process ────────────────────────

export const graphManager = new GraphManager();
