// lib/db/worker-pool.ts
/**
 * Worker Database Pool v1.1 — Direct Postgres for Workers
 *
 * v1.1: Removed obsolete data_signals helpers (upsertDataSignal,
 *       batchUpsertDataSignals, deleteDataSignalsByPattern).
 *       Data now flows through DatasetWriter → datasets/dataset_rows.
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

  max: parseInt(process.env.WORKER_DB_POOL_MAX || '20', 10),
  min: parseInt(process.env.WORKER_DB_POOL_MIN || '2', 10),

  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  allowExitOnIdle: true,

  statement_timeout: 30_000,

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
// CREDENTIAL HELPERS
// ============================================================================

async function getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT metadata FROM user_credentials WHERE id = $1',
    [credentialId]
  );
  return rows[0]?.metadata || null;
}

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
 * Update credential metadata (atomic merge via jsonb ||).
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

// ============================================================================
// SCHEDULING HELPERS
// ============================================================================

/**
 * Set next_sync_at for scheduler v4.
 *
 * For user_credentials: uses `id` column (single PK).
 * For api_connections: uses `(user_id, service_type)` composite key.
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
// POLLING STATE HELPERS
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
    ]
  );
}

async function getPollingState(
  connectionId: string, tableName: string
): Promise<Record<string, any> | null> {
  const { rows } = await query(
    'SELECT * FROM polling_states WHERE connection_id = $1 AND table_name = $2',
    [connectionId, tableName]
  );
  return rows[0] || null;
}

// ============================================================================
// API CONNECTION HELPERS (Notion, Drive, etc.)
// ============================================================================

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
 * Update api_connection data (atomic merge via jsonb ||).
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

// ============================================================================
// POOL MANAGEMENT
// ============================================================================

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

  // Polling state
  upsertPollingState,
  getPollingState,

  // API connections (Notion, Drive, etc.)
  getApiConnection,
  updateApiConnectionData,

  // Pool management
  healthCheck,
  shutdown,
};

export default workerDb;