// lib/db/worker-pool.ts
/**
 * Worker Database Pool v1.0 — Direct Postgres for Workers
 *
 * WHY THIS EXISTS:
 * supabaseAdmin uses PostgREST (HTTP) which has overhead:
 *   Worker → HTTP → PostgREST → pgBouncer → Postgres → back × 4 hops
 *
 * This pool connects DIRECTLY:
 *   Worker → pgBouncer (transaction mode) → Postgres → back × 2 hops
 *
 * PERFORMANCE DIFFERENCE:
 * ┌──────────────────────────────────────────────────────────┐
 * │ Operation        │ PostgREST (supabaseAdmin) │ Direct pg │
 * │──────────────────│──────────────────────────│───────────│
 * │ Simple SELECT    │ ~15-25ms                 │ ~2-5ms    │
 * │ UPSERT           │ ~20-40ms                 │ ~3-8ms    │
 * │ Batch UPSERT ×10 │ ~200-400ms (10 HTTP)     │ ~10-20ms  │
 * │ Overhead/req     │ HTTP + JSON parse + REST  │ Binary    │
 * └──────────────────────────────────────────────────────────┘
 *
 * AT SCALE:
 * - 40 workers × 8 queries/job × 10 jobs/min = ~3,200 queries/min
 * - PostgREST: 3,200 HTTP requests/min → pgBouncer pressure
 * - Direct:    3,200 pooled queries/min → negligible (pg handles 10K+/s)
 *
 * SUPABASE SETUP:
 * 1. Go to Supabase Dashboard → Settings → Database
 * 2. Copy "Connection string" (the one with pgBouncer port 6543)
 * 3. Set as SUPABASE_DB_URL in your env
 * 4. Format: postgresql://postgres.[ref]:[password]@[host]:6543/postgres
 *
 * NOTE: Port 6543 = pgBouncer (transaction mode, pooled)
 *       Port 5432 = Direct Postgres (limited connections)
 *       ALWAYS use 6543 for workers.
 *
 * MIGRATION STRATEGY:
 * Phase 1: Create pool, add helpers for hot-path operations (this file)
 * Phase 2: Workers use workerDb.* for heavy operations
 * Phase 3: supabaseAdmin only used for non-worker code (API routes, UI)
 *
 * ⚠️  This is NOT a replacement for supabaseAdmin everywhere.
 *     API routes and UI code should continue using supabaseAdmin.
 *     This is ONLY for worker processes that do high-throughput DB ops.
 */

import { Pool, PoolConfig, QueryResult } from 'pg';
import { logger } from '@/lib/logger';

// ============================================================================
// POOL CONFIGURATION
// ============================================================================

const POOL_CONFIG: PoolConfig = {
  connectionString: process.env.SUPABASE_DB_URL,

  // Pool sizing — tuned for worker processes
  // Supabase Pro: ~200 connections total (shared with PostgREST)
  // We take 20 for workers, leaving 180 for PostgREST/UI
  max: parseInt(process.env.WORKER_DB_POOL_MAX || '20', 10),
  min: parseInt(process.env.WORKER_DB_POOL_MIN || '2', 10),

  // Timeouts
  idleTimeoutMillis: 30_000,        // Close idle connections after 30s
  connectionTimeoutMillis: 10_000,   // Fail if can't connect in 10s
  allowExitOnIdle: true,             // Let process exit if pool is idle

  // Statement timeout — prevent runaway queries
  statement_timeout: 30_000,         // 30s max per query

  // pgBouncer compatibility (transaction mode)
  // These are critical for Supabase's pgBouncer on port 6543
  application_name: 'storely-workers',
};

// ============================================================================
// POOL SINGLETON
// ============================================================================

let pool: Pool | null = null;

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
    }, '✅ [WorkerPool] Postgres pool initialized (direct, bypassing PostgREST)');
  }

  return pool;
}

// ============================================================================
// RAW QUERY
// ============================================================================

