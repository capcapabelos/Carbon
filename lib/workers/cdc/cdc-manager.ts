// lib/workers/cdc/cdc-manager.ts
// Phase B owner for the STREAMING CDC mechanisms — PostgreSQL (pgoutput over a
// replication slot) and MySQL (binlog). Both hold a live replication connection
// per sync, and only one consumer may stream a given sync across the worker fleet
// (a Postgres slot admits exactly one; a MySQL replica's server_id must be unique).
// This manager elects a single leader via a renewable Redis lock and, while
// leader, reconciles one StreamSubscription per snapshot-complete 'streaming'
// sync, building the right kind via createStreamSubscription. On crash the lock
// expires, another replica becomes leader, and subscriptions resume from
// confirmed_lsn (Postgres slot LSN / MySQL binlog file:position; the changelog
// dedups any re-delivery). SQL Server / Oracle are POLLED, not here (cdc-poller).

import crypto from 'node:crypto';
import { getSchedulerConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { getCdcSourceProfile } from '@/lib/cdc/source-profiles';
import { loadSourceCreds } from './connection';
import { createStreamSubscription, type StreamSubscription } from './stream-driver';
import type { CdcSchemaCol } from './schema';

const LOG = '[CDCManager]';
const LEADER_KEY = 'cdc:manager:leader';
const LEADER_TTL_MS = 30_000;   // > TICK_MS so leadership stays continuous between ticks
const TICK_MS = 10_000;
const BACKOFF_BASE_MS = 30_000; // start() failure backoff (×count, capped) — no hot-loop
const BACKOFF_MAX_MS = 5 * 60_000;
const STALE_SNAPSHOT_SQL_INTERVAL = "interval '5 minutes'"; // crashed-mid-snapshot reaper window

interface DesiredSync {
  id: string;
  workspace_id: string;
  credential_id: string;
  service: string;
  slot_name: string | null;
  publication_name: string | null;
  table_schema: string | null;
  table_name: string;
  confirmed_lsn: string | null;
  output_dataset_id: string;
  schema_columns: CdcSchemaCol[];
  run_id: string | null;
}

class CdcManager {
  private readonly instanceId = crypto.randomUUID();
  private readonly subs = new Map<string, StreamSubscription>();
  // Per-sync start() backoff so a persistently-failing start (bad creds, slot
  // wedged) doesn't retry every tick.
  private readonly backoff = new Map<string, { count: number; nextAttempt: number }>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private isLeader = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, TICK_MS);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    await this.stopAll();
    if (this.isLeader) await this.releaseLeader();
    this.isLeader = false;
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const leader = await this.acquireOrRenew();
      if (!leader) {
        if (this.subs.size > 0) {
          workerLogger.info({ subs: this.subs.size }, `${LOG} lost leadership — stopping subscriptions`);
          await this.stopAll();
        }
        this.isLeader = false;
        return;
      }
      this.isLeader = true;
      await this.reapStale();
      await this.reconcile();
    } catch (err: any) {
      workerLogger.error({ error: err?.message }, `${LOG} tick error`);
    } finally {
      this.ticking = false;
    }
  }

  // Activations that died mid-snapshot (process crash) leave a run stuck in
  // 'snapshotting' with a stale heartbeat. The manager only streams 'streaming'
  // runs, so flip the stalled ones to 'failed' → the UI offers Retry.
  private async reapStale(): Promise<void> {
    const reason = 'Activation stalled (worker restarted mid-snapshot). Retry the sync.';
    await workerDb.query(
      `UPDATE cdc_sync_runs SET status='failed', error_code='stream_failed', error_message=$1, finished_at=now(), updated_at=now()
         WHERE status='snapshotting' AND heartbeat_at < now() - ${STALE_SNAPSHOT_SQL_INTERVAL}`,
      [reason],
    );
    await workerDb.query(
      `UPDATE cdc_syncs SET stream_state='failed', last_error=$1, updated_at=now()
         WHERE stream_state='snapshotting'
           AND NOT EXISTS (SELECT 1 FROM cdc_sync_runs r
                             WHERE r.cdc_sync_id = cdc_syncs.id
                               AND r.status IN ('queued','snapshotting','streaming'))`,
      [reason],
    );
  }

  // Single-leader election: acquire when free (NX), or renew if we still own it.
  private async acquireOrRenew(): Promise<boolean> {
    const r = getSchedulerConnection();
    const got = await r.set(LEADER_KEY, this.instanceId, 'PX', LEADER_TTL_MS, 'NX');
    if (got === 'OK') return true;
    const cur = await r.get(LEADER_KEY);
    if (cur !== this.instanceId) return false;
    // Renew with XX — it returns null if another instance grabbed the key in the
    // TOCTOU window between the GET above and here, in which case we are NOT the
    // leader. Trust the renewal result, never assume it succeeded.
    const renewed = await r.set(LEADER_KEY, this.instanceId, 'PX', LEADER_TTL_MS, 'XX');
    return renewed === 'OK';
  }

  private async releaseLeader(): Promise<void> {
    try {
      const r = getSchedulerConnection();
      const cur = await r.get(LEADER_KEY);
      if (cur === this.instanceId) await r.del(LEADER_KEY);
    } catch { /* ignore */ }
  }

  private async reconcile(): Promise<void> {
    const { rows } = await workerDb.query<DesiredSync>(
      `SELECT s.id, s.workspace_id, s.credential_id, s.service, s.slot_name, s.publication_name,
              s.table_schema, s.table_name, s.confirmed_lsn, s.output_dataset_id, s.schema_columns,
              (SELECT r.id FROM cdc_sync_runs r
                 WHERE r.cdc_sync_id = s.id AND r.status = 'streaming'
                 ORDER BY r.created_at DESC LIMIT 1) AS run_id
         FROM cdc_syncs s
        WHERE s.state = 'active' AND s.snapshot_completed = true AND s.stream_state = 'streaming'
          AND lower(coalesce(s.service, '')) IN ('postgres', 'postgresql', 'mysql')`,
    );
    const desired = new Map<string, DesiredSync>();
    for (const d of rows) {
      if (!d.run_id || !d.output_dataset_id || !d.credential_id) continue;
      // Postgres additionally needs its slot + publication resolved; MySQL streams
      // off the binlog with no slot/publication.
      const kind = getCdcSourceProfile(d.service).kind;
      if (kind === 'postgres' && (!d.slot_name || !d.publication_name)) continue;
      desired.set(d.id, d);
    }

    // Stop subscriptions no longer desired (archived / stopped / failed / deleted).
    for (const [id, sub] of this.subs) {
      if (!desired.has(id)) {
        await sub.stop().catch(() => {});
        this.subs.delete(id);
        workerLogger.info({ syncId: id }, `${LOG} stopped subscription (no longer streaming)`);
      }
    }
    // Drop backoff bookkeeping for syncs that are no longer desired.
    for (const id of [...this.backoff.keys()]) if (!desired.has(id)) this.backoff.delete(id);

    // Start subscriptions newly desired (or restart after a transient drop).
    const now = Date.now();
    for (const [id, d] of desired) {
      if (this.subs.has(id)) continue;
      const bo = this.backoff.get(id);
      if (bo && now < bo.nextAttempt) continue; // backing off after repeated start failures
      try {
        const creds = await loadSourceCreds(d.credential_id, d.workspace_id);
        const kind = getCdcSourceProfile(d.service).kind;
        const sub = createStreamSubscription(kind, {
          runId: d.run_id as string,
          syncId: id,
          creds,
          datasetId: d.output_dataset_id,
          schemaColumns: d.schema_columns ?? [],
          slotName: d.slot_name,
          publicationName: d.publication_name,
          schema: d.table_schema,
          table: d.table_name,
          cursor: d.confirmed_lsn,
          // Failed after a successful start (e.g. a stream drop) → drop it AND back
          // off, so a subscription that dies right after starting can't hot-loop.
          onFatal: () => { this.subs.delete(id); this.bumpBackoff(id); },
        });
        await sub.start();
        this.subs.set(id, sub);
        this.backoff.delete(id);
        workerLogger.info({ syncId: id, kind }, `${LOG} started subscription`);
      } catch (err: any) {
        this.bumpBackoff(id);
        workerLogger.error({ syncId: id, error: err?.message }, `${LOG} failed to start subscription`);
      }
    }
  }

  // Escalating per-sync backoff (×count, capped) used on both a failed start and a
  // post-start fatal, so a wedged subscription doesn't retry every tick.
  private bumpBackoff(id: string): void {
    const count = (this.backoff.get(id)?.count ?? 0) + 1;
    this.backoff.set(id, { count, nextAttempt: Date.now() + Math.min(BACKOFF_BASE_MS * count, BACKOFF_MAX_MS) });
  }

  private async stopAll(): Promise<void> {
    const subs = [...this.subs.values()];
    this.subs.clear();
    await Promise.all(subs.map((s) => s.stop().catch(() => {})));
  }
}

let manager: CdcManager | null = null;

export function startCdcManager(): void {
  if (manager) return;
  manager = new CdcManager();
  manager.start();
  workerLogger.info(`${LOG} started (leader-elected streaming tail — Postgres WAL + MySQL binlog)`);
}

export async function stopCdcManager(): Promise<void> {
  if (manager) {
    await manager.stop();
    manager = null;
  }
}
