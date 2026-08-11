// lib/db/worker-pool.ts
/**
 * Worker Database Pool v2.0 — SCALABLE DIRECT POSTGRES
 *
 * v2.0 CHANGES (from v1.1):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - Hardcoded max: 20 → configurable via WORKER_DB_POOL_MAX (default 30)
 *   - Hardcoded statement_timeout: 30s → tiered: default 60s, configurable
 *   - Hardcoded connectionTimeoutMillis: 10s → 15s default, configurable
 *   - Slow query warning at 1000ms but no backpressure
 *     → backpressure logging with pool saturation warnings
 *
 * ADDED:
 *   - All pool settings configurable via env vars
 *   - Pool saturation monitoring: warns when waitingCount > 0
 *   - Extended timeout for batch operations via queryWithTimeout()
 *   - Read replica readiness: SUPABASE_DB_READ_URL env var
 *     When set, read-heavy operations can use the read pool
 *   - Pool stats exposed for monitoring
 *
 * UNCHANGED:
 *   - Public API: workerDb.query(), all helper methods
 *   - Helper signatures (getCredential, getCredentialMetadata, etc.)
 *   - Singleton pattern
 *
 * BOTTLENECKS RESOLVED:
 *   B73 — max: 20 → default 30, configurable up to 100
 *   B74 — statement_timeout: 30s → default 60s, configurable
 *   B75 — connectionTimeoutMillis: 10s → 15s, configurable
 *   B76 — Single connection string → read replica readiness
 *   B77 — No backpressure → pool saturation monitoring + warnings
 *   B78 — (DatasetWriter v3.0 already uses workerDb instead of supabaseAdmin)
 *
 * ENV VARS:
 *   SUPABASE_DB_URL           — primary connection (required)
 *   SUPABASE_DB_READ_URL      — read replica (optional, future)
 *   WORKER_DB_POOL_MAX        — max connections (default: 30)
 *   WORKER_DB_POOL_MIN        — min connections (default: 2)
 *   WORKER_DB_TIMEOUT_MS      — statement timeout (default: 60000)
 *   WORKER_DB_CONN_TIMEOUT_MS — connection acquisition timeout (default: 15000)
 *   WORKER_DB_IDLE_TIMEOUT_MS — idle connection timeout (default: 30000)
 *
 * @module lib/db/worker-pool
 */

import { Pool, PoolClient, PoolConfig, QueryResult } from 'pg';
import { logger } from '@/lib/logger';

// ============================================================================
// POOL CONFIGURATION — Fully configurable
// ============================================================================

const POOL_CONFIG: PoolConfig = {
  connectionString: process.env.SUPABASE_DB_URL,

  max: parseInt(process.env.WORKER_DB_POOL_MAX || '30', 10),
  min: parseInt(process.env.WORKER_DB_POOL_MIN || '2', 10),

  idleTimeoutMillis: parseInt(process.env.WORKER_DB_IDLE_TIMEOUT_MS || '30000', 10),
  connectionTimeoutMillis: parseInt(process.env.WORKER_DB_CONN_TIMEOUT_MS || '15000', 10),
  allowExitOnIdle: true,

  statement_timeout: parseInt(process.env.WORKER_DB_TIMEOUT_MS || '60000', 10),

  application_name: 'node-workers',
};

// ============================================================================
// SLOW QUERY + BACKPRESSURE CONFIG
// ============================================================================

const MONITORING = {
  /** Queries slower than this get a warning log */
  SLOW_QUERY_THRESHOLD_MS: 2_000,

  /** Log pool saturation stats every N queries when pool is under pressure */
  SATURATION_LOG_INTERVAL: 50,

  /** Consider pool "under pressure" when waiting count exceeds this */
  PRESSURE_THRESHOLD: 2,
};

let queryCounter = 0;

// ============================================================================
// POOL SINGLETONS
// ============================================================================

