// lib/workers/cdc/sqlserver-poll.ts
// Phase B (SQL Server) — one poll over a sync's change table. Reads every change
// in (cursor, max_lsn] via cdc.fn_cdc_get_all_changes_<instance>, maps each to a
// change row (deletion from __$operation, ordering from the LSN + commit time),
// appends them, and reports the new cursor (= max_lsn). The cursor (the last
// processed LSN) lives in cdc_syncs.confirmed_lsn as a '0x…' hex string. A
// retention gap (cursor older than the change table's min LSN) is surfaced so
// the sync fails loudly instead of silently skipping lost changes.

import { realColumns, coerceForJson, lsnHexToNumber, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { msQuoteIdent, type MssqlConn } from './sqlserver-connection';

const SAFE_INSTANCE = /^[A-Za-z0-9_]+$/;

export type PollStatus = 'ok' | 'idle' | 'retention';
export interface PollResult { status: PollStatus; newCursorHex: string | null; count: number; }

export interface PollArgs {
  conn: MssqlConn;
  datasetId: string;
  captureInstance: string;
  schemaColumns: CdcSchemaCol[];
  cursorHex: string | null;
}

/** Drain (cursor, max_lsn] once. Returns the new cursor + the count applied. */
export async function pollSqlServerOnce(args: PollArgs): Promise<PollResult> {
  const { conn, datasetId, captureInstance, schemaColumns, cursorHex } = args;
  if (!SAFE_INSTANCE.test(captureInstance)) {
    return { status: 'idle', newCursorHex: cursorHex, count: 0 };
  }
  const cols = realColumns(schemaColumns);
  const dataCols = cols.map((c) => msQuoteIdent(c.name)).join(', ');
  const fn = `cdc.fn_cdc_get_all_changes_${captureInstance}`;

  // One batch: compute the window + retention status, then (only when 'ok') the
  // changes. @from = increment(cursor) so we never re-read the cursor row.
  const sql = `SET NOCOUNT ON;
    DECLARE @from binary(10), @to binary(10), @min binary(10);
    SET @to = sys.fn_cdc_get_max_lsn();
    SET @min = sys.fn_cdc_get_min_lsn(@inst);
    IF @cur IS NULL SET @from = @min;
    ELSE SET @from = sys.fn_cdc_increment_lsn(CONVERT(binary(10), @cur, 1));
    IF @to IS NULL OR @from IS NULL
      SELECT 'idle' AS __status, CONVERT(varchar(22), @to, 1) AS __to_hex;
    ELSE IF @from < @min
      SELECT 'retention' AS __status, CONVERT(varchar(22), @to, 1) AS __to_hex;
    ELSE IF @from > @to
      SELECT 'idle' AS __status, CONVERT(varchar(22), @to, 1) AS __to_hex;
    ELSE BEGIN
      SELECT 'ok' AS __status, CONVERT(varchar(22), @to, 1) AS __to_hex;
      SELECT __$operation AS __op,
             CONVERT(varchar(22), __$start_lsn, 1) AS __lsn_hex,
             sys.fn_cdc_map_lsn_to_time(__$start_lsn) AS __commit_time${dataCols ? ', ' + dataCols : ''}
        FROM ${fn}(@from, @to, N'all')
       ORDER BY __$start_lsn, __$seqval;
    END`;

  const req = conn.pool.request();
  req.input('inst', captureInstance);
  req.input('cur', cursorHex ?? null);
  const res = await req.query(sql);
  const sets = (res.recordsets ?? []) as any[][];
  const statusRow = (sets[0] ?? [])[0] ?? {};
  const status: PollStatus = (statusRow.__status as PollStatus) || 'idle';
  const toHex: string | null = statusRow.__to_hex ?? null;

  if (status !== 'ok') return { status, newCursorHex: toHex, count: 0 };

  const changeRows = (sets[1] ?? []).map((r: any) => {
    const data: Record<string, unknown> = {};
    for (const c of cols) data[c.name] = coerceForJson(r[c.name]);
    data.__is_deleted = r.__op === 1; // 1=delete; 2=insert, 4=after-update → false
    data.__timestamp = r.__commit_time instanceof Date
      ? r.__commit_time.getTime()
      : (r.__commit_time ? new Date(r.__commit_time).getTime() : Date.now());
    data.__lsn = lsnHexToNumber(r.__lsn_hex);
    return data;
  });

  const count = await writeChangeBatch(datasetId, changeRows);
  return { status: 'ok', newCursorHex: toHex, count };
}
