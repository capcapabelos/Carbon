// lib/workers/cdc/mysql-connection.ts
// MySQL connection helpers for the CDC engine. Reuses the table-export MySQL
// writer pattern (mysql2/promise, ssl only when the credential asks for it). Two
// shapes off one credential: a mysql2 pool for queries (SHOW MASTER STATUS,
// prerequisite checks, the snapshot SELECT) and a plain connection config handed
// to ZongJi (the binlog replication client) for the live tail.

import { CdcSyncError } from './errors';
import type { SourceCreds } from './connection';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Mysql2 = any;

let mysql2Ns: Mysql2 = null;
async function driver(): Promise<Mysql2> {
  if (mysql2Ns) return mysql2Ns;
  try { mysql2Ns = await import('mysql2/promise'); }
  catch { throw new CdcSyncError('connection_failed', 'MySQL driver (mysql2) is not available'); }
  return mysql2Ns;
}

// mysql2 forces TLS the moment `ssl` is set, so only set it when the credential
// asks for it (most dev MySQLs have none) — matches the table-export writer.
function sslOption(creds: SourceCreds): Record<string, unknown> {
  if (!creds.ssl) return {};
  return { ssl: typeof creds.ssl === 'object' ? creds.ssl : { rejectUnauthorized: false } };
}

export interface MysqlConn {
  pool: Mysql2;
  /** rows of a query (mysql2 returns [rows, fields]). */
  query: (sql: string, params?: any[]) => Promise<any[]>;
  close: () => Promise<void>;
}

export async function createMysqlConn(creds: SourceCreds): Promise<MysqlConn> {
  const mysql = await driver();
  const pool = mysql.createPool({
    host: creds.host,
    port: creds.port ? Number(creds.port) : 3306,
    user: creds.user || (creds as any).username,
    password: creds.password,
    database: creds.database,
    connectTimeout: 15_000,
    connectionLimit: 4,
    waitForConnections: true,
    ...sslOption(creds),
  });
  try {
    const c = await pool.getConnection();
    try { await c.query('SELECT 1'); } finally { c.release(); }
  } catch (e: any) {
    try { await pool.end(); } catch { /* ignore */ }
    throw new CdcSyncError('connection_failed', `Could not connect to the MySQL source: ${e?.message ?? e}`);
  }
  return {
    pool,
    query: async (sql: string, params: any[] = []) => { const [rows] = await pool.query(sql, params); return rows as any[]; },
    close: async () => { try { await pool.end(); } catch { /* ignore */ } },
  };
}

/** Plain mysql2 connection config for ZongJi (the binlog client opens its own
 *  replication connection — no database, no pool). */
export function binlogConnectionConfig(creds: SourceCreds): Record<string, unknown> {
  return {
    host: creds.host,
    port: creds.port ? Number(creds.port) : 3306,
    user: creds.user || (creds as any).username,
    password: creds.password,
    ...sslOption(creds),
  };
}

/** A deterministic, per-sync replica server_id in [1000, 2^31). MySQL requires a
 *  unique server_id per replication client; deriving it from the sync id keeps it
 *  stable across reconnects and distinct across syncs. The manager's single-leader
 *  election guarantees only one connection uses it at a time. */
export function mysqlServerId(syncId: string): number {
  const hex = syncId.replace(/-/g, '').slice(0, 8) || '1';
  const n = parseInt(hex, 16) || 1;
  return 1000 + (n % 2_000_000_000);
}

export function mysqlQuoteIdent(name: string): string {
  return '`' + String(name).replace(/`/g, '``') + '`';
}

export function mysqlQuoteRelation(schema: string | null | undefined, table: string, defaultDb: string | null | undefined): string {
  const db = (schema && schema.trim()) || defaultDb;
  return db ? `${mysqlQuoteIdent(db)}.${mysqlQuoteIdent(table)}` : mysqlQuoteIdent(table);
}
