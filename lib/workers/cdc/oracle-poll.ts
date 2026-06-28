// lib/workers/cdc/oracle-poll.ts
// Phase B (Oracle) — one LogMiner mining pass over (cursor, current_scn]. Opens a
// dedicated connection (LogMiner is session-scoped: ADD_LOGFILE → START_LOGMNR →
// query V$LOGMNR_CONTENTS → END_LOGMNR must share it), registers the redo/archived
// logs covering the SCN range (including the CURRENT online redo, so a quiet
// database with infrequent log switches still yields events), mines committed
// INSERT/UPDATE/DELETE for the captured table, reconstructs each row image from
// SQL_REDO, appends them, and advances the cursor (cdc_syncs.confirmed_lsn = SCN).
//
// MVP scope: a single log-range mining pass per tick; CSF continuation rows are
// concatenated; unparseable SQL_REDO is skipped with a warn. Not yet handled:
// fine-grained archived-log-deletion (retention) detection, multi-instance RAC,
// and LOB/exotic-type values — refinements for a later pass.

import { workerLogger } from '@/lib/logger';
import { realColumns, coerceForJson, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { parseRedo } from './oracle-redo-parser';
import { scnToNumber } from './oracle-logminer';
import type { OracleConn } from './oracle-connection';

const LOG = '[CDCOraclePoll]';

export type OraclePollStatus = 'ok' | 'idle';
export interface OraclePollResult { status: OraclePollStatus; newCursor: string | null; count: number; }

// Register the logs covering [from, end] and start a mining session.
const START_LOGMNR_BLOCK = `
DECLARE
  v_first BOOLEAN := TRUE;
BEGIN
  BEGIN DBMS_LOGMNR.END_LOGMNR; EXCEPTION WHEN OTHERS THEN NULL; END;
  FOR rec IN (
    SELECT NAME, FIRST_CHANGE# AS FC FROM (
      SELECT NAME, FIRST_CHANGE#, NEXT_CHANGE# FROM V$ARCHIVED_LOG
       WHERE NEXT_CHANGE# > TO_NUMBER(:fromScn) AND FIRST_CHANGE# <= TO_NUMBER(:endScn)
         AND NAME IS NOT NULL AND DELETED = 'NO' AND STANDBY_DEST = 'NO'
      UNION ALL
      SELECT F.MEMBER AS NAME, L.FIRST_CHANGE#, L.NEXT_CHANGE#
        FROM V$LOG L JOIN V$LOGFILE F ON L.GROUP# = F.GROUP#
       WHERE (L.NEXT_CHANGE# > TO_NUMBER(:fromScn) OR L.STATUS = 'CURRENT')
    )
    ORDER BY FC
  ) LOOP
    BEGIN
      IF v_first THEN DBMS_LOGMNR.ADD_LOGFILE(rec.NAME, DBMS_LOGMNR.NEW); v_first := FALSE;
      ELSE DBMS_LOGMNR.ADD_LOGFILE(rec.NAME, DBMS_LOGMNR.ADDFILE); END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  DBMS_LOGMNR.START_LOGMNR(
    STARTSCN => TO_NUMBER(:fromScn), ENDSCN => TO_NUMBER(:endScn),
    OPTIONS => DBMS_LOGMNR.DICT_FROM_ONLINE_CATALOG + DBMS_LOGMNR.COMMITTED_DATA_ONLY + DBMS_LOGMNR.NO_ROWID_IN_STMT
  );
END;`;

const CONTENTS_QUERY = `
SELECT SCN, OPERATION_CODE, SQL_REDO, CSF, CAST(COMMIT_TIMESTAMP AS DATE) AS COMMIT_TS
  FROM V$LOGMNR_CONTENTS
 WHERE SEG_OWNER = :owner AND TABLE_NAME = :tbl AND OPERATION_CODE IN (1, 2, 3)
 ORDER BY SCN, RS_ID, SSN, CSF`;

export interface OraclePollArgs {
  conn: OracleConn;
  datasetId: string;
  owner: string;
  table: string;
  schemaColumns: CdcSchemaCol[];
  cursorScn: string | null;
}

export async function pollOracleOnce(args: OraclePollArgs): Promise<OraclePollResult> {
  const { conn, datasetId, owner, table, schemaColumns, cursorScn } = args;
  const cols = realColumns(schemaColumns);
  const colNames = new Set(cols.map((c) => c.name));
  const oracledb = conn.oracledb;

  const c = await conn.getConnection();
  try {
    // End SCN = current; mine from just after the cursor.
    const scnRes = await c.execute('SELECT CURRENT_SCN FROM V$DATABASE', {}, { outFormat: oracledb.OUT_FORMAT_OBJECT });
    const endScn = String(scnRes.rows?.[0]?.CURRENT_SCN ?? '0');
    const fromScn = cursorScn ? incScn(cursorScn) : endScn;
    if (cmpScn(fromScn, endScn) > 0) return { status: 'idle', newCursor: endScn, count: 0 };

    // Start the mining session over the SCN range.
    try {
      await c.execute(START_LOGMNR_BLOCK, { fromScn, endScn }, { autoCommit: false });
    } catch (err: any) {
      const msg = String(err?.message || '');
      // No log file covers the range yet (e.g. a quiet DB between switches) → idle.
      if (/ORA-012(9[0-9])/.test(msg) || /no.*log file/i.test(msg)) {
        workerLogger.warn({ owner, table }, `${LOG} no logs for SCN range yet — idle`);
        return { status: 'idle', newCursor: cursorScn, count: 0 };
      }
      throw err;
    }

    let rows: any[] = [];
    try {
      const res = await c.execute(CONTENTS_QUERY, { owner, tbl: table }, { outFormat: oracledb.OUT_FORMAT_OBJECT, fetchArraySize: 500 });
      rows = res.rows ?? [];
    } finally {
      try { await c.execute('BEGIN DBMS_LOGMNR.END_LOGMNR; END;'); } catch { /* ignore */ }
    }

    // Reconstruct change events: concatenate CSF continuation rows into one
    // SQL_REDO statement, parse it, keep only the captured columns.
    const changeRows: Record<string, unknown>[] = [];
    let redoBuf = '';
    let curOp = 0;
    let curTs: Date | null = null;
    let curScn = '0';
    for (const r of rows) {
      redoBuf += String(r.SQL_REDO ?? '');
      curOp = Number(r.OPERATION_CODE);
      curTs = r.COMMIT_TS instanceof Date ? r.COMMIT_TS : null;
      curScn = String(r.SCN ?? curScn);
      if (Number(r.CSF) === 1) continue; // statement continues in the next row
      const parsed = parseRedo(redoBuf);
      redoBuf = '';
      if (!parsed) { workerLogger.warn({ owner, table }, `${LOG} unparseable SQL_REDO — skipped`); continue; }
      const data: Record<string, unknown> = {};
      for (const c2 of cols) data[c2.name] = coerceForJson((parsed.row as any)[c2.name] ?? null);
      // OPERATION_CODE is authoritative for deletion (2 = DELETE).
      data.__is_deleted = curOp === 2;
      data.__timestamp = curTs ? curTs.getTime() : Date.now();
      data.__lsn = scnToNumber(curScn);
      // Drop redo columns not in the captured schema (defensive).
      void colNames;
      changeRows.push(data);
    }

    const count = await writeChangeBatch(datasetId, changeRows);
    return { status: 'ok', newCursor: endScn, count };
  } finally {
    try { await c.close(); } catch { /* ignore */ }
  }
}

// SCN arithmetic on decimal strings (SCNs can exceed a JS safe integer).
function incScn(scn: string): string {
  try { return (BigInt(scn) + BigInt(1)).toString(); } catch { return scn; }
}
function cmpScn(a: string, b: string): number {
  try { const x = BigInt(a), y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; }
  catch { return 0; }
}
