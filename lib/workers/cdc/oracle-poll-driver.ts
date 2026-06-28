// lib/workers/cdc/oracle-poll-driver.ts
// PollDriver for Oracle LogMiner — caches an oracledb pool per credential and
// mines a sync's redo logs via pollOracleOnce, advancing the SCN cursor.

import { loadSourceCreds } from './connection';
import { createOracleConn, oraOwner, type OracleConn } from './oracle-connection';
import { pollOracleOnce } from './oracle-poll';
import type { PollDriver, DuePollSync, CdcPollResult } from './cdc-poll-driver';

export class OraclePollDriver implements PollDriver {
  private readonly conns = new Map<string, OracleConn>();

  async pollSync(sync: DuePollSync): Promise<CdcPollResult> {
    let conn: OracleConn;
    try {
      conn = await this.getConn(sync.credential_id, sync.workspace_id);
    } catch (err) {
      this.dropConn(sync.credential_id);
      throw err;
    }
    try {
      const res = await pollOracleOnce({
        conn,
        datasetId: sync.output_dataset_id,
        owner: oraOwner(sync.table_schema, conn.user),
        table: sync.table_name,
        schemaColumns: sync.schema_columns ?? [],
        cursorScn: sync.confirmed_lsn,
      });
      return { status: res.status, newCursor: res.newCursor, count: res.count };
    } catch (err) {
      this.dropConn(sync.credential_id);
      throw err;
    }
  }

  async closeAll(): Promise<void> {
    const conns = [...this.conns.values()];
    this.conns.clear();
    await Promise.all(conns.map((c) => c.close().catch(() => {})));
  }

  private async getConn(credentialId: string, workspaceId: string): Promise<OracleConn> {
    const cached = this.conns.get(credentialId);
    if (cached) return cached;
    const creds = await loadSourceCreds(credentialId, workspaceId);
    const conn = await createOracleConn(creds);
    this.conns.set(credentialId, conn);
    return conn;
  }

  private dropConn(credentialId: string): void {
    const c = this.conns.get(credentialId);
    if (c) { this.conns.delete(credentialId); void c.close().catch(() => {}); }
  }
}
