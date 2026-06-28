// lib/workers/cdc/state.ts
// State-machine transitions for a CDC activation. Writes the canonical status
// to cdc_sync_runs (one row per activation) and denormalises the live stream
// state onto cdc_syncs (so the source's CDC syncs tab renders without a join).
// Mirrors the claim/finalise discipline of the table-export worker.

import { workerDb } from '@/lib/db/worker-pool';
import type { CdcSyncErrorCode } from './errors';

export type StreamState = 'inactive' | 'snapshotting' | 'streaming' | 'failed' | 'stopped';

/** Claim the activation run (queued → snapshotting). Only a 'queued' row is
 *  claimable, so a replayed job can't run a second snapshot concurrently. */
export async function claimSnapshotRun(runId: string): Promise<boolean> {
  const r = await workerDb.query(
    `UPDATE cdc_sync_runs
        SET status='snapshotting', started_at=COALESCE(started_at, now()), heartbeat_at=now(), updated_at=now()
      WHERE id=$1 AND status='queued' RETURNING id`,
    [runId],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Snapshot done → the sync is now tailing the WAL. */
export async function markRunStreaming(runId: string, syncId: string, rowsSnapshotted: number, lastLsn: string | null): Promise<void> {
  await workerDb.query(
    `UPDATE cdc_sync_runs
        SET status='streaming', rows_snapshotted=$2, last_lsn=$3, heartbeat_at=now(), updated_at=now()
      WHERE id=$1`,
    [runId, rowsSnapshotted, lastLsn],
  );
  await workerDb.query(
    `UPDATE cdc_syncs
        SET snapshot_completed=true, stream_state='streaming', confirmed_lsn=$2,
            activated_at=COALESCE(activated_at, now()), last_error=NULL, last_event_at=now(), updated_at=now()
      WHERE id=$1`,
    [syncId, lastLsn],
  );
}

/** A committed source transaction was applied to the stream dataset. */
export async function recordStreamProgress(runId: string, syncId: string, eventsDelta: number, lastLsn: string | null): Promise<void> {
  await workerDb.query(
    `UPDATE cdc_sync_runs
        SET events_streamed = events_streamed + $2, last_lsn = COALESCE($3, last_lsn), heartbeat_at=now(), updated_at=now()
      WHERE id=$1`,
    [runId, eventsDelta, lastLsn],
  );
  await workerDb.query(
    `UPDATE cdc_syncs SET confirmed_lsn = COALESCE($2, confirmed_lsn), last_event_at=now(), updated_at=now() WHERE id=$1`,
    [syncId, lastLsn],
  );
}

/** Liveness ping (the subscription is healthy but idle). */
export async function heartbeatRun(runId: string): Promise<void> {
  await workerDb.query(`UPDATE cdc_sync_runs SET heartbeat_at=now() WHERE id=$1`, [runId]);
}

export async function markRunFailed(runId: string, syncId: string, code: CdcSyncErrorCode | 'unknown', message: string): Promise<void> {
  const msg = (message || 'CDC sync failed').slice(0, 2000);
  // Guard the transition so a stale subscription's late fatal can't clobber a
  // newer activation that has already moved this run/sync on (mirrors markRunStopped).
  await workerDb.query(
    `UPDATE cdc_sync_runs SET status='failed', error_code=$2, error_message=$3, finished_at=now(), updated_at=now()
       WHERE id=$1 AND status IN ('queued','snapshotting','streaming')`,
    [runId, code, msg],
  );
  await workerDb.query(
    `UPDATE cdc_syncs SET stream_state='failed', last_error=$2, updated_at=now()
       WHERE id=$1 AND stream_state IN ('snapshotting','streaming')`,
    [syncId, msg],
  );
}

export async function markRunStopped(runId: string, syncId: string): Promise<void> {
  await workerDb.query(
    `UPDATE cdc_sync_runs SET status='stopped', finished_at=now(), updated_at=now() WHERE id=$1 AND status IN ('snapshotting','streaming','queued')`,
    [runId],
  );
  await workerDb.query(
    `UPDATE cdc_syncs SET stream_state='stopped', updated_at=now() WHERE id=$1 AND stream_state IN ('snapshotting','streaming')`,
    [syncId],
  );
}

export async function setSyncStreamState(syncId: string, state: StreamState): Promise<void> {
  await workerDb.query(`UPDATE cdc_syncs SET stream_state=$2, updated_at=now() WHERE id=$1`, [syncId, state]);
}
