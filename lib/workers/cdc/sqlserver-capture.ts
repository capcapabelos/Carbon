// lib/workers/cdc/sqlserver-capture.ts
// SQL Server Change Data Capture lifecycle on the SOURCE database: enable CDC at
// the database + table level (or verify it), resolve the capture instance, and
// read the change-table LSN watermarks. Unlike Postgres logical replication
// (a replication slot we subscribe to), SQL Server materialises a change table
// (cdc.<schema>_<table>_CT) that a capture job fills and we POLL — so the engine
// tracks a __$start_lsn cursor instead of holding a streaming connection.

import { CdcSyncError } from './errors';
import type { MssqlConn } from './sqlserver-connection';
import { msSchema } from './sqlserver-connection';

// Capture instance names are SQL identifiers (default <schema>_<table>); they
// get interpolated into the dynamic fn_cdc_get_all_changes_<instance> call, so
// validate before trusting the value from sp_cdc_help.
const SAFE_INSTANCE = /^[A-Za-z0-9_]+$/;

export interface CaptureInfo { captureInstance: string; }

/** Verify CDC is enabled on the DB + table and return the table's capture
 *  instance. Enabling CDC is a source-side prerequisite (the DBA runs
 *  sp_cdc_enable_db / sp_cdc_enable_table with SQL Server Agent running) — the
 *  CDC settings card no longer offers auto-enable, so the engine only verifies
 *  and fails with an actionable error if the prerequisite is missing. */
export async function ensureCdcEnabled(conn: MssqlConn, schema: string | null, table: string): Promise<CaptureInfo> {
  const sch = msSchema(schema);

  // DB-level CDC.
  let dbEnabled = false;
  try {
    const dbRes = await conn.pool.request().query('SELECT is_cdc_enabled FROM sys.databases WHERE name = DB_NAME()');
    dbEnabled = !!dbRes.recordset?.[0]?.is_cdc_enabled;
  } catch (e: any) {
    throw new CdcSyncError('prerequisite_failed', `Could not read CDC state on the source: ${e?.message ?? e}`);
  }
  if (!dbEnabled) {
    throw new CdcSyncError('prerequisite_failed', 'Change Data Capture is not enabled on this database. A db_owner must enable it on the source (EXEC sys.sp_cdc_enable_db) with the SQL Server Agent running.');
  }

  // Table-level CDC — resolve the capture instance via sp_cdc_help.
  const instance = await resolveCaptureInstance(conn, sch, table);
  if (!instance) {
    throw new CdcSyncError('prerequisite_failed', `Change Data Capture is not enabled on ${sch}.${table}. A db_owner must enable it (EXEC sys.sp_cdc_enable_table @source_schema='${sch}', @source_name='${table}', @role_name=NULL).`);
  }
  if (!SAFE_INSTANCE.test(instance)) {
    throw new CdcSyncError('config_invalid', `Unexpected capture instance name "${instance}".`);
  }
  return { captureInstance: instance };
}

async function resolveCaptureInstance(conn: MssqlConn, schema: string, table: string): Promise<string | null> {
  const req = conn.pool.request();
  req.input('s', schema);
  req.input('t', table);
  try {
    const res = await req.query('EXEC sys.sp_cdc_help_change_data_capture @source_schema=@s, @source_name=@t');
    const rows = (res.recordsets && (res.recordsets as any[]).flat?.()) || res.recordset || [];
    const ci = (rows as any[]).find((r) => r?.capture_instance)?.capture_instance;
    return ci ? String(ci) : null;
  } catch {
    return null; // sp_cdc_help errors when CDC isn't enabled on the DB at all
  }
}

/** Current max change-table LSN, as a '0x…' hex string (null if none yet). */
export async function getMaxLsnHex(conn: MssqlConn): Promise<string | null> {
  const res = await conn.pool.request().query('SELECT CONVERT(varchar(22), sys.fn_cdc_get_max_lsn(), 1) AS lsn');
  return res.recordset?.[0]?.lsn ?? null;
}

/** Oldest available change-table LSN for an instance (the retention boundary). */
export async function getMinLsnHex(conn: MssqlConn, instance: string): Promise<string | null> {
  const req = conn.pool.request();
  req.input('inst', instance);
  const res = await req.query('SELECT CONVERT(varchar(22), sys.fn_cdc_get_min_lsn(@inst), 1) AS lsn');
  return res.recordset?.[0]?.lsn ?? null;
}