/**
 * Execute a parameterized SQL query.
 *
 * @example
 * const { rows } = await workerDb.query(
 *   'SELECT id, metadata FROM user_credentials WHERE id = $1',
 *   [credentialId]
 * );
 */
async function query<T extends Record<string, any> = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
  const p = getPool();
  const start = Date.now();

  try {
    const result = await p.query<T>(text, params);
    const duration = Date.now() - start;

    if (duration > 1000) {
      logger.warn({ duration, query: text.substring(0, 100) },
        '⚠️ [WorkerPool] Slow query');
    }

    return result;
  } catch (err: any) {
    logger.error({
      error: err.message,
      query: text.substring(0, 100),
      duration: Date.now() - start,
    }, '❌ [WorkerPool] Query failed');
    throw err;
  }
}

// ============================================================================
// HIGH-LEVEL HELPERS (match the patterns used in BasePollingWorker)
//
// These mirror what supabaseAdmin.from().select/upsert/update do,
// but via direct SQL. Workers can swap gradually.
// ============================================================================

/**
 * Get credential metadata by ID.
 * Replaces: supabaseAdmin.from('user_credentials').select('metadata').eq('id', id).single()
 */
async function getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT metadata FROM user_credentials WHERE id = $1',
    [credentialId]
  );
  return rows[0]?.metadata || null;
}

/**
 * Get credential with encrypted_data for decryption.
 * Replaces: supabaseAdmin.from('user_credentials').select('encrypted_data, metadata')...
 */
async function getCredential(
  credentialId: string, userId: string
): Promise<{ encrypted_data: any; metadata: any } | null> {
  const { rows } = await query(
    'SELECT encrypted_data, metadata FROM user_credentials WHERE id = $1 AND user_id = $2',
    [credentialId, userId]
  );
  return rows[0] || null;
}

/**
 * Update credential metadata (merge, not replace).
 * Replaces: the read-merge-write pattern in BasePollingWorker.updateCredentialMetadata()
 *
 * CRITICAL IMPROVEMENT: Uses jsonb_concat (||) which is atomic.
 * supabaseAdmin required 2 calls (SELECT + UPDATE) with a race window.
 * This does it in 1 atomic operation.
 */