let pool: Pool | null = null;
let readPool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    if (!process.env.SUPABASE_DB_URL) {
      throw new Error(
        '❌ SUPABASE_DB_URL not set. Get it from Supabase Dashboard → Settings → Database → Connection string (port 6543)'
      );
    }

    pool = new Pool(POOL_CONFIG);

    pool.on('error', (err) => {
      logger.error({ error: err.message }, '❌ [WorkerPool] Unexpected pool error');
    });

    pool.on('connect', () => {
      logger.debug('[WorkerPool] New connection established');
    });

    logger.info({
      max: POOL_CONFIG.max,
      min: POOL_CONFIG.min,
      statementTimeout: POOL_CONFIG.statement_timeout,
      connectionTimeout: POOL_CONFIG.connectionTimeoutMillis,
    }, '✅ [WorkerPool] Postgres pool initialized (v2.0)');
  }

  return pool;
}

/**
 * Get read replica pool (if configured).
 * Falls back to primary pool if SUPABASE_DB_READ_URL is not set.
 */
function getReadPool(): Pool {
  if (!process.env.SUPABASE_DB_READ_URL) {
    return getPool(); // Fallback to primary
  }

  if (!readPool) {
    readPool = new Pool({
      ...POOL_CONFIG,
      connectionString: process.env.SUPABASE_DB_READ_URL,
      application_name: 'node-workers-read',
    });

    readPool.on('error', (err) => {
      logger.error({ error: err.message }, '❌ [WorkerPool] Read replica pool error');
    });

    logger.info('✅ [WorkerPool] Read replica pool initialized');
  }

  return readPool;
}

// ============================================================================
// RAW QUERY — with backpressure monitoring
// ============================================================================

async function query<T extends Record<string, any> = any>(
  text: string, params?: any[],
): Promise<QueryResult<T>> {
  const p = getPool();
  const start = Date.now();
  queryCounter++;

  // ── Backpressure monitoring ──
  if (queryCounter % MONITORING.SATURATION_LOG_INTERVAL === 0 || p.waitingCount > MONITORING.PRESSURE_THRESHOLD) {
    if (p.waitingCount > 0) {
      logger.warn({
        totalCount: p.totalCount,
        idleCount: p.idleCount,
        waitingCount: p.waitingCount,
        max: POOL_CONFIG.max,
      }, `⚠️ [WorkerPool] Pool pressure: ${p.waitingCount} queries waiting (${p.idleCount}/${p.totalCount} idle)`);
    }
  }

  try {
    const result = await p.query<T>(text, params);
    const duration = Date.now() - start;

    if (duration > MONITORING.SLOW_QUERY_THRESHOLD_MS) {
      logger.warn({ duration, query: text.substring(0, 150), waitingCount: p.waitingCount },
        `⚠️ [WorkerPool] Slow query (${duration}ms)`);
    }

    return result;
  } catch (err: any) {
    const duration = Date.now() - start;
    logger.error({
      error: err.message,
      query: text.substring(0, 150),
      duration,
      poolStats: { total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount },
    }, '❌ [WorkerPool] Query failed');
    throw err;
  }
}

/**
 * Execute a query with a custom statement timeout.
 * Useful for batch operations that may take longer than the default.
 * The timeout is set per-transaction and doesn't affect other queries.
 */
async function queryWithTimeout<T extends Record<string, any> = any>(
  text: string, params: any[], timeoutMs: number,
): Promise<QueryResult<T>> {
  const p = getPool();
  const client = await p.connect();
  try {
    await client.query(`SET statement_timeout = ${timeoutMs}`);
    const result = await client.query<T>(text, params);
    await client.query(`RESET statement_timeout`);
    return result;
  } finally {
    client.release();
  }
}

/**
 * Run an arbitrary function with a checked-out pg client.
 *
 * Use this when you need access to the raw pg `PoolClient` for:
 *   • Multi-statement transactions (BEGIN / COMMIT / ROLLBACK on a single conn)
 *   • COPY FROM STDIN / COPY TO STDOUT via pg-copy-streams (the Submittable
 *     query interface needs a real client, not a pool)
 *   • LISTEN/NOTIFY (the listener must hold the connection)
 *   • Temporary tables that should outlive a single query but die with the txn
 *
 * The client is ALWAYS released back to the pool — even if `fn` throws —
 * so callers cannot accidentally leak connections. The pool detects bad
 * client state and quarantines the connection on release if needed.
 *
 * Example:
 *   const result = await workerDb.withClient(async (client) => {
 *     await client.query('BEGIN');
 *     try {
 *       const stream = client.query(copyFrom('COPY t FROM STDIN'));
 *       // ... stream rows
 *       await client.query('COMMIT');
 *       return { rows: ... };
 *     } catch (err) {
 *       await client.query('ROLLBACK').catch(() => {});
 *       throw err;
 *     }
 *   });
 */
