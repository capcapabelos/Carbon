// lib/workers/cdc/oracle-logminer.ts
// Oracle LogMiner prerequisites + SCN helpers. Like SQL Server, enabling CDC is a
// source-side DBA responsibility (the CDC settings card for Oracle is notice-only):
// the database must be in ARCHIVELOG mode with supplemental logging on, and the
// connection user needs the LogMiner grants (SELECT_CATALOG_ROLE, LOGMINING,
// EXECUTE ON DBMS_LOGMNR, SELECT ON the V_$LOGMNR_* views, …). The engine verifies
// what it can up front and surfaces an actionable error; missing grants otherwise
// surface when START_LOGMNR runs during a poll.

import { CdcSyncError } from './errors';
import type { OracleConn } from './oracle-connection';

/** Fail fast if the source isn't configured for LogMiner CDC. */
export async function assertOraclePrerequisites(conn: OracleConn): Promise<void> {
  let logMode = '';
  let suppMin = '';
  try {
    const r = await conn.execute('SELECT log_mode, supplemental_log_data_min AS supp FROM v$database');
    const row = r.rows?.[0] ?? {};
    logMode = String(row.LOG_MODE ?? '');
    suppMin = String(row.SUPP ?? '');
  } catch (e: any) {
    throw new CdcSyncError('prerequisite_failed', `Could not read Oracle CDC prerequisites — the connection user needs SELECT on V_$DATABASE (and the LogMiner grants). ${e?.message ?? e}`);
  }
  if (logMode.toUpperCase() !== 'ARCHIVELOG') {
    throw new CdcSyncError('prerequisite_failed', `Oracle is in ${logMode || 'NOARCHIVELOG'} mode, but CDC needs ARCHIVELOG. A DBA must enable it (ALTER DATABASE ARCHIVELOG).`);
  }
  // 'NO' = off; 'YES'/'IMPLICIT' = on (IMPLICIT when only table-level ALL is set).
  if (suppMin.toUpperCase() === 'NO') {
    throw new CdcSyncError('prerequisite_failed', 'Oracle supplemental logging is off. A DBA must enable it: ALTER DATABASE ADD SUPPLEMENTAL LOG DATA; and per table ALTER TABLE "SCHEMA"."TABLE" ADD SUPPLEMENTAL LOG DATA (ALL) COLUMNS;');
  }
}

/** The database's current SCN (the LogMiner cursor unit), as a string (SCN is a
 *  NUMBER that can exceed a JS safe integer over a DB's lifetime). */
export async function getCurrentScn(conn: OracleConn): Promise<string> {
  const r = await conn.execute('SELECT CURRENT_SCN FROM V$DATABASE');
  const scn = r.rows?.[0]?.CURRENT_SCN;
  return scn != null ? String(scn) : '0';
}

/** SCN → a monotonic JS number for the __lsn ordering column (best-effort; SCNs
 *  stay well under 2^53 for a very long time). */
export function scnToNumber(scn: string | number | null | undefined): number {
  if (scn == null) return 0;
  const n = Number(scn);
  return Number.isFinite(n) ? n : 0;
}
