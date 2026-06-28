// lib/workers/cdc/activate-postgres.ts
// Phase A for PostgreSQL: resolve the per-sync slot + publication, validate the
// logical-replication prerequisites, ensure the slot (pgoutput) + publication,
// materialise the output dataset, run the initial snapshot (only on a freshly
// created slot — re-activation resumes the WAL tail from the slot's confirmed
// LSN), and mark the sync 'streaming' so the CDC manager picks up the live tail.

import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { CdcSyncError } from './errors';
import { createSourcePool, type SourceCreds } from './connection';
import { assertPrerequisites, ensureSlot, ensurePublication, slotInfo } from './slot';
import { buildCdcDatasetSchema } from './schema';
import { ensureCdcOutputDataset } from './sink';
import { runSnapshot } from './snapshot';
import { markRunStreaming } from './state';
import type { CdcSyncConfig } from './types';

const LOG = '[CDCActivate:pg]';

const shortId = (id: string) => id.replace(/-/g, '').slice(0, 24).toLowerCase();
const defaultSlotName = (id: string) => `node_cdc_${shortId(id)}`;
const defaultPubName = (id: string) => `node_cdc_pub_${shortId(id)}`;

async function loadAutoCreate(workspaceId: string, credentialId: string): Promise<{ autoCreate: boolean; publication: string | null }> {
  const r = await workerDb.query<{ auto_create_publication: boolean; publication_name: string | null }>(
    `SELECT auto_create_publication, publication_name FROM cdc_source_settings WHERE workspace_id=$1 AND credential_id=$2`,
    [workspaceId, credentialId],
  );
  const row = r.rows[0];
  // No settings row → default to auto-create so the first activation works
  // without the user pre-provisioning a publication.
  if (!row) return { autoCreate: true, publication: null };
  return { autoCreate: !!row.auto_create_publication, publication: row.publication_name };
}

export async function activatePostgres(runId: string, sync: CdcSyncConfig, creds: SourceCreds): Promise<void> {
  const settings = await loadAutoCreate(sync.workspace_id, sync.credential_id as string);
  const slotName = sync.slot_name || defaultSlotName(sync.id);
  const pubName = sync.publication_name || (settings.autoCreate ? defaultPubName(sync.id) : settings.publication);
  if (!pubName) {
    throw new CdcSyncError('publication_failed', 'No publication configured and auto-create is off. Set a publication name in CDC settings or enable auto-create.');
  }
  await workerDb.query(`UPDATE cdc_syncs SET slot_name=$2, publication_name=$3, updated_at=now() WHERE id=$1`, [sync.id, slotName, pubName]);

  const sourcePool = createSourcePool(creds);
  try {
    await assertPrerequisites(sourcePool);
    const slot = await ensureSlot(sourcePool, slotName);
    await ensurePublication(sourcePool, pubName, sync.table_schema, sync.table_name, settings.autoCreate);

    const datasetSchema = buildCdcDatasetSchema(sync.schema_columns ?? [], sync.primary_keys ?? []);
    const { datasetId } = await ensureCdcOutputDataset(sync, datasetSchema);

    let rows = 0;
    let resumeLsn = slot.snapshotLsn;
    if (slot.created) {
      rows = await runSnapshot({
        runId,
        sourcePool,
        schema: sync.table_schema,
        table: sync.table_name,
        schemaColumns: sync.schema_columns ?? [],
        datasetId,
        snapshotLsn: slot.snapshotLsn,
      });
    } else {
      const info = await slotInfo(sourcePool, slotName);
      resumeLsn = info?.confirmedLsn ?? null;
    }

    await markRunStreaming(runId, sync.id, rows, resumeLsn);
    workerLogger.info({ runId, syncId: sync.id, rows, slot: slotName }, `${LOG} activated — now streaming`);
  } finally {
    await sourcePool.end().catch(() => {});
  }
}