async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const p = getPool();
  const client = await p.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/**
 * Execute a read query on the read replica (if available).
 * Falls back to primary pool if no replica configured.
 */
async function readQuery<T extends Record<string, any> = any>(
  text: string, params?: any[],
): Promise<QueryResult<T>> {
  const p = getReadPool();
  return p.query<T>(text, params);
}

// ============================================================================
// CREDENTIAL HELPERS (unchanged)
// ============================================================================

async function getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT metadata FROM user_credentials WHERE id = $1',
    [credentialId],
  );
  return rows[0]?.metadata || null;
}

async function getCredential(
  credentialId: string, userId: string,
): Promise<{ encrypted_data: any; metadata: any } | null> {
  const { rows } = await query(
    'SELECT encrypted_data, metadata FROM user_credentials WHERE id = $1 AND created_by = $2',
    [credentialId, userId],
  );
  return rows[0] || null;
}

async function updateCredentialMetadata(
  credentialId: string, updates: Record<string, any>,
): Promise<void> {
  await query(
    `UPDATE user_credentials
     SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(updates), credentialId],
  );
}

// ============================================================================
// SYNC FILE HELPERS
//
// A "sync" is a row in `file_items` with kind='sync' — no project wrapper,
// `parent_id` (nullable — null = workspace root) is the only location
// pointer. There is no `source_id` column either: the credential pointer
// lives inside the jsonb metaobject as `metadata.credentialId`. Its
// `metadata` jsonb holds the entire sync configuration:
//   {
//     credentialId, sourceFileId, service,
//     selectedTables: [...],
//     syncConfig: { tableName: { rowLimit, ... } },
//     outputFolder: { folderId, folderPath },
//     scheduleStatus, lastFullSync, lastIncrementalSync,
//     adaptiveIntervalMinutes, syncStreak, lastSyncStats, ...
//   }
//
// The polling worker reads `selectedTables`, `syncConfig`, and `outputFolder`
// from here (instead of from credential metadata) and writes back per-sync
// state (lastFullSync, etc.) here as well. The credential is only consulted
// for `tables` discovery cache and the encrypted credentials themselves.
//
// See supabase/migrations/20261272_file_items.sql (table) and
// 20261273_file_items_sources.sql (kind CHECK extended to 'source'/'sync' +
// the metadata->>'credentialId' partial index).
// ============================================================================

interface SyncFileRow {
  id: string;
  user_id: string;
  parent_id: string | null;
  metadata: Record<string, any>;
}

async function getSyncFile(syncFileId: string): Promise<SyncFileRow | null> {
  // NOTE: the source-of-truth column is `created_by` (renamed from user_id
  // by the workspaces migration). We alias it back to `user_id` in the
  // result shape so downstream consumers keep their existing types.
  const { rows } = await query<SyncFileRow>(
    `SELECT id, created_by AS user_id, parent_id, metadata
     FROM file_items
     WHERE id = $1
       AND kind = 'sync'
       AND trash_status = 'active'`,
    [syncFileId],
  );
  return rows[0] || null;
}

/**
 * Find all active sync files for a credential.
 * Used by the scheduler to enqueue one job per sync when a credential is due.
 * `credentialId` is a jsonb metaobject key now, not a column — filtered via
 * the ->> arrow operator (backed by the partial expression index).
 */
async function getSyncFilesByCredential(credentialId: string): Promise<SyncFileRow[]> {
  const { rows } = await query<SyncFileRow>(
    `SELECT id, created_by AS user_id, parent_id, metadata
     FROM file_items
     WHERE metadata->>'credentialId' = $1
       AND kind = 'sync'
       AND trash_status = 'active'
     ORDER BY created_at ASC`,
    [credentialId],
  );
  return rows;
}

/**
 * Merge updates into a sync file's metadata jsonb.
 * Uses jsonb concat (||) so callers don't need to fetch-modify-write.
 */
async function updateSyncFileMetadata(
  syncFileId: string, updates: Record<string, any>,
): Promise<void> {
  await query(
    `UPDATE file_items
     SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE id = $2
       AND kind = 'sync'`,
    [JSON.stringify(updates), syncFileId],
  );
}

// ============================================================================
// PER-SYNC SCHEDULING — Camino Z (Capa 2)
//
// The polling scheduler used to be credential-centric: it watched
// `user_credentials.next_sync_at` and fanned out one job per sync file
// belonging to a due credential. That coupled all syncs of a credential
// to the same cadence.
//
// Per-sync scheduling moves the trigger to the sync file itself. We store
// `metadata.schedule.enabled` and `metadata.nextSyncAt` on each sync file
// (written by /api/syncs/[id]/schedule) and the scheduler watches those
// jsonb keys directly. This is intentionally schemaless — adding a real
// `next_sync_at` column would be cleaner long-term but would require a
// migration we don't need yet at our scale.
//
// Indexing note: at very large fleet sizes, add a partial expression
// index to keep the WHERE clause fast:
//
//   CREATE INDEX idx_sync_files_due ON file_items
//     ((metadata->>'nextSyncAt'))
//     WHERE kind = 'sync' AND trash_status = 'active';
//
// Until then, the scheduler runs every 5 min over a few thousand sync
// files at most — a sequential scan is fine.
// ============================================================================

interface DueSyncFileRow {
  id: string;
  user_id: string;
  source_id: string;       // credential id — read from metadata.credentialId (metaobject), no source_id column
  service_type: string;    // joined from user_credentials
  metadata: Record<string, any>;
}

/**
 * Find sync files whose schedule is enabled and whose `nextSyncAt` has passed.
 * Joined against `user_credentials` so the scheduler knows which queue to
 * enqueue into without a second round-trip.
 *
 * Ordered by `nextSyncAt` ascending so the oldest backlog gets processed first
 * — important when the scheduler has been down for a while.
 */
async function getDueSyncFiles(limit: number): Promise<DueSyncFileRow[]> {
  // NOTE: metadata->>'credentialId' is TEXT (jsonb, can hold credential ids,
  // api connection keys, OAuth resource ids, etc.) while user_credentials.id
  // is UUID. Postgres won't auto-coerce across those types, so the JOIN needs
  // an explicit cast. We cast TEXT → UUID rather than the other way around
  // because UUID is the stricter type — if a non-UUID credentialId slips in,
  // the cast errors loudly instead of silently dropping rows. Bad rows are
  // filtered upstream by `fi.kind = 'sync'` so the cast only sees credential
  // ids in practice. Aliased back to `source_id` in the SELECT list so
  // downstream consumers (polling-scheduler.ts) keep reading the same field
  // name they always have — only where the id comes FROM changed.
  const { rows } = await query<DueSyncFileRow>(
    `SELECT fi.id,
            fi.created_by AS user_id,
            fi.metadata->>'credentialId' AS source_id,
            uc.service_type,
            fi.metadata
     FROM file_items fi
     JOIN user_credentials uc ON uc.id = (fi.metadata->>'credentialId')::uuid
     WHERE fi.kind = 'sync'
       AND fi.trash_status = 'active'
       AND COALESCE((fi.metadata->'schedule'->>'enabled')::boolean, false) = true
       AND (fi.metadata->>'nextSyncAt') IS NOT NULL
       AND (fi.metadata->>'nextSyncAt')::timestamptz <= NOW()
     ORDER BY (fi.metadata->>'nextSyncAt')::timestamptz ASC
     LIMIT $1`,
    [limit],
  );
  return rows;
}

/**
 * Bump (or clear) the `nextSyncAt` jsonb key on a sync file.
 *
 * Pass `null` to clear (e.g. when the schedule was disabled by the user) —
 * a cleared `nextSyncAt` makes the sync invisible to `getDueSyncFiles` but
 * keeps the schedule config intact so the UI can re-render it.
 *
 * Uses jsonb_set so we don't need to fetch the row first; the patch is atomic
 * and preserves every other key (selectedTables, syncConfig, lastFullSync, ...).
 */
async function setSyncFileNextSyncAt(
  syncFileId: string,
  nextSyncAt: Date | null,
): Promise<void> {
  if (nextSyncAt === null) {
    await query(
      `UPDATE file_items
       SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{nextSyncAt}', 'null'::jsonb, true),
           updated_at = NOW()
       WHERE id = $1
         AND kind = 'sync'`,
      [syncFileId],
    );
    return;
  }
  await query(
    `UPDATE file_items
     SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{nextSyncAt}', to_jsonb($1::text), true),
         updated_at = NOW()
     WHERE id = $2
       AND kind = 'sync'`,
    [nextSyncAt.toISOString(), syncFileId],
  );
}

// ============================================================================
// SCHEDULING HELPERS (unchanged)
// ============================================================================

async function setNextSyncAt(
  table: 'user_credentials' | 'api_connections',
  idOrUserId: string,
  nextSyncAt: Date,
  serviceType?: string,
): Promise<void> {
  if (table === 'user_credentials') {
    await query(
      `UPDATE user_credentials SET next_sync_at = $1, updated_at = NOW() WHERE id = $2`,
      [nextSyncAt.toISOString(), idOrUserId],
    );
  } else {
    if (!serviceType) throw new Error('setNextSyncAt for api_connections requires serviceType');
    await query(
      `UPDATE api_connections SET next_sync_at = $1, updated_at = NOW()
       WHERE created_by = $2 AND service_type = $3 AND connection_status = 'connected'`,
      [nextSyncAt.toISOString(), idOrUserId, serviceType],
    );
  }
}

async function getDueCredentials(limit: number): Promise<Array<{
  id: string; user_id: string; service_type: string;
}>> {
  const { rows } = await query(
    `SELECT id, created_by AS user_id, service_type
     FROM user_credentials
     WHERE next_sync_at <= NOW() AND next_sync_at IS NOT NULL
     ORDER BY next_sync_at ASC LIMIT $1`,
    [limit],
  );
  return rows;
}

async function getDueConnections(limit: number): Promise<Array<{
  user_id: string; service_type: string;
}>> {
  const { rows } = await query(
    `SELECT created_by AS user_id, service_type
     FROM api_connections
     WHERE next_sync_at <= NOW() AND next_sync_at IS NOT NULL
       AND connection_status = 'connected'
     ORDER BY next_sync_at ASC LIMIT $1`,
    [limit],
  );
  return rows;
}

// ============================================================================
// POLLING STATE HELPERS (unchanged)
// ============================================================================

async function upsertPollingState(state: {
  connection_id: string;
  table_name: string;
  last_poll_at?: string;
  last_value?: string | null;
  strategy?: string;
  rows_processed?: number;
  status?: string;
  error_message?: string;
}): Promise<void> {
  await query(
    `INSERT INTO polling_states (
       connection_id, table_name, last_poll_at, last_value,
       strategy, rows_processed, status, error_message, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
     ON CONFLICT (connection_id, table_name) DO UPDATE SET
       last_poll_at = EXCLUDED.last_poll_at,
       last_value = EXCLUDED.last_value,
       strategy = EXCLUDED.strategy,
       rows_processed = EXCLUDED.rows_processed,
       status = EXCLUDED.status,
       error_message = EXCLUDED.error_message,
       updated_at = NOW()`,
    [
      state.connection_id, state.table_name,
      state.last_poll_at || new Date().toISOString(),
      state.last_value ?? null, state.strategy ?? null,
      state.rows_processed ?? null, state.status || 'active',
      state.error_message ?? null,
    ],
  );
}

async function getPollingState(
  connectionId: string, tableName: string,
): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT * FROM polling_states WHERE connection_id = $1 AND table_name = $2',
    [connectionId, tableName],
  );
  return rows[0] || null;
}

/**
 * Sub-fase B — Clears the checkpoint for one (connection_id, table_name).
 *
 * Called by handleFullSync / handleIncrementalSync after a successful sync
 * to reset the cursor so the NEXT run starts from scratch (full_sync) or
 * from the new lastSync anchor (incremental_sync). Without this, a clean
 * sync would still try to "resume" from a stale cursor.
 *
 * `connection_id` here is the syncFileId in the new model — see the
 * checkpoint write call sites in base-polling-worker for the convention.
 * Coexists with legacy rows where `connection_id = credentialId` (from
 * handleInitialLoad / handleIncrementalPoll), there's no schema conflict.
 */
async function clearPollingState(
  connectionId: string, tableName: string,
): Promise<void> {
  await query(
    'DELETE FROM polling_states WHERE connection_id = $1 AND table_name = $2',
    [connectionId, tableName],
  );
}

// ============================================================================
// API CONNECTION HELPERS (unchanged)
// ============================================================================

async function getApiConnection(
  userId: string, serviceType: string,
): Promise<Record<string, any> | null> {
  // `workspace_id` / `workspace_name` here are the EXTERNAL service's
  // workspace (e.g. Slack team id, Notion workspace). They predate our
  // internal multi-tenant model, hence the name collision with the new
  // tenant-scoping column. We select both — the tenant `workspace_id`
  // is the uuid one, the service's is free-form text.
  const { rows } = await query(
    `SELECT created_by AS user_id, service_type, access_token, refresh_token, expires_at,
            workspace_id, workspace_name, data, connection_status, integration_id
     FROM api_connections
     WHERE created_by = $1 AND service_type = $2 AND connection_status = 'connected'`,
    [userId, serviceType],
  );
  return rows[0] || null;
}

async function updateApiConnectionData(
  userId: string, serviceType: string, updates: Record<string, any>,
): Promise<void> {
  await query(
    `UPDATE api_connections
     SET data = COALESCE(data, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE created_by = $2 AND service_type = $3 AND connection_status = 'connected'`,
    [JSON.stringify(updates), userId, serviceType],
  );
}

// ============================================================================
// POOL MANAGEMENT
// ============================================================================

async function healthCheck(): Promise<{
  alive: boolean;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  maxConnections: number;
}> {
  const p = getPool();
  try {
    await query('SELECT 1');
    return {
      alive: true,
      totalCount: p.totalCount,
      idleCount: p.idleCount,
      waitingCount: p.waitingCount,
      maxConnections: POOL_CONFIG.max as number,
    };
  } catch {
    return { alive: false, totalCount: 0, idleCount: 0, waitingCount: 0, maxConnections: POOL_CONFIG.max as number };
  }
}

/**
 * Get current pool statistics for monitoring dashboards.
 */
function getPoolStats(): {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  maxConnections: number;
  statementTimeoutMs: number;
} {
  const p = pool || { totalCount: 0, idleCount: 0, waitingCount: 0 };
  return {
    totalCount: p.totalCount,
    idleCount: p.idleCount,
    waitingCount: p.waitingCount,
    maxConnections: POOL_CONFIG.max as number,
    statementTimeoutMs: POOL_CONFIG.statement_timeout as number,
  };
}

async function shutdown(): Promise<void> {
  const pools = [
    { name: 'primary', ref: pool },
    { name: 'read', ref: readPool },
  ];

  for (const { name, ref } of pools) {
    if (ref) {
      logger.info(`[WorkerPool] Draining ${name} pool...`);
      await ref.end();
    }
  }

  pool = null;
  readPool = null;
  logger.info('✅ [WorkerPool] All pools closed');
}

// ============================================================================
// EXPORT
// ============================================================================

export const workerDb = {
  // Raw queries
  query,
  queryWithTimeout,
  readQuery,
  withClient,

  // Credentials
  getCredential,
  getCredentialMetadata,
  updateCredentialMetadata,

  // Sync files (project_files type='sync') — Camino Z
  getSyncFile,
  getSyncFilesByCredential,
  updateSyncFileMetadata,
  getDueSyncFiles,
  setSyncFileNextSyncAt,

  // Scheduling
  setNextSyncAt,
  getDueCredentials,
  getDueConnections,

  // Polling state
  upsertPollingState,
  getPollingState,
  clearPollingState,

  // API connections
  getApiConnection,
  updateApiConnectionData,

  // Pool management
  healthCheck,
  getPoolStats,
  shutdown,
};

export type { SyncFileRow };

export default workerDb;
