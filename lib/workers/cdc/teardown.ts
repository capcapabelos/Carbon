// lib/workers/cdc/teardown.ts
// Tear down a CDC sync: drop its replication slot (and engine-owned publication)
// on the SOURCE database, then hard-delete the cdc_syncs row. Dropping the slot
// is essential — an orphaned slot pins the source WAL forever. The DELETE API
// soft-archives the sync first (state='archived' + stream_state='stopped') so
// the manager releases the slot's single consumer; this job then drops it (with
// a short retry in case the manager hasn't ticked yet) and removes the config.

import type { Pool } from 'pg';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { loadSourceCreds, createSourcePool } from './connection';
import { dropSlot, dropPublication } from './slot';

const LOG = '[CDCTeardown]';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function dropSlotWithRetry(pool: Pool, slotName: string, attempts = 4): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await dropSlot(pool, slotName);
      return;
    } catch (err: any) {
      // 55006 = slot still active (the manager hasn't released it yet) → wait.
      if (err?.code === '55006' && i < attempts - 1) { await sleep(5_000); continue; }
      throw err;
    }
  }
}

export async function runTeardown(syncId: string): Promise<void> {
  const r = await workerDb.query<{
    id: string; workspace_id: string; credential_id: string | null;
    slot_name: string | null; publication_name: string | null;
  }>(
    `SELECT id, workspace_id, credential_id, slot_name, publication_name FROM cdc_syncs WHERE id=$1`,
    [syncId],
  );
  const sync = r.rows[0];

  if (sync?.credential_id && sync.slot_name) {
    try {
      const creds = await loadSourceCreds(sync.credential_id, sync.workspace_id);
      const pool = createSourcePool(creds);
      try {
        await dropSlotWithRetry(pool, sync.slot_name);
        // Only drop a publication this engine created (node_cdc_pub_*) — never a
        // user-managed one referenced from the CDC settings card.
        if (sync.publication_name && /^node_cdc_pub_/.test(sync.publication_name)) {
          await dropPublication(pool, sync.publication_name).catch(() => {});
        }
      } finally {
        await pool.end().catch(() => {});
      }
    } catch (err: any) {
      workerLogger.warn({ syncId, error: err?.message }, `${LOG} slot drop failed — an orphaned slot may remain on the source`);
    }
  }

  await workerDb.query(`DELETE FROM cdc_syncs WHERE id=$1`, [syncId]);
  workerLogger.info({ syncId }, `${LOG} sync torn down + deleted`);
}
