// lib/logger/net-sync-listener.ts
// ═══════════════════════════════════════════════════════════════════
// Net Sync Listener — Real-Time Twin Sync Consumer
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Listens for pg_notify('net_mutation', ...) events emitted by the
//   PG trigger on net_mutations. On each mutation notification:
//     1. HOT PATH  — instant Neo4j counter update (hotObject*, hotLink*)
//     2. SYNC PATH — debounced Neo4j full sync (creates/deletes :Object
//                    nodes and :LINKED_TO edges) — 5s debounce
//     3. WARM PATH — debounced AI enrichment evaluation — 2s debounce
//
// WHY 3 PATHS?
//   - Hot path: updates counters on :ObjectType instantly (~1ms)
//   - Sync path: materializes actual :Object nodes in Neo4j (~15s)
//     This is what makes objects APPEAR in the twin graph.
//   - Warm path: evaluates if AI enrichment should run (threshold-based)
//
// DEPLOYMENT:
//   - Start from your worker boot script:
//     import { startNetSyncListener } from '@/lib/logger/net-sync-listener';
//     await startNetSyncListener();
//
// REQUIRES:
//   - DATABASE_URL_DIRECT env var (session pooler for LISTEN)
//   - NEO4J_URI env var (if not set, listener disables itself)
//
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import {
  hotObjectCreated,
  hotObjectDeleted,
  hotLinkCreated,
  hotLinkDeleted,
} from '@/lib/canvas/helper/hot-sync';
import { getPendingSummary } from '@/lib/canvas/helper/mutation-ledger';
import { evaluate, toNetworkerTrigger } from '@/lib/canvas/helper/warm-triggers';

// ============================================================================
// LAZY IMPORTS (avoid circular dependencies)
// ============================================================================

let _enqueueNetworkerJob: typeof import('@/lib/workers/networker').enqueueNetworkerJob | null = null;
let _enqueueNeo4jSyncJob: typeof import('@/lib/workers/neo4j-sync').enqueueNeo4jSyncJob | null = null;

async function getEnqueueNetworkerJob() {
  if (!_enqueueNetworkerJob) {
    const mod = await import('@/lib/workers/networker');
    _enqueueNetworkerJob = mod.enqueueNetworkerJob;
  }
  return _enqueueNetworkerJob;
}

async function getEnqueueNeo4jSyncJob() {
  if (!_enqueueNeo4jSyncJob) {
    const mod = await import('@/lib/workers/neo4j-sync');
    _enqueueNeo4jSyncJob = mod.enqueueNeo4jSyncJob;
  }
  return _enqueueNeo4jSyncJob;
}

// ============================================================================
// CONFIG
// ============================================================================

const LOG_PREFIX = '[NetSyncListener]';
const CHANNEL = 'net_mutation';

/** Debounce window for warm-path evaluation per (userId, objectTypeId).
 *  A batch insert of 500 objects fires 500 notifications. We don't want
 *  to run 500 warm-path evaluations — just one, 2s after the last one. */
const WARM_DEBOUNCE_MS = 2_000;

/** Debounce window for Neo4j full sync per userId.
 *  After mutations stop arriving, wait 5s then enqueue ONE sync job.
 *  The sync job reads ALL objects/links from Supabase and materializes
 *  them in Neo4j (Phase 5+6 of neo4j-sync.ts). */
const SYNC_DEBOUNCE_MS = 5_000;

/** Reconnect delay on connection loss */
const RECONNECT_MS = 5_000;

// ============================================================================
// TYPES
// ============================================================================

interface MutationPayload {
  id: string;
  userId: string;
  objectTypeId: string;
  mutationType: string;
  mutationCount: number;
  metadata: Record<string, any>;
}

// ============================================================================
// DEBOUNCER: Warm-path evaluation
// ============================================================================

const warmPathTimers = new Map<string, NodeJS.Timeout>();

function debounceWarmPath(userId: string, objectTypeId: string): void {
  const key = `${userId}:${objectTypeId}`;

  const existing = warmPathTimers.get(key);
  if (existing) clearTimeout(existing);

  warmPathTimers.set(
    key,
    setTimeout(() => {
      warmPathTimers.delete(key);
      evaluateWarmPath(userId, objectTypeId).catch(err =>
        console.error(`${LOG_PREFIX} Warm eval failed for ${objectTypeId}:`, err.message),
      );
    }, WARM_DEBOUNCE_MS),
  );
}

