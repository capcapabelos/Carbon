// lib/workers/cdc/sqlserver-poll-driver.ts
// PollDriver for SQL Server Change Data Capture — caches an mssql connection per
// credential and drains a sync's change table via pollSqlServerOnce. The capture
// instance was resolved + persisted at activation (cdc_syncs.config).

import { workerLogger } from '@/lib/logger';
import { loadSourceCreds } from './connection';
import { createMssqlConn, type MssqlConn } from './sqlserver-connection';
import { pollSqlServerOnce } from './sqlserver-poll';
import type { PollDriver, DuePollSync, CdcPollResult } from './cdc-poll-driver';

const LOG = '[CDCPoll:mssql]';

export class SqlServerPollDriver implements PollDriver {
  private readonly conns = new Map<string, MssqlConn>();

  async pollSync(sync: DuePollSync): Promise<CdcPollResult> {
    const captureInstance = sync.config?.sqlserver_capture_instance;
    if (!captureInstance) {
      workerLogger.warn({ syncId: sync.id }, `${LOG} missing capture instance — skipping`);
      return { status: 'idle', newCursor: sync.confirmed_lsn, count: 0 };
    }
    let conn: MssqlConn;
    try {
      conn = await this.getConn(sync.credential_id, sync.workspace_id);
    } catch (err) {
      this.dropConn(sync.credential_id);
      throw err;
    }
    try {
      const res = await pollSqlServerOnce({
        conn,
        datasetId: sync.output_dataset_id,
        captureInstance,
        schemaColumns: sync.schema_columns ?? [],
        cursorHex: sync.confirmed_lsn,
      });
      return { status: res.status, newCursor: res.newCursorHex, count: res.count };
    } catch (err) {
      this.dropConn(sync.credential_id); // assume transient (network / pool) → reconnect next tick
      throw err;
    }
  }

  async closeAll(): Promise<void> {
    const conns = [...this.conns.values()];
    this.conns.clear();
    await Promise.all(conns.map((c) => c.close().catch(() => {})));
  }

  private async getConn(credentialId: string, workspaceId: string): Promise<MssqlConn> {
    const cached = this.conns.get(credentialId);
    if (cached) return cached;
    const creds = await loadSourceCreds(credentialId, workspaceId);
    const conn = await createMssqlConn(creds);
    this.conns.set(credentialId, conn);
    return conn;
  }

  private dropConn(credentialId: string): void {
    const c = this.conns.get(credentialId);
    if (c) { this.conns.delete(credentialId); void c.close().catch(() => {}); }
  }
}
