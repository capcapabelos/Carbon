// lib/workers/cdc/oracle-connection.ts
// Oracle connection for the CDC engine. Reuses the table-export Oracle writer
// pattern (lib/workers/table-export/destination.ts): the `oracledb` driver
// lazily imported, an own pool (never mutating the process-wide singleton),
// connectString from connectionString | host:port/serviceName | DESCRIPTION+SID,
// and per-execute outFormat/autoCommit. LogMiner is session-scoped (START → query
// V$LOGMNR_CONTENTS → END must share one connection), so getConnection() exposes
// a raw pooled connection for the poll; execute() is for one-off queries.

import { CdcSyncError } from './errors';
import type { SourceCreds } from './connection';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Oracledb = any;

let oracledbNs: Oracledb = null;
async function driver(): Promise<Oracledb> {
  if (oracledbNs) return oracledbNs;
  try { oracledbNs = (await import('oracledb')).default; }
  catch { throw new CdcSyncError('connection_failed', 'Oracle driver (oracledb) is not available'); }
  return oracledbNs;
}

export interface OracleConn {
  oracledb: Oracledb;
  user: string;
  /** A raw pooled connection (caller must close it). Use for the LogMiner session. */
  getConnection: () => Promise<Oracledb>;
  /** One-off query on a pooled connection (auto-closed). OUT_FORMAT_OBJECT. */
  execute: (sql: string, binds?: any, opts?: any) => Promise<any>;
  close: () => Promise<void>;
}

/** Oracle stores unquoted identifiers upper-cased; the owner defaults to the
 *  connection user when the sync didn't capture a schema. */
export function oraOwner(schema: string | null | undefined, user: string): string {
  const s = (schema ?? '').trim();
  return (s || user || '').toUpperCase();
}

export function oraQuoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function oraQuoteRelation(schema: string | null | undefined, table: string, user: string): string {
  return `${oraQuoteIdent(oraOwner(schema, user))}.${oraQuoteIdent(table)}`;
}

export async function createOracleConn(creds: SourceCreds): Promise<OracleConn> {
  const oracledb = await driver();
  const user = String(creds.user || (creds as any).username || '');
  let connectString = (creds as any).connectionString as string | undefined;
  if (!connectString) {
    const h = creds.host || 'localhost';
    const p = creds.port || 1521;
    const svc = (creds as any).serviceName;
    const sid = (creds as any).sid;
    connectString = svc ? `${h}:${p}/${svc}`
      : sid ? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${h})(PORT=${p}))(CONNECT_DATA=(SID=${sid})))`
      : `${h}:${p}/ORCL`;
  }

  let pool: Oracledb;
  try {
    pool = await oracledb.createPool({
      user, password: creds.password, connectString,
      poolMin: 0, poolMax: 4, poolTimeout: 30, queueTimeout: 15_000,
    });
    const c = await pool.getConnection();
    try { await c.execute('SELECT 1 FROM DUAL'); } finally { await c.close(); }
  } catch (e: any) {
    throw new CdcSyncError('connection_failed', `Could not connect to the Oracle source: ${e?.message ?? e}`);
  }

  const execute = async (sql: string, binds: any = {}, opts: any = {}) => {
    const c = await pool.getConnection();
    try { return await c.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT, autoCommit: false, ...opts }); }
    finally { await c.close(); }
  };

  return {
    oracledb,
    user,
    getConnection: () => pool.getConnection(),
    execute,
    close: async () => { try { await pool.close(0); } catch { /* ignore */ } },
  };
}