async function evaluateWarmPath(
  userId: string,
  objectTypeId: string,
): Promise<void> {
  try {
    const summary = await getPendingSummary(userId, objectTypeId);
    const decision = evaluate(summary);

    if (!decision.shouldFire) {
      return;
    }

    const enqueue = await getEnqueueNetworkerJob();
    const triggerType = toNetworkerTrigger(decision);

    await enqueue({
      userId,
      objectTypeId,
      triggerType: triggerType as any,
      facets: decision.facets.length > 0 ? decision.facets : null,
    });

    console.log(
      `${LOG_PREFIX} Warm path fired → ${objectTypeId} ` +
        `(reason: ${decision.reason}, facets: [${decision.facets.join(', ')}], ` +
        `pending: ${decision.pendingMutations})`,
    );
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Warm path evaluation failed:`, err.message);
  }
}

// ============================================================================
// DEBOUNCER: Neo4j full sync (creates/deletes actual :Object nodes)
// ============================================================================
// The hot-sync only updates counters on :ObjectType nodes. To actually
// create/delete :Object nodes and :LINKED_TO edges in Neo4j, we need
// the full sync (Phase 5+6 of neo4j-sync.ts). We debounce per userId
// so a batch of 500 inserts triggers ONE sync 5s after the last insert.

const syncTimers = new Map<string, NodeJS.Timeout>();

function debounceNeo4jSync(userId: string): void {
  const key = `sync:${userId}`;

  const existing = syncTimers.get(key);
  if (existing) clearTimeout(existing);

  syncTimers.set(
    key,
    setTimeout(() => {
      syncTimers.delete(key);
      enqueueSync(userId).catch(err =>
        console.error(`${LOG_PREFIX} Neo4j sync enqueue failed:`, err.message),
      );
    }, SYNC_DEBOUNCE_MS),
  );
}

async function enqueueSync(userId: string): Promise<void> {
  try {
    const enqueue = await getEnqueueNeo4jSyncJob();
    await enqueue({
      userId,
      triggerType: 'net_updated',
    });
    console.log(`${LOG_PREFIX} Neo4j sync enqueued for ${userId}`);
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Failed to enqueue Neo4j sync:`, err.message);
  }
}

// ============================================================================
// HOT-SYNC DISPATCHER
// ============================================================================
// Routes each mutation to the appropriate hot-sync function.
// Fire-and-forget — errors logged internally by hot-sync.

async function dispatchHotSync(payload: MutationPayload): Promise<void> {
  const { userId, objectTypeId, mutationType, mutationCount, metadata } = payload;

  try {
    switch (mutationType) {
      case 'object_created':
        await hotObjectCreated(userId, objectTypeId, mutationCount);
        break;

      case 'object_deleted':
        await hotObjectDeleted(userId, objectTypeId, mutationCount);
        break;

      case 'link_created': {
        const sourceTypeId = metadata?.sourceTypeId;
        const targetTypeId = metadata?.targetTypeId;
        const linkTypeName = metadata?.linkTypeName || 'related_to';

        if (sourceTypeId && targetTypeId) {
          // The PG trigger records separate mutations for source and target
          // types, but the hot-sync MERGE is a single operation on the edge
          // between both ObjectType nodes. We only fire it once — for the
          // source type mutation. The target type mutation just triggers
          // warm-path evaluation (via debounce) but not a second hot-sync.
          if (objectTypeId === sourceTypeId) {
            await hotLinkCreated(userId, sourceTypeId, targetTypeId, linkTypeName);
          }
        }
        break;
      }

      case 'link_deleted': {
        const sourceTypeId = metadata?.sourceTypeId;
        const targetTypeId = metadata?.targetTypeId;
        const linkTypeName = metadata?.linkTypeName || 'related_to';

        if (sourceTypeId && targetTypeId) {
          // Same logic as link_created: fire once for source, skip target
          if (objectTypeId === sourceTypeId) {
            await hotLinkDeleted(userId, sourceTypeId, targetTypeId, linkTypeName);
          }
        }
        break;
      }

      // schema_changed, object_type_deleted, link_type_deleted:
      //   These are written to net_mutations by sync-triggers.ts (not by
      //   PG triggers) so they DO arrive here via the notify. However,
      //   sync-triggers.ts already handles their hot-sync directly, so
      //   we only need to handle warm-path for them (done via debounce).
      //   No double hot-sync needed.
      default:
        break;
    }
  } catch (err: any) {
    console.error(
      `${LOG_PREFIX} Hot-sync dispatch failed [${mutationType}]:`,
      err.message,
    );
  }
}

// ============================================================================
// PG LISTENER
// ============================================================================

let pgClient: Client | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let isShuttingDown = false;

function getDatabaseUrl(): string {
  // Prefer non-pooled connection for LISTEN (PgBouncer doesn't support it)
  return (
    process.env.DATABASE_URL_DIRECT ||
    process.env.DATABASE_URL ||
    process.env.SUPABASE_DB_URL ||
    ''
  );
}

