// lib/workers/cdc/activate.ts
// Phase A dispatcher — the run-to-completion activation of one CDC sync. Shared
// shell: claim the run (idempotent), load the sync config + the workspace-scoped
// credential, then delegate to the per-mechanism activation (PostgreSQL logical
// replication vs SQL Server Change Data Capture). Failures land as a structured
// error on cdc_sync_runs. Mirrors the claim/execute/finalise shape of runExport.

import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { CdcSyncError, asCdcSyncError } from './errors';
import { loadSourceCreds } from './connection';
import { getCdcSourceProfile } from '@/lib/cdc/source-profiles';
import { claimSnapshotRun, markRunFailed } from './state';
import { activatePostgres } from './activate-postgres';
import { activateSqlServer } from './activate-sqlserver';
import { activateOracle } from './activate-oracle';
import { activateMysql } from './activate-mysql';
import type { CdcSyncConfig } from './types';

const LOG = '[CDCActivate]';

async function loadSync(syncId: string): Promise<CdcSyncConfig | null> {
  const r = await workerDb.query<CdcSyncConfig>(
    `SELECT id, workspace_id, created_by, service, credential_id,
            table_schema, table_name, sync_resource_id,
            schema_columns, primary_keys, slot_name, publication_name, confirmed_lsn,
            output_dataset_name, output_dataset_id, output_dataset_file_id,
            output_project_id, output_folder_id, snapshot_completed, config
       FROM cdc_syncs WHERE id=$1 AND state='active'`,
    [syncId],
  );
  return r.rows[0] ?? null;
}

/** Activate a CDC sync. Idempotent via the run claim — a replayed job no-ops. */
export async function runActivation(runId: string, syncId: string): Promise<void> {
  if (!(await claimSnapshotRun(runId))) {
    workerLogger.info({ runId }, `${LOG} run not claimable (not queued) — skip`);
    return;
  }

  try {
    const sync = await loadSync(syncId);
    if (!sync) throw new CdcSyncError('config_invalid', 'CDC sync not found or archived.');
    if (!sync.credential_id) throw new CdcSyncError('config_invalid', 'CDC sync has no source connection.');
    if (!sync.table_name) throw new CdcSyncError('config_invalid', 'CDC sync has no captured table.');

    const creds = await loadSourceCreds(sync.credential_id, sync.workspace_id);

    const kind = getCdcSourceProfile(sync.service).kind;
    if (kind === 'sqlserver') {
      await activateSqlServer(runId, sync, creds);
    } else if (kind === 'oracle') {
      await activateOracle(runId, sync, creds);
    } else if (kind === 'mysql') {
      await activateMysql(runId, sync, creds);
    } else {
      await activatePostgres(runId, sync, creds);
    }
  } catch (err) {
    const e = asCdcSyncError(err);
    await markRunFailed(runId, syncId, e.code, e.message);
    workerLogger.error({ runId, syncId, code: e.code, error: e.message }, `${LOG} activation failed`);
  }
}