async function updateCredentialMetadata(
  credentialId: string, updates: Record<string, any>
): Promise<void> {
  await query(
    `UPDATE user_credentials
     SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(updates), credentialId]
  );
}

/**
 * Set next_sync_at for scheduler v4.
 *
 * For user_credentials: uses `id` column (single PK).
 * For api_connections: uses `(user_id, service_type)` composite key (no `id` column).
 */
async function setNextSyncAt(
  table: 'user_credentials' | 'api_connections',
  idOrUserId: string,
  nextSyncAt: Date,
  serviceType?: string
): Promise<void> {
  if (table === 'user_credentials') {
    await query(
      `UPDATE user_credentials SET next_sync_at = $1, updated_at = NOW() WHERE id = $2`,
      [nextSyncAt.toISOString(), idOrUserId]
    );
  } else {
    // api_connections has no `id` — keyed by (user_id, service_type)
    if (!serviceType) {
      throw new Error('setNextSyncAt for api_connections requires serviceType');
    }
    await query(
      `UPDATE api_connections SET next_sync_at = $1, updated_at = NOW()
       WHERE user_id = $2 AND service_type = $3 AND connection_status = 'connected'`,
      [nextSyncAt.toISOString(), idOrUserId, serviceType]
    );
  }
}

/**
 * Upsert a data_signal row.
 * Replaces: supabaseAdmin.from('data_signals').upsert({...}, { onConflict: '...' })
 *
 * CRITICAL IMPROVEMENT: Single INSERT ... ON CONFLICT instead of
 * Supabase's POST which does the upsert but with HTTP overhead.
 */
async function upsertDataSignal(signal: {
  user_id: string;
  source_table: string;
  source_id: string;
  category: string;
  richness_score: number;
  summary: string;
  raw_intent: string;
  entities: Record<string, any>;
  extraction_confidence: number;
  raw_content: string;
  status: string;
  metadata: Record<string, any>;
}): Promise<void> {
  await query(
    `INSERT INTO data_signals (
       user_id, source_table, source_id, category, richness_score,
       summary, raw_intent, entities, extraction_confidence,
       raw_content, status, metadata
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (user_id, source_table, source_id) DO UPDATE SET
       category = EXCLUDED.category,
       richness_score = EXCLUDED.richness_score,
       summary = EXCLUDED.summary,
       raw_intent = EXCLUDED.raw_intent,
       entities = EXCLUDED.entities,
       extraction_confidence = EXCLUDED.extraction_confidence,
       raw_content = EXCLUDED.raw_content,
       status = EXCLUDED.status,
       metadata = EXCLUDED.metadata,
       updated_at = NOW()`,
    [
      signal.user_id, signal.source_table, signal.source_id,
      signal.category, signal.richness_score, signal.summary,
      signal.raw_intent, JSON.stringify(signal.entities),
      signal.extraction_confidence, signal.raw_content,
      signal.status, JSON.stringify(signal.metadata),
    ]
  );
}

/**
 * Batch upsert data_signals — much faster than N individual upserts.
 * Uses a single multi-row INSERT ... ON CONFLICT.
 *
 * At 20 tables per sync: 1 query instead of 20 HTTP requests.
 */
async function batchUpsertDataSignals(signals: Array<{
  user_id: string;
  source_table: string;
  source_id: string;
  category: string;
  richness_score: number;
  summary: string;
  raw_intent: string;
  entities: Record<string, any>;
  extraction_confidence: number;
  raw_content: string;
  status: string;
  metadata: Record<string, any>;
}>): Promise<void> {
  if (signals.length === 0) return;

  // Build multi-row VALUES clause
  const values: any[] = [];
  const placeholders: string[] = [];

  for (let i = 0; i < signals.length; i++) {
    const s = signals[i];
    const offset = i * 12;
    placeholders.push(
      `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}, $${offset + 11}, $${offset + 12})`
    );
    values.push(
      s.user_id, s.source_table, s.source_id, s.category, s.richness_score,
      s.summary, s.raw_intent, JSON.stringify(s.entities),
      s.extraction_confidence, s.raw_content, s.status, JSON.stringify(s.metadata)
    );
  }

  await query(
    `INSERT INTO data_signals (
       user_id, source_table, source_id, category, richness_score,
       summary, raw_intent, entities, extraction_confidence,
       raw_content, status, metadata
     ) VALUES ${placeholders.join(', ')}
     ON CONFLICT (user_id, source_table, source_id) DO UPDATE SET
       category = EXCLUDED.category,
       richness_score = EXCLUDED.richness_score,
       summary = EXCLUDED.summary,
       raw_intent = EXCLUDED.raw_intent,
       entities = EXCLUDED.entities,
       extraction_confidence = EXCLUDED.extraction_confidence,
       raw_content = EXCLUDED.raw_content,
       status = EXCLUDED.status,
       metadata = EXCLUDED.metadata,
       updated_at = NOW()`,
    values
  );
}

/**
 * Upsert polling_states row.
 * Replaces: supabaseAdmin.from('polling_states').upsert({...})
 */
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
    ]
  );
}

/**
 * Get polling state for a table.
 * Replaces: supabaseAdmin.from('polling_states').select('*').eq(...).single()
 */
async function getPollingState(
  connectionId: string, tableName: string
): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT * FROM polling_states WHERE connection_id = $1 AND table_name = $2',
    [connectionId, tableName]
  );
  return rows[0] || null;
}

/**
 * Get api_connection for standalone workers (Notion, Drive).
 * Replaces: supabaseAdmin.from('api_connections').select(...).eq(...).single()
 */
async function getApiConnection(
  userId: string, serviceType: string
): Promise<Record<string, any> | null> {
  const { rows } = await query(
    `SELECT user_id, service_type, access_token, refresh_token, expires_at,
            workspace_id, workspace_name, data, connection_status, integration_id
     FROM api_connections
     WHERE user_id = $1 AND service_type = $2 AND connection_status = 'connected'`,
    [userId, serviceType]
  );
  return rows[0] || null;
}

/**
 * Update api_connection data (merge).
 * Replaces: the read-merge-write in Notion/Drive workers.
 *
 * ATOMIC: Uses jsonb || instead of SELECT + merge in JS + UPDATE.
 */
async function updateApiConnectionData(
  userId: string, serviceType: string, updates: Record<string, any>
): Promise<void> {
  await query(
    `UPDATE api_connections
     SET data = COALESCE(data, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE user_id = $2 AND service_type = $3 AND connection_status = 'connected'`,
    [JSON.stringify(updates), userId, serviceType]
  );
}

/**
 * Delete data_signals by source_id pattern.
 * Replaces: the batched delete loop in handleCleanup.
 *
 * Single query instead of SELECT ids + batch DELETE in loop.
 */
async function deleteDataSignalsByPattern(
  userId: string, sourceIdPattern: string
): Promise<number> {
  const result = await query(
    'DELETE FROM data_signals WHERE user_id = $1 AND source_id LIKE $2',
    [userId, sourceIdPattern]
  );
  return result.rowCount || 0;
}

// ============================================================================
// SCHEDULER v4 HELPERS
// ============================================================================

/**
 * Get due credentials for scheduler tick.
 * Replaces: the scheduler's Supabase query.
 */
async function getDueCredentials(limit: number): Promise<Array<{
  id: string; user_id: string; service_type: string;
}>> {
  const { rows } = await query(
    `SELECT id, user_id, service_type
     FROM user_credentials
     WHERE next_sync_at <= NOW() AND next_sync_at IS NOT NULL
     ORDER BY next_sync_at ASC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

/**
 * Get due api_connections for scheduler tick.
 */
async function getDueConnections(limit: number): Promise<Array<{
  user_id: string; service_type: string;
}>> {
  const { rows } = await query(
    `SELECT user_id, service_type
     FROM api_connections
     WHERE next_sync_at <= NOW() AND next_sync_at IS NOT NULL
       AND connection_status = 'connected'
     ORDER BY next_sync_at ASC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

// ============================================================================
// POOL MANAGEMENT
// ============================================================================

/**
 * Health check — verify pool is alive.
 */
async function healthCheck(): Promise<{ alive: boolean; totalCount: number; idleCount: number; waitingCount: number }> {
  const p = getPool();
  try {
    await query('SELECT 1');
    return {
      alive: true,
      totalCount: p.totalCount,
      idleCount: p.idleCount,
      waitingCount: p.waitingCount,
    };
  } catch {
    return { alive: false, totalCount: 0, idleCount: 0, waitingCount: 0 };
  }
}

/**
 * Graceful shutdown — drain pool.
 */
async function shutdown(): Promise<void> {
  if (pool) {
    logger.info('[WorkerPool] Draining connections...');
    await pool.end();
    pool = null;
    logger.info('✅ [WorkerPool] Pool closed');
  }
}

// ============================================================================
// EXPORT
// ============================================================================

export const workerDb = {
  // Raw
  query,

  // Credentials
  getCredential,
  getCredentialMetadata,
  updateCredentialMetadata,

  // Scheduling
  setNextSyncAt,
  getDueCredentials,
  getDueConnections,

  // Data signals
  upsertDataSignal,
  batchUpsertDataSignals,
  deleteDataSignalsByPattern,

  // Polling state
  upsertPollingState,
  getPollingState,

  // API connections (Notion, Drive)
  getApiConnection,
  updateApiConnectionData,

  // Pool management
  healthCheck,
  shutdown,
};

export default workerDb;