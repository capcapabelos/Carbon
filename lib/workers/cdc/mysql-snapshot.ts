// lib/workers/cdc/mysql-snapshot.ts
// Phase A (MySQL) — the initial snapshot. On one dedicated connection: capture
// the binlog cursor (SHOW MASTER STATUS) and open a REPEATABLE READ consistent
// snapshot, then read the table paginated by the primary key. The consistent
// snapshot makes every page see the same point; the cursor is the binlog
// position to start the tail from. Each row is an insert event (__is_deleted=
// false); overlap with changes after the cursor is harmless (at-least-once).
//
// ORDERING IS DELIBERATE — do not invert: SHOW MASTER STATUS is taken BEFORE
// START TRANSACTION WITH CONSISTENT SNAPSHOT. That places the cursor at-or-before
// the snapshot point, so any transaction committing in the gap lands in BOTH the
// snapshot and the binlog tail → a duplicate (at-least-once, dedup'd downstream).
// Taking the cursor AFTER the snapshot would create a LOSS window instead. An
// exact alignment needs FLUSH TABLES WITH READ LOCK (RELOAD priv) — out of scope.
// Returns the row count + the cursor.

import { realColumns, coerceForJson, mysqlPosToNumber, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { heartbeatRun } from './state';
import { CdcSyncError } from './errors';
import { mysqlQuoteIdent, mysqlQuoteRelation, type MysqlConn } from './mysql-connection';

const PAGE = 1000;

export interface MysqlSnapshotArgs {
  runId: string;
  conn: MysqlConn;
  database: string | null;
  schema: string | null;
  table: string;
  schemaColumns: CdcSchemaCol[];
  primaryKeys: string[];
  datasetId: string;
}

export async function runMysqlSnapshot(args: MysqlSnapshotArgs): Promise<{ count: number; cursor: string }> {
  const { runId, conn, database, schema, table, schemaColumns, primaryKeys, datasetId } = args;
  const cols = realColumns(schemaColumns);
  if (cols.length === 0) throw new CdcSyncError('config_invalid', 'CDC sync has no source columns to snapshot.');

  const colList = cols.map((c) => mysqlQuoteIdent(c.name)).join(', ');
  const orderBy = (primaryKeys.length ? primaryKeys : cols.map((c) => c.name)).map(mysqlQuoteIdent).join(', ');
  const rel = mysqlQuoteRelation(schema, table, database);

  const c = await conn.pool.getConnection();
  try {
    await c.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const [ms] = await c.query('SHOW MASTER STATUS');
    const status = (ms as any[])[0];
    if (!status || !status.File) {
      throw new CdcSyncError('prerequisite_failed', 'SHOW MASTER STATUS returned no binlog position — enable the binary log on the source (log_bin=ON) and grant REPLICATION CLIENT.');
    }
    const cursor = `${status.File}:${status.Position}`;
    const lsnNum = mysqlPosToNumber(status.File, Number(status.Position));
    const tsNow = Date.now();

    await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    let offset = 0;
    let total = 0;
    try {
      for (;;) {
        let arr: any[];
        try {
          const [rows] = await c.query(`SELECT ${colList} FROM ${rel} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [PAGE, offset]);
          arr = rows as any[];
        } catch (err: any) {
          if (/ER_NO_SUCH_TABLE|doesn't exist|Unknown table/i.test(String(err?.message))) {
            throw new CdcSyncError('table_not_found', `The table ${rel} no longer exists on the source.`);
          }
          throw new CdcSyncError('snapshot_failed', `Initial snapshot failed: ${err?.message ?? 'unknown error'}`);
        }
        if (arr.length === 0) break;
        const changeRows = arr.map((row) => {
          const data: Record<string, unknown> = {};
          for (const col of cols) data[col.name] = coerceForJson(row[col.name]);
          data.__is_deleted = false;
          data.__timestamp = tsNow;
          data.__lsn = lsnNum;
          return data;
        });
        const n = await writeChangeBatch(datasetId, changeRows);
        total += n;
        await heartbeatRun(runId).catch(() => {});
        offset += arr.length;
        if (arr.length < PAGE) break;
      }
      await c.query('COMMIT');
    } catch (err) {
      try { await c.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return { count: total, cursor };
  } finally {
    c.release();
  }
}
