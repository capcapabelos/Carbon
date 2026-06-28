// lib/workers/cdc/oracle-snapshot.ts
// Phase A (Oracle) — the initial snapshot, read AS OF SCN <baseline> so every
// page sees the same consistent point (flashback), paginated by the primary key
// via OFFSET/FETCH (12c+). Each row is an insert event (__is_deleted=false)
// stamped with the baseline SCN, so the snapshot orders before any change mined
// afterwards (overlap is harmless — at-least-once, the changelog dedups).
//
// MVP note: AS OF SCN needs the baseline within UNDO retention; a very long /
// high-churn snapshot can hit ORA-01555 (snapshot too old) — a refinement (chunked
// flashback or plain read) for later.

import { realColumns, coerceForJson, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { heartbeatRun } from './state';
import { scnToNumber } from './oracle-logminer';
import { CdcSyncError } from './errors';
import { oraQuoteIdent, type OracleConn } from './oracle-connection';

const PAGE = 1000;

export interface OracleSnapshotArgs {
  runId: string;
  conn: OracleConn;
  owner: string;
  table: string;
  schemaColumns: CdcSchemaCol[];
  primaryKeys: string[];
  datasetId: string;
  baselineScn: string;
}

export async function runOracleSnapshot(args: OracleSnapshotArgs): Promise<number> {
  const { runId, conn, owner, table, schemaColumns, primaryKeys, datasetId, baselineScn } = args;
  const cols = realColumns(schemaColumns);
  if (cols.length === 0) throw new CdcSyncError('config_invalid', 'CDC sync has no source columns to snapshot.');

  const colList = cols.map((c) => oraQuoteIdent(c.name)).join(', ');
  const orderBy = (primaryKeys.length ? primaryKeys : cols.map((c) => c.name)).map(oraQuoteIdent).join(', ');
  const rel = `${oraQuoteIdent(owner)}.${oraQuoteIdent(table)}`;
  const lsnNum = scnToNumber(baselineScn);
  const tsNow = Date.now();

  let offset = 0;
  let total = 0;
  for (;;) {
    let rows: Record<string, unknown>[];
    try {
      const res = await conn.execute(
        `SELECT ${colList} FROM ${rel} AS OF SCN TO_NUMBER(:scn) ORDER BY ${orderBy} OFFSET :off ROWS FETCH NEXT :n ROWS ONLY`,
        { scn: baselineScn, off: offset, n: PAGE },
        { outFormat: conn.oracledb.OUT_FORMAT_OBJECT },
      );
      rows = (res.rows ?? []) as Record<string, unknown>[];
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/ORA-00942/.test(msg)) throw new CdcSyncError('table_not_found', `The table ${rel} no longer exists (or is not visible to the connection user).`);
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
  return total;
}
