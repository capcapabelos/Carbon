// lib/workers/cdc/activate-oracle.ts
// Phase A for Oracle: verify the LogMiner prerequisites (ARCHIVELOG + supplemental
// logging + grants are a source-side DBA responsibility — the Oracle CDC settings
// card is notice-only), materialise the output dataset, take a baseline SCN, run
// the initial snapshot AS OF that SCN, and mark the sync 'streaming'. The live tail
// (Phase B) is the CDC poller mining the redo logs from confirmed_lsn (the SCN).
// Re-activation (snapshot already done) skips the snapshot and resumes from the SCN.

import { workerLogger } from '@/lib/logger';
import { buildCdcDatasetSchema } from './schema';
import { ensureCdcOutputDataset } from './sink';
import { markRunStreaming } from './state';
import type { SourceCreds } from './connection';
import { createOracleConn, oraOwner } from './oracle-connection';
import { assertOraclePrerequisites, getCurrentScn } from './oracle-logminer';
import { runOracleSnapshot } from './oracle-snapshot';
import type { CdcSyncConfig } from './types';

const LOG = '[CDCActivate:oracle]';

export async function activateOracle(runId: string, sync: CdcSyncConfig, creds: SourceCreds): Promise<void> {
  const conn = await createOracleConn(creds);
  try {
    await assertOraclePrerequisites(conn);

    const datasetSchema = buildCdcDatasetSchema(sync.schema_columns ?? [], sync.primary_keys ?? []);
    const { datasetId } = await ensureCdcOutputDataset(sync, datasetSchema);

    // Re-activation: resume mining from the existing SCN cursor (no re-snapshot).
    if (sync.snapshot_completed && sync.confirmed_lsn) {
      await markRunStreaming(runId, sync.id, 0, sync.confirmed_lsn);
      workerLogger.info({ runId, syncId: sync.id }, `${LOG} re-activated — resuming mining from cursor`);
      return;
    }

    // First activation: baseline = current SCN BEFORE the snapshot. Changes after
    // it are mined; changes before it are in the snapshot (overlap is harmless).
    const baselineScn = await getCurrentScn(conn);
    const owner = oraOwner(sync.table_schema, conn.user);
    const rows = await runOracleSnapshot({
      runId,
      conn,
      owner,
      table: sync.table_name,
      schemaColumns: sync.schema_columns ?? [],
      primaryKeys: sync.primary_keys ?? [],
      datasetId,
      baselineScn,
    });
    await markRunStreaming(runId, sync.id, rows, baselineScn);
    workerLogger.info({ runId, syncId: sync.id, rows, baselineScn }, `${LOG} activated — now mining`);
  } finally {
    await conn.close();
  }
}
