// lib/workers/cdc/activate-mysql.ts
// Phase A for MySQL: verify the binlog prerequisites (log_bin=ON, binlog_format=
// ROW, binlog_row_image=FULL are a source-side DBA responsibility — the MySQL CDC
// settings card is notice-only), materialise the output dataset, run the initial
// snapshot (which captures the binlog cursor at a consistent point), and mark the
// sync 'streaming'. The live tail (Phase B) is the binlog subscription owned by
// the cdc-manager, resuming from confirmed_lsn (the binlog file:position). MySQL
// has no replication slot — the master can purge the binlog, so a stalled sync can
// hit a retention gap (handled in the stream).

import { workerLogger } from '@/lib/logger';
import { buildCdcDatasetSchema } from './schema';
import { ensureCdcOutputDataset } from './sink';
import { markRunStreaming } from './state';
import { CdcSyncError } from './errors';
import type { SourceCreds } from './connection';
import { createMysqlConn, type MysqlConn } from './mysql-connection';
import { runMysqlSnapshot } from './mysql-snapshot';
import type { CdcSyncConfig } from './types';

const LOG = '[CDCActivate:mysql]';

async function assertPrerequisites(conn: MysqlConn): Promise<void> {
  let v: Record<string, string> = {};
  try {
    const rows = await conn.query("SHOW VARIABLES WHERE Variable_name IN ('log_bin','binlog_format','binlog_row_image')");
    for (const r of rows) v[String(r.Variable_name).toLowerCase()] = String(r.Value);
  } catch (e: any) {
    throw new CdcSyncError('prerequisite_failed', `Could not read MySQL binlog settings — the connection user needs REPLICATION CLIENT. ${e?.message ?? e}`);
  }
  if ((v['log_bin'] || '').toUpperCase() !== 'ON') {
    throw new CdcSyncError('prerequisite_failed', 'Binary logging is off on the source (log_bin). A DBA must enable it (server option --log-bin) for CDC.');
  }
  if ((v['binlog_format'] || '').toUpperCase() !== 'ROW') {
    throw new CdcSyncError('prerequisite_failed', `binlog_format is '${v['binlog_format']}', but CDC needs ROW. A DBA must set binlog_format=ROW on the source.`);
  }
  // binlog_row_image is absent on old MySQL (≤5.5); when present it must be FULL,
  // else UPDATE/DELETE events would omit unchanged columns.
  if (v['binlog_row_image'] && v['binlog_row_image'].toUpperCase() !== 'FULL') {
    throw new CdcSyncError('prerequisite_failed', `binlog_row_image is '${v['binlog_row_image']}', but CDC needs FULL so every column is captured. A DBA must set binlog_row_image=FULL.`);
  }
}

export async function activateMysql(runId: string, sync: CdcSyncConfig, creds: SourceCreds): Promise<void> {
  // The snapshot SELECT and the binlog filter both need a database — fail early
  // with a clear error rather than an unqualified "No database selected" / a
  // filter that would match every table.
  if (!sync.table_schema && !creds.database) {
    throw new CdcSyncError('config_invalid', 'MySQL CDC needs a database — set the captured table schema or include a database in the source credential.');
  }
  const conn = await createMysqlConn(creds);
  try {
    await assertPrerequisites(conn);

    const datasetSchema = buildCdcDatasetSchema(sync.schema_columns ?? [], sync.primary_keys ?? []);
    const { datasetId } = await ensureCdcOutputDataset(sync, datasetSchema);

    // Re-activation: resume the binlog tail from the existing cursor (no re-snapshot).
    if (sync.snapshot_completed && sync.confirmed_lsn) {
      await markRunStreaming(runId, sync.id, 0, sync.confirmed_lsn);
      workerLogger.info({ runId, syncId: sync.id }, `${LOG} re-activated — resuming binlog tail from cursor`);
      return;
    }

    // First activation: the snapshot captures the binlog cursor at a consistent
    // point. Changes after it stream from there; changes before are in the snapshot.
    const { count, cursor } = await runMysqlSnapshot({
      runId,
      conn,
      database: creds.database ?? null,
      schema: sync.table_schema,
      table: sync.table_name,
      schemaColumns: sync.schema_columns ?? [],
      primaryKeys: sync.primary_keys ?? [],
      datasetId,
    });
    await markRunStreaming(runId, sync.id, count, cursor);
    workerLogger.info({ runId, syncId: sync.id, rows: count, cursor }, `${LOG} activated — now tailing the binlog`);
  } finally {
    await conn.close();
  }
}
