// ═══════════════════════════════════════════════════════════════════
// templates/redis.ts — Connector template for Redis
//
// 10 actions on the raw Redis command surface.  No fields are
// pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.  `resource: ''`
// matches the node's top-level (resource-less) operation shape.
//
// Ontology guidance: Redis is *infrastructure middleware* (cache,
// queue, pub/sub), NOT an entity store.  The ontology orchestrates
// THROUGH Redis (fire side-effects, dispatch jobs, publish events),
// it does not read entities FROM Redis.  Authoritative entity data
// lives in RDBMS/document stores; Redis holds the velocity layer.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const redisTemplate: ConnectorTemplate = {
  service: 'redis',
  displayName: 'Redis',
  description: 'Orchestrate Redis as a velocity layer — cache invalidation, queue dispatch, pub/sub broadcast. Not intended as an entity source (Redis is ephemeral by design)',
  category: 'other',
  nodeNameForIcon: 'redis',

  actions: [
    // ─────────────────────────────────────────────────────────
    // KEY/VALUE — primary cache surface
    // ─────────────────────────────────────────────────────────

    // ── 1. Get ─────────────────────────────────────────────
    {
      resource: '',
      operation: 'get',
      displayName: 'Get a Value',
      description: 'Fetch a value by key (auto-detect type: string/hash/list/set) — add input columns for the key, output columns for the value. Useful as a read-side cache probe; avoid treating the result as authoritative entity data',
      direction: 'read',
      fields: [],
    },

    // ── 2. Set ─────────────────────────────────────────────
    {
      resource: '',
      operation: 'set',
      displayName: 'Set a Value',
      description: 'Store a value at a key with optional TTL (auto-infer type from value) — add input columns for key/value/ttl. Primary use: cache warming or feature-flag store',
      direction: 'write',
      fields: [],
    },

    // ── 3. Delete ──────────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete a Key',
      description: 'Evict a key (cache invalidation) — add input columns for the key to evict from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 4. Keys (pattern match) ────────────────────────────
    {
      resource: '',
      operation: 'keys',
      displayName: 'List Keys by Pattern',
      description: 'Match keys against a glob pattern (e.g. `session:*`) with optional value fetch — add input columns for the pattern, output columns for the key list. Useful for cache inventory dashboards',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // COUNTER
    // ─────────────────────────────────────────────────────────

    // ── 5. Increment ───────────────────────────────────────
    {
      resource: '',
      operation: 'incr',
      displayName: 'Increment a Counter',
      description: 'Atomically increment a counter with optional TTL — add input columns for key/ttl, output columns to capture the new counter value. Natural fit for rate limits, event counts, leaderboard scores',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LIST / QUEUE
    // ─────────────────────────────────────────────────────────

    // ── 6. Push (enqueue) ──────────────────────────────────
    {
      resource: '',
      operation: 'push',
      displayName: 'Push to List',
      description: 'LPUSH / RPUSH a value onto a Redis list — the classic lightweight queue primitive. Add input columns for list/value/tail flag',
      direction: 'write',
      fields: [],
    },

    // ── 7. Pop (dequeue) ───────────────────────────────────
    {
      resource: '',
      operation: 'pop',
      displayName: 'Pop from List',
      description: 'LPOP / RPOP a value from a Redis list (destructive read) — add input columns for list/tail flag, output columns for the popped value. Pair with `push` for simple producer/consumer flows',
      direction: 'readwrite',
      fields: [],
    },

    // ── 8. List Length ─────────────────────────────────────
    {
      resource: '',
      operation: 'llen',
      displayName: 'Get List Length',
      description: 'Fetch a list length (queue depth) — add input columns for the list, output columns for the length. Useful for observability / backlog dashboards',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PUB/SUB
    // ─────────────────────────────────────────────────────────

    // ── 9. Publish ─────────────────────────────────────────
    {
      resource: '',
      operation: 'publish',
      displayName: 'Publish to a Channel',
      description: 'Fire-and-forget message broadcast on a Pub/Sub channel — the natural dispatch path for OT state changes that other systems must react to. Add input columns for channel/message',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SERVER INFO
    // ─────────────────────────────────────────────────────────

    // ── 10. Info ───────────────────────────────────────────
    {
      resource: '',
      operation: 'info',
      displayName: 'Get Server Info',
      description: 'Fetch Redis server metadata (memory usage, replication state, uptime, connected clients) — add output columns per field to feed an infrastructure-health OT',
      direction: 'read',
      fields: [],
    },
  ],
};
