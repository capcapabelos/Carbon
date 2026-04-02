// lib/db/sql-query-pool.ts
/**
 * SQL Query Pool — Dedicated connection pool for interactive SQL queries
 *
 * Separate from workerDb to avoid contention with bulk sync operations.
 * Small pool (max 5), short timeout (30s), read-only by default.
 *
 * Exports:
 *   executeReadOnlyQuery(sql, params) — SELECT only, wrapped in READ ONLY txn
 *   executeWriteQuery(sql, params)    — For future write support on editable datasets
 *
 * @module lib/db/sql-query-pool
 */

import { Pool, QueryResult } from 'pg';

// ============================================================================
// POOL SINGLETON
// ============================================================================

const TIMEOUT_MS = parseInt(process.env.SQL_QUERY_TIMEOUT_MS || '30000', 10);

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    if (!process.env.SUPABASE_DB_URL) {
      throw new Error('SUPABASE_DB_URL not set — SQL query engine unavailable');
    }
    pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: parseInt(process.env.SQL_QUERY_POOL_MAX || '5', 10),
      min: 0,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: true,
      application_name: 'sql-query-engine',
    });
    pool.on('error', (err) => {
      console.error('[SqlQueryPool] Pool error:', err.message);
    });
  }
  return pool;
}

// ============================================================================
// QUERY EXECUTORS
// ============================================================================

/**
 * Execute a read-only SQL query within a READ ONLY transaction.
 * PostgreSQL enforces the read-only constraint at the database level.
 */
export async function executeReadOnlyQuery(
  sql: string,
  params: any[] = [],
): Promise<{ rows: any[]; rowCount: number }> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${TIMEOUT_MS}ms'`);
    const result = await client.query(sql, params);
    await client.query('COMMIT');
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Execute a write query (UPDATE, DELETE, INSERT) for editable datasets.
 * No READ ONLY constraint — caller must verify dataset is editable.
 */
export async function executeWriteQuery(
  sql: string,
  params: any[] = [],
): Promise<{ rows: any[]; rowCount: number }> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '${TIMEOUT_MS}ms'`);
    const result = await client.query(sql, params);
    await client.query('COMMIT');
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
