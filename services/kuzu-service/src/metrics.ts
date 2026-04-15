// services/kuzu-service/src/metrics.ts
// ═══════════════════════════════════════════════════════════════════
// Prometheus metrics — registered against the default registry so
// /metrics exposes them automatically alongside the default node ones.
// ═══════════════════════════════════════════════════════════════════

import { Counter, Gauge, Histogram } from 'prom-client';

const PREFIX = 'kuzu_service_';

export const cacheSizeGauge = new Gauge({
  name: `${PREFIX}graph_cache_size`,
  help: 'Number of hydrated graphs currently held in cache',
});

export const cacheMemoryGauge = new Gauge({
  name: `${PREFIX}graph_cache_estimated_bytes`,
  help: 'Estimated total bytes held by cached graphs (approximate)',
});

export const cacheHitsCounter = new Counter({
  name: `${PREFIX}graph_cache_hits_total`,
  help: 'Number of getGraph() calls that hit a hydrated graph',
});

export const cacheMissesCounter = new Counter({
  name: `${PREFIX}graph_cache_misses_total`,
  help: 'Number of getGraph() calls that triggered a hydration',
});

export const evictionsCounter = new Counter({
  name: `${PREFIX}graph_evictions_total`,
  help: 'Number of cached graphs evicted',
  labelNames: ['reason'] as const,
});

export const hydrationDurationHistogram = new Histogram({
  name: `${PREFIX}graph_hydration_duration_seconds`,
  help: 'Time spent hydrating a graph from Supabase into Kuzu',
  buckets: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25, 60],
});

export const queryDurationHistogram = new Histogram({
  name: `${PREFIX}cypher_query_duration_seconds`,
  help: 'Time spent executing a Cypher query (excludes hydration)',
  buckets: [0.005, 0.01, 0.05, 0.1, 0.5, 1, 2.5, 5, 10],
  labelNames: ['mode'] as const, // 'full' | 'guided'
});

export const queryErrorsCounter = new Counter({
  name: `${PREFIX}cypher_query_errors_total`,
  help: 'Number of Cypher queries that failed',
  labelNames: ['mode'] as const,
});
