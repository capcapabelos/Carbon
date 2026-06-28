// lib/workers/cdc/sqlserver-connection.ts
// SQL Server connection for the CDC engine. Mirrors the table-export SQL Server
// writer (lib/workers/table-export/destination.ts): the `mssql` driver, lazily
// imported (default ?? ns interop under the tsx worker runtime), an own
// ConnectionPool (never the process-global mssql.connect), and the credential's
// top-level `encrypt` toggle (NOT `ssl`, which this service never populates).

import { CdcSyncError } from './errors';
import type { SourceCreds } from './connection';

// 'public'/empty → 'dbo': run-export and the CDC config default schema to a
// Postgres-ism; SQL Server's default schema is dbo.
export function msSchema(schema: string | null | undefined): string {
  const s = (schema ?? '').trim();
  return !s || s === 'public' ? 'dbo' : s;
}

/** Bracket-quote a SQL Server identifier (escaping ]). */
export function msQuoteIdent(name: string): string {
  return `[${String(name).replace(/]/g, ']]')}]`;
}

/** [schema].[table] with the dbo default. */
export function msQuoteRelation(schema: string | null | undefined, table: string): string {
  return `${msQuoteIdent(msSchema(schema))}.${msQuoteIdent(table)}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Mssql = any;

let mssqlNs: Mssql = null;
async function driver(): Promise<Mssql> {
  if (mssqlNs) return mssqlNs;
  let ns: Mssql;
  try { ns = await import('mssql'); }
  catch { throw new CdcSyncError('connection_failed', 'SQL Server driver (mssql) is not available'); }
  mssqlNs = ns.default ?? ns;
  return mssqlNs;
}

export interface MssqlConn {
  mssql: Mssql;
  pool: Mssql; // ConnectionPool
  close: () => Promise<void>;
}

/** Open a connected mssql ConnectionPool to the source DB. */
export async function createMssqlConn(creds: SourceCreds): Promise<MssqlConn> {
  const mssql = await driver();
  const server = (creds.host || (creds as any).server) as string;
  const encrypt = (creds as any).encrypt !== false; // a server with encrypt:false must not be forced to TLS
  const cfg = {
    server,
    port: creds.port ? Number(creds.port) : 1433,
    user: creds.user || (creds as any).username,
    password: creds.password,
    database: creds.database,
    pool: { max: 4, min: 0, idleTimeoutMillis: 30_000 },
    options: { encrypt, trustServerCertificate: true },
    connectionTimeout: 15_000,
    requestTimeout: 120_000,
  };
  let pool: Mssql = null;
  try {
    pool = new mssql.ConnectionPool(cfg);
    await pool.connect();
    await pool.request().query('SELECT 1 AS ok');
  } catch (e: any) {
    try { await pool?.close(); } catch { /* ignore */ }
    throw new CdcSyncError('connection_failed', `Could not connect to the SQL Server source: ${e?.message ?? e}`);
  }
  return { mssql, pool, close: async () => { try { await pool.close(); } catch { /* ignore */ } } };
}
