// lib/workers/cdc/sqlserver-snapshot.ts
// Phase A (SQL Server) — the initial snapshot of the base table, read inside a
// single transaction at the configured isolation level (the "Transaction
// isolation level" of the CDC settings card; SNAPSHOT by default for a
// consistent, non-blocking read). Paginated by the primary key via OFFSET/FETCH.
// Each row becomes an insert event (__is_deleted=false), stamped with the change
// table's current LSN so the snapshot orders before any change polled afterwards
// (overlap is harmless for an append-only changelog — at-least-once).

import { realColumns, coerceForJson, lsnHexToNumber, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { heartbeatRun } from './state';
import { CdcSyncError } from './errors';
import { msQuoteIdent, msQuoteRelation, type MssqlConn } from './sqlserver-connection';

const PAGE = 1000;

export interface SqlServerSnapshotArgs {
  runId: string;
  conn: MssqlConn;
  schema: string | null;
  table: string;
  schemaColumns: CdcSchemaCol[];
  primaryKeys: string[];
  datasetId: string;
  baselineLsnHex: string | null;
  isolation: string;
}

// CDC settings isolation value → the mssql ISOLATION_LEVEL constant (whitelisted).
function isoLevel(mssql: any, isolation: string): number {
  const L = mssql.ISOLATION_LEVEL;
  switch (isolation) {
    case 'read_committed': return L.READ_COMMITTED;
    case 'read_uncommitted': return L.READ_UNCOMMITTED;
    case 'repeatable_read': return L.REPEATABLE_READ;
    case 'exclusive': return L.SERIALIZABLE;
    case 'snapshot':
    default: return L.SNAPSHOT;
  }
}

export async function runSqlServerSnapshot(args: SqlServerSnapshotArgs): Promise<number> {
  const { runId, conn, schema, table, schemaColumns, primaryKeys, datasetId, baselineLsnHex, isolation } = args;
  const cols = realColumns(schemaColumns);
  if (cols.length === 0) throw new CdcSyncError('config_invalid', 'CDC sync has no source columns to snapshot.');

  const colList = cols.map((c) => msQuoteIdent(c.name)).join(', ');
  // OFFSET/FETCH needs a stable total order across pages — the PK if configured,
  // else every column (a deterministic tiebreak so pages don't overlap/skip).
  const orderBy = (primaryKeys.length ? primaryKeys : cols.map((c) => c.name)).map(msQuoteIdent).join(', ');
  const rel = msQuoteRelation(schema, table);
  const lsnNum = lsnHexToNumber(baselineLsnHex);
  const tsNow = Date.now();

  // One transaction at the chosen isolation → a consistent snapshot.
  const tx = new conn.mssql.Transaction(conn.pool);
  try {
    await tx.begin(isoLevel(conn.mssql, isolation));
  } catch (err: any) {
    throw new CdcSyncError('snapshot_failed', `Could not start a '${isolation}' transaction for the snapshot: ${err?.message ?? err}. Enable ALLOW_SNAPSHOT_ISOLATION on the source database or pick another isolation level in CDC settings.`);
  }

  let offset = 0;
  let total = 0;
  try {
    for (;;) {
      const req = new conn.mssql.Request(tx);
      req.input('off', offset);
      req.input('n', PAGE);
      let rows: Record<string, unknown>[];
      try {
        const res = await req.query(`SELECT ${colList} FROM ${rel} ORDER BY ${orderBy} OFFSET @off ROWS FETCH NEXT @n ROWS ONLY`);
        rows = (res.recordset ?? []) as Record<string, unknown>[];
      } catch (err: any) {
        if (/Invalid object name/i.test(String(err?.message))) {
          throw new CdcSyncError('table_not_found', `The table ${rel} no longer exists on the source.`);
        }
        throw new CdcSyncError('snapshot_failed', `Initial snapshot failed: ${err?.message ?? 'unknown error'}`);
      }
      if (rows.length === 0) break;
      const changeRows = rows.map((row) => {
        const data: Record<string, unknown> = {};
        for (const c of cols) data[c.name] = coerceForJson(row[c.name]);
        data.__is_deleted = false;
        data.__timestamp = tsNow;
        data.__lsn = lsnNum;
        return data;
      });
      const n = await writeChangeBatch(datasetId, changeRows);
      total += n;
      await heartbeatRun(runId).catch(() => {});
      offset += rows.length;
      if (rows.length < PAGE) break;
    }
    await tx.commit();
  } catch (err) {
    try { await tx.rollback(); } catch { /* ignore */ }
    throw err;
  }
  return total;
}
