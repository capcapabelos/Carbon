// lib/workers/cdc/stream.ts
// Phase B — the live WAL tail. Wraps one pg-logical-replication subscription
// (pgoutput) per CDC sync: decodes insert/update/delete into change rows,
// groups each source transaction into one append to the stream dataset, and
// acknowledges the LSN only AFTER the rows are durably written (at-least-once;
// a crash re-delivers from the slot's confirmed LSN, and the changelog dedups
// downstream). Backpressure (flowControl) keeps the handler sequential so the
// stream stays ordered. A replication slot admits only ONE consumer, so the
// CDC manager owns exactly one live subscription per sync across the fleet.

import { LogicalReplicationService, PgoutputPlugin } from 'pg-logical-replication';
import { replicationClientConfig, type SourceCreds } from './connection';
import { realColumns, coerceForJson, lsnToNumber, type CdcSchemaCol } from './schema';
import { writeChangeBatch } from './sink';
import { recordStreamProgress, heartbeatRun, markRunFailed } from './state';
import { asCdcSyncError } from './errors';
import { workerLogger } from '@/lib/logger';

const LOG = '[CDCStream]';

export interface StreamArgs {
  runId: string;
  syncId: string;
  slotName: string;
  publicationName: string;
  creds: SourceCreds;
  datasetId: string;
  schemaColumns: CdcSchemaCol[];
  /** Called when the stream dies (the manager restarts from the slot LSN). */
  onFatal?: (err: Error) => void;
}

// A still-busy slot (leadership handover) or a dropped connection self-heals
// on the manager's next reconcile — don't burn the run as failed for these.
function isTransient(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message || '').toLowerCase();
  if (code === '55006') return true; // object_in_use — "replication slot ... is active for PID"
  if (msg.includes('is active for pid')) return true;
  return msg.includes('econnreset') || msg.includes('connection terminated') || msg.includes('connection reset');
}

// pgoutput commitTime is microseconds since 2000-01-01 UTC → epoch ms.
const PG_EPOCH_MS = Date.UTC(2000, 0, 1);
function pgTimeToMs(commitTime: unknown): number {
  if (commitTime == null) return Date.now();
  const micros = typeof commitTime === 'bigint' ? commitTime : BigInt(Math.trunc(Number(commitTime) || 0));
  return PG_EPOCH_MS + Number(micros / BigInt(1000));
}

export class CdcSubscription {
  private service: LogicalReplicationService | null = null;
  private readonly cols: CdcSchemaCol[];
  private pending: Record<string, unknown>[] = [];
  private commitMs = Date.now();
  private lastFlushedLsn: string | null = null;
  private stopped = false;

  constructor(private readonly args: StreamArgs) {
    this.cols = realColumns(args.schemaColumns);
  }

  /** Open the subscription. Returns once streaming has started; the underlying
   *  subscribe() promise is detached (it resolves only when the stream stops). */
  async start(): Promise<void> {
    const service = new LogicalReplicationService(
      replicationClientConfig(this.args.creds) as any,
      { acknowledge: { auto: false, timeoutSeconds: 0 }, flowControl: { enabled: true } },
    );
    this.service = service;
    const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [this.args.publicationName] });

    service.on('data', (lsn: string, log: any) => this.onMessage(lsn, log));
    service.on('heartbeat', async (lsn: string, _ts: number, shouldRespond: boolean) => {
      await heartbeatRun(this.args.runId).catch(() => {});
      if (shouldRespond) await service.acknowledge(this.lastFlushedLsn || lsn).catch(() => {});
    });
    service.on('error', (err: Error) => this.handleFatal(err));

    service
      .subscribe(plugin, this.args.slotName)
      .then(() => { if (!this.stopped) this.handleFatal(new Error('Replication stream ended')); })
      .catch((err: Error) => this.handleFatal(err));

    workerLogger.info({ syncId: this.args.syncId, slot: this.args.slotName }, `${LOG} subscription started`);
  }

  private async onMessage(lsn: string, log: any): Promise<void> {
    // Teardown may have begun while this message sat in the queue — never write
    // (or ack) past stop(), or two consumers could touch one slot's dataset.
    if (this.stopped) return;
    switch (log?.tag) {
      case 'begin':
        this.commitMs = pgTimeToMs(log.commitTime);
        this.pending = [];
        return;
      case 'insert':
      case 'update':
        this.pending.push(this.buildRow(log.new, false));
        return;
      case 'delete':
        this.pending.push(this.buildRow(log.old || log.key || {}, true));
        return;
      case 'commit': {
        const ackLsn = log.commitEndLsn || lsn;
        if (this.pending.length > 0) {
          const rows = this.pending;
          this.pending = [];
          // All rows of one source transaction share the transaction-level
          // ordering keys (__timestamp = commit time, __lsn = commit position);
          // within the transaction, row_index orders them. Matches the snapshot's
          // single-LSN stamping and gives downstream a clean (pk, __lsn) ordering.
          const lsnNum = lsnToNumber(ackLsn);
          for (const r of rows) { r.__timestamp = this.commitMs; r.__lsn = lsnNum; }
          const n = await writeChangeBatch(this.args.datasetId, rows);
          await recordStreamProgress(this.args.runId, this.args.syncId, n, ackLsn);
        }
        // Only advance the slot (lastFlushedLsn + ack) AFTER the rows are durably
        // written above — at-least-once: a crash before this re-delivers the txn.
        this.lastFlushedLsn = ackLsn;
        if (this.service) await this.service.acknowledge(ackLsn).catch(() => {});
        return;
      }
      default:
        return; // relation / type / origin / truncate / message — not change events
    }
  }

  private buildRow(tuple: Record<string, any> | null, isDeleted: boolean): Record<string, unknown> {
    const data: Record<string, unknown> = {};
    for (const c of this.cols) data[c.name] = coerceForJson(tuple ? tuple[c.name] : null);
    data.__is_deleted = isDeleted;
    // __timestamp / __lsn are stamped at commit (transaction-level keys).
    return data;
  }

  private handleFatal(err: Error): void {
    if (this.stopped) return;
    this.stopped = true;
    // Transient interruptions (a leadership handover that briefly leaves the
    // slot busy, a network blip) keep the sync 'streaming' so the manager
    // restarts it next tick from the slot's confirmed LSN. Only a real fault
    // marks the run failed (the user re-activates).
    if (isTransient(err)) {
      workerLogger.warn({ syncId: this.args.syncId, error: err.message }, `${LOG} stream interrupted (transient) — manager will retry`);
    } else {
      const e = asCdcSyncError(err);
      workerLogger.error({ syncId: this.args.syncId, code: e.code, error: e.message }, `${LOG} stream failed`);
      void markRunFailed(this.args.runId, this.args.syncId, e.code, e.message).catch(() => {});
    }
    void this.teardown();
    this.args.onFatal?.(err);
  }

  private async teardown(): Promise<void> {
    const s = this.service;
    this.service = null;
    if (s) { try { await s.stop(); } catch { /* ignore */ } }
  }

  /** Graceful stop (manager shutdown / sync removed). Does not mark failed. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.teardown();
  }

  get isStopped(): boolean { return this.stopped; }
}