async function connect(): Promise<void> {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl) {
    console.warn(`${LOG_PREFIX} No DATABASE_URL — listener disabled`);
    return;
  }

  if (!process.env.NEO4J_URI) {
    console.warn(`${LOG_PREFIX} No NEO4J_URI — listener disabled (no twin to sync)`);
    return;
  }

  try {
    // Parse the connection string to extract components
    const url = new URL(dbUrl);
    const hostname = url.hostname;
    const port = parseInt(url.port || '5432', 10);

    // ── FORCE IPv4 ──
    // Supabase direct connections resolve to IPv6 by default.
    // Railway (and many other hosts) don't support IPv6, causing
    // ENETUNREACH. We resolve the hostname to an IPv4 address
    // BEFORE creating the PG client, then connect to the IP directly.
    const dns = await import('dns');
    const { promises: dnsPromises } = dns;

    let resolvedHost = hostname;
    try {
      // Resolve to IPv4 only (family: 4)
      const { address } = await dnsPromises.lookup(hostname, { family: 4 });
      resolvedHost = address;
      console.log(`${LOG_PREFIX} Resolved ${hostname} → ${address} (IPv4)`);
    } catch (dnsErr: any) {
      // If IPv4 resolution fails, fall back to hostname and hope for the best
      console.warn(`${LOG_PREFIX} IPv4 DNS resolution failed for ${hostname}: ${dnsErr.message} — using hostname`);
    }

    pgClient = new Client({
      host: resolvedHost,
      port,
      database: url.pathname.slice(1) || 'postgres',
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      ssl: {
        rejectUnauthorized: false,
        // SNI: send original hostname so Supabase TLS accepts the connection
        // (required when connecting to an IP instead of hostname)
        servername: hostname,
      },
      connectionTimeoutMillis: 10_000,
    });

    pgClient.on('error', (err) => {
      console.error(`${LOG_PREFIX} PG client error:`, err.message);
      scheduleReconnect();
    });

    pgClient.on('end', () => {
      if (!isShuttingDown) {
        console.warn(`${LOG_PREFIX} PG connection ended unexpectedly — reconnecting`);
        scheduleReconnect();
      }
    });

    await pgClient.connect();
    await pgClient.query(`LISTEN ${CHANNEL}`);

    pgClient.on('notification', (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;

      try {
        const payload: MutationPayload = JSON.parse(msg.payload);

        // 1. Hot-sync: immediate Neo4j counter update (fire-and-forget)
        dispatchHotSync(payload);

        // 2. Sync-path: debounced Neo4j full sync (creates/deletes :Object nodes)
        debounceNeo4jSync(payload.userId);

        // 3. Warm-path: debounced AI enrichment evaluation
        debounceWarmPath(payload.userId, payload.objectTypeId);
      } catch (err: any) {
        console.error(`${LOG_PREFIX} Failed to parse notification:`, err.message);
      }
    });

    console.log(`${LOG_PREFIX} ✅ Listening on channel '${CHANNEL}'`);
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Connection failed:`, err.message);
    scheduleReconnect();
  }
}

function scheduleReconnect(): void {
  if (isShuttingDown || reconnectTimer) return;

  // Clean up old client
  if (pgClient) {
    try { pgClient.end(); } catch {}
    pgClient = null;
  }

  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    console.log(`${LOG_PREFIX} Attempting reconnect...`);
    await connect();
  }, RECONNECT_MS);
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Start the Net Sync Listener.
 * Call once from your worker boot script.
 *
 * Usage:
 *   import { startNetSyncListener } from '@/lib/logger/net-sync-listener';
 *   await startNetSyncListener();
 *
 * The listener uses a single PG connection with LISTEN/NOTIFY.
 * It does NOT poll — zero CPU when idle.
 */
export async function startNetSyncListener(): Promise<void> {
  isShuttingDown = false;
  await connect();
}

/**
 * Stop the listener gracefully.
 * Call during shutdown.
 */
export async function stopNetSyncListener(): Promise<void> {
  isShuttingDown = true;

  // Clear reconnect timer
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  // Clear all warm-path debounce timers
  for (const timer of warmPathTimers.values()) {
    clearTimeout(timer);
  }
  warmPathTimers.clear();

  // Clear all sync debounce timers
  for (const timer of syncTimers.values()) {
    clearTimeout(timer);
  }
  syncTimers.clear();

  // Disconnect PG
  if (pgClient) {
    try {
      await pgClient.query(`UNLISTEN ${CHANNEL}`);
      await pgClient.end();
    } catch {}
    pgClient = null;
  }

  console.log(`${LOG_PREFIX} ⏹ Stopped`);
}

// ============================================================================
// STANDALONE MODE
// ============================================================================
// If this file is executed directly (not imported), start the listener
// and handle graceful shutdown.

const isMainModule =
  typeof require !== 'undefined' && require.main === module;

if (isMainModule) {
  startNetSyncListener().catch(err => {
    console.error(`${LOG_PREFIX} Fatal:`, err);
    process.exit(1);
  });

  const shutdown = () => {
    stopNetSyncListener().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

export default { startNetSyncListener, stopNetSyncListener };