// lib/workers/cdc/activate-sqlserver.ts
// Phase A for SQL Server: ensure Change Data Capture is enabled on the DB + table
// (or verify it), resolve the capture instance, materialise the output dataset,
// take a baseline LSN, run the initial snapshot, and mark the sync 'streaming'.
// SQL Server has no streaming subscription — the live tail (Phase B) is the
// cdc-sqlserver-poller polling the change table from confirmed_lsn. Re-activation
// (snapshot already done) skips the snapshot and resumes polling from the cursor.

import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { buildCdcDatasetSchema } from './schema';
import { ensureCdcOutputDataset } from './sink';
import { markRunStreaming } from './state';
import type { SourceCreds } from './connection';
import { createMssqlConn } from './sqlserver-connection';
import { ensureCdcEnabled, getMaxLsnHex } from './sqlserver-capture';
import { runSqlServerSnapshot } from './sqlserver-snapshot';
import type { CdcSyncConfig } from './types';

const LOG = '[CDCActivate:mssql]';

async function loadIsolation(workspaceId: string, credentialId: string): Promise<string> {
  const r = await workerDb.query<{ config: any }>(
    `SELECT config FROM cdc_source_settings WHERE workspace_id=$1 AND credential_id=$2`,
    [workspaceId, credentialId],
  );
  // The CDC settings card persists the snapshot transaction isolation level here;
  // SNAPSHOT (consistent, non-blocking) is the default when unset.
  return r.rows[0]?.config?.transaction_isolation || 'snapshot';
}

export async function activateSqlServer(runId: string, sync: CdcSyncConfig, creds: SourceCreds): Promise<void> {
  const isolation = await loadIsolation(sync.workspace_id, sync.credential_id as string);
  const conn = await createMssqlConn(creds);
  try {
    const { captureInstance } = await ensureCdcEnabled(conn, sync.table_schema, sync.table_name);

    const datasetSchema = buildCdcDatasetSchema(sync.schema_columns ?? [], sync.primary_keys ?? []);
    const { datasetId } = await ensureCdcOutputDataset(sync, datasetSchema);

    // Persist the capture instance so the poller can address the change table.
    await workerDb.query(
      `UPDATE cdc_syncs SET config = COALESCE(config, '{}'::jsonb) || $2::jsonb, updated_at=now() WHERE id=$1`,
      [sync.id, JSON.stringify({ sqlserver_capture_instance: captureInstance })],
    );

    // Re-activation: the snapshot already ran → resume polling from the existing
    // cursor (re-snapshotting would duplicate the whole table).
    if (sync.snapshot_completed && sync.confirmed_lsn) {
      await markRunStreaming(runId, sync.id, 0, sync.confirmed_lsn);
      workerLogger.info({ runId, syncId: sync.id, captureInstance }, `${LOG} re-activated — resuming poll from cursor`);
      return;
    }

    // First activation: baseline = current max LSN BEFORE the snapshot. Changes
    // after it are polled; changes before it are in the snapshot. Overlap is
    // harmless (at-least-once; the changelog dedups downstream).
    const baselineHex = await getMaxLsnHex(conn);
    const rows = await runSqlServerSnapshot({
      runId,
      conn,
      schema: sync.table_schema,
      table: sync.table_name,
      schemaColumns: sync.schema_columns ?? [],
      primaryKeys: sync.primary_keys ?? [],
      datasetId,
      baselineLsnHex: baselineHex,
      isolation,
    });
    await markRunStreaming(runId, sync.id, rows, baselineHex);
    workerLogger.info({ runId, syncId: sync.id, rows, captureInstance }, `${LOG} activated — now polling`);
  } finally {
    await conn.close();
  }
}
