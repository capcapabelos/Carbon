// lib/workers/cdc/snapshot.ts
// Phase A — the initial snapshot. Reads the captured table in one transaction
// via a server-side cursor (consistent, no OFFSET drift) and appends every row
// to the change-stream dataset as an insert event (__is_deleted=false). The
// slot's creation LSN is stamped as __lsn so the snapshot orders before the WAL
// tail. Any change committed between slot creation and this read shows up again
// in the WAL tail — harmless for an append-only changelog, whose downstream
// resolution dedups by primary key + ordering (at-least-once).

import type { Pool } from 'pg';
import { realColumns, coerceForJson, quoteIdent, quoteRelation, lsnToNumber, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { heartbeatRun } from './state';
import { CdcSyncError } from './errors';

const FETCH = 1000;

export interface SnapshotArgs {
  runId: string;
  sourcePool: Pool;
  schema: string | null;
  table: string;
  schemaColumns: CdcSchemaCol[];
  datasetId: string;
  snapshotLsn: string | null;
}

/** Stream the table through a cursor → change rows. Returns the row count.
 *  Heartbeats per page so a long snapshot isn't mistaken for a crashed one. */
export async function runSnapshot(args: SnapshotArgs): Promise<number> {
  const { runId, sourcePool, schema, table, schemaColumns, datasetId, snapshotLsn } = args;
  const cols = realColumns(schemaColumns);
  if (cols.length === 0) throw new CdcSyncError('config_invalid', 'CDC sync has no source columns to snapshot.');

  const colList = cols.map((c) => quoteIdent(c.name)).join(', ');
  const rel = quoteRelation(schema, table);
  const lsnNum = lsnToNumber(snapshotLsn);
  const tsNow = Date.now();

  const client = await sourcePool.connect();
  let total = 0;
  try {
    await client.query('BEGIN');
    await client.query(`DECLARE __cdc_snap NO SCROLL CURSOR FOR SELECT ${colList} FROM ${rel}`);
    for (;;) {
      const res = await client.query(`FETCH ${FETCH} FROM __cdc_snap`);
      if (res.rows.length === 0) break;
      const changeRows = res.rows.map((row: Record<string, unknown>) => {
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
      if (res.rows.length < FETCH) break;
    }
    await client.query('CLOSE __cdc_snap');
    await client.query('COMMIT');
  } catch (err: any) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    if (err instanceof CdcSyncError) throw err;
    if (err?.code === '42P01') throw new CdcSyncError('table_not_found', `The table ${rel} no longer exists on the source.`);
    throw new CdcSyncError('snapshot_failed', `Initial snapshot failed: ${err?.message ?? 'unknown error'}`);
  } finally {
    client.release();
  }
  return total;
}
