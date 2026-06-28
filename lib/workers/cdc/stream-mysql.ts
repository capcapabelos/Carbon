// lib/workers/cdc/stream-mysql.ts
// Phase B for MySQL — the binlog tail. Wraps one ZongJi binlog subscription per
// sync (the MySQL equivalent of the Postgres pgoutput subscription): decodes
// WriteRows/UpdateRows/DeleteRows into change rows, groups each transaction
// (flush on Xid/commit) into one append, and advances the cursor (binlog
// file:position in cdc_syncs.confirmed_lsn) only AFTER the rows are durably
// written (at-least-once — a restart resumes from the saved position, and the
// changelog dedups any re-delivery). The events are server-side filtered to the
// captured schema.table via includeSchema. MySQL has no replication slot, so the
// master can PURGE the binlog past our cursor — that surfaces as a retention
// failure (error 1236) the user resolves by re-creating the sync.

import { binlogConnectionConfig, mysqlServerId } from './mysql-connection';
import { realColumns, coerceForJson, mysqlPosToNumber, parseMysqlCursor, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { recordStreamProgress, heartbeatRun, markRunFailed } from './state';
import { CdcSyncError, asCdcSyncError } from './errors';
import { workerLogger } from '@/lib/logger';
import type { SourceCreds } from './connection';
import type { StreamSubscription } from './stream-driver';

const LOG = '[CDCBinlog]';

function isTransient(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === 'PROTOCOL_CONNECTION_LOST' || code === 'ECONNRESET'
    || msg.includes('econnreset') || msg.includes('connection lost') || msg.includes('connection reset');
}

// 1236 = ER_MASTER_FATAL_ERROR_READING_BINLOG — the master purged the binlog past
// our position. MySQL has no slot to pin it, so this is a retention gap.
function isBinlogPurged(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === 'ER_MASTER_FATAL_ERROR_READING_BINLOG' || err?.errno === 1236
    || msg.includes('could not find first log') || msg.includes('purged');
}

export interface MysqlStreamArgs {
  runId: string;
  syncId: string;
  creds: SourceCreds;
  datasetId: string;
  schemaColumns: CdcSchemaCol[];
  schema: string | null;
  table: string;
  cursor: string | null;
  onFatal?: (err: Error) => void;
}

export class MysqlBinlogSubscription implements StreamSubscription {
  private zongji: any = null;
  private readonly cols: CdcSchemaCol[];
  private pending: Record<string, unknown>[] = [];
  private currentFile = '';
  private stopped = false;
  // ZongJi has no flow control, so it can emit the next event while our async
  // handler is still awaiting a write. Serialise handling through a promise chain
  // so transactions never interleave (one consumer of this.pending at a time) and
  // the cursor advances strictly in order.
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly args: MysqlStreamArgs) {
    this.cols = realColumns(args.schemaColumns);
  }

  async start(): Promise<void> {
    const cur = parseMysqlCursor(this.args.cursor);
    this.currentFile = cur?.filename || '';
    const db = (this.args.schema && this.args.schema.trim()) || this.args.creds.database || '';
    if (!db) {
      // Without a database the binlog filter would match EVERY table — refuse.
      throw new CdcSyncError('config_invalid', 'MySQL CDC needs a database — set the table schema or include a database in the source credential.');
    }

    const ZongJi = (await import('@vlasky/zongji')).default as any;
    const z = new ZongJi(binlogConnectionConfig(this.args.creds) as any);
    this.zongji = z;
    z.on('binlog', (evt: any) => { this.chain = this.chain.then(() => this.onEvent(evt)).catch((e: Error) => this.handleFatal(e)); });
    z.on('error', (err: Error) => this.handleFatal(err));
    z.on('stopped', () => { if (!this.stopped) this.handleFatal(new Error('Binlog stream stopped unexpectedly')); });

    z.start({
      serverId: mysqlServerId(this.args.syncId),
      // 'tablemap' is needed for ZongJi to decode row events; 'query' lets us flush
      // a pending transaction on DDL / MyISAM autocommit (which emit no Xid).
      includeEvents: ['rotate', 'tablemap', 'writerows', 'updaterows', 'deleterows', 'xid', 'query'],
      includeSchema: { [db]: [this.args.table] },
      ...(cur ? { filename: cur.filename, position: cur.position } : { startAtEnd: false }),
    });
    workerLogger.info({ syncId: this.args.syncId, from: this.args.cursor || 'snapshot-pos' }, `${LOG} subscription started`);
  }

  private async onEvent(evt: any): Promise<void> {
    if (this.stopped) return;
    switch (evt.getTypeName()) {
      case 'Rotate': this.currentFile = evt.binlogName; return;
      case 'WriteRows': for (const r of evt.rows) this.pending.push(this.buildRow(r, false)); return;
      case 'UpdateRows': for (const r of evt.rows) this.pending.push(this.buildRow(r.after, false)); return;
      case 'DeleteRows': for (const r of evt.rows) this.pending.push(this.buildRow(r, true)); return;
      case 'Xid': await this.flush(evt); return;
      // DDL / MyISAM autocommit don't emit Xid — flush any buffered rows so they
      // never sit pending indefinitely (the BEGIN that opens an InnoDB txn flushes
      // an empty buffer → no-op).
      case 'Query': if (this.pending.length > 0) await this.flush(evt); return;
      default: return;
    }
  }

  private buildRow(rowData: Record<string, any> | null | undefined, isDeleted: boolean): Record<string, unknown> {
    const data: Record<string, unknown> = {};
    for (const c of this.cols) data[c.name] = coerceForJson(rowData ? rowData[c.name] : null);
    data.__is_deleted = isDeleted;
    return data; // __timestamp / __lsn stamped at commit (transaction-level keys)
  }

  private async flush(evt: any): Promise<void> {
    if (this.pending.length === 0) { await heartbeatRun(this.args.runId).catch(() => {}); return; }
    // Snapshot the file up front — a Rotate could land between the write and the
    // cursor record otherwise, pairing a new file with this event's old position.
    const file = this.currentFile;
    const pos = evt.nextPosition;
    const rows = this.pending;
    this.pending = [];
    const ts = typeof evt.timestamp === 'number' ? evt.timestamp : Date.now();
    const lsn = mysqlPosToNumber(file, pos);
    for (const r of rows) { r.__timestamp = ts; r.__lsn = lsn; }
    const n = await writeChangeBatch(this.args.datasetId, rows);
    await recordStreamProgress(this.args.runId, this.args.syncId, n, `${file}:${pos}`);
  }

  private handleFatal(err: Error): void {
    if (this.stopped) return;
    this.stopped = true;
    if (isBinlogPurged(err)) {
      workerLogger.error({ syncId: this.args.syncId }, `${LOG} binlog purged — retention gap`);
      void markRunFailed(this.args.runId, this.args.syncId, 'stream_failed',
        'The binary log was purged on the source before this sync caught up — the cursor position is no longer available. Delete and re-create the sync to re-snapshot.').catch(() => {});
    } else if (isTransient(err)) {
      workerLogger.warn({ syncId: this.args.syncId, error: err.message }, `${LOG} stream interrupted (transient) — manager will retry`);
    } else {
      const e = asCdcSyncError(err);
      workerLogger.error({ syncId: this.args.syncId, code: e.code, error: e.message }, `${LOG} stream failed`);
      void markRunFailed(this.args.runId, this.args.syncId, e.code, e.message).catch(() => {});
    }
    void this.teardown();
    this.args.onFatal?.(err);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.teardown();
  }

  private async teardown(): Promise<void> {
    const z = this.zongji;
    this.zongji = null;
    if (z) { try { z.stop(); } catch { /* ignore */ } }
  }

  get isStopped(): boolean { return this.stopped; }
}
