// lib/workers/cdc/cdc-poller.ts
// Phase B for the polling CDC mechanisms (SQL Server change tables + Oracle
// LogMiner). A single tick (gated by a Redis lock so only one replica polls)
// walks every active polling CDC sync and dispatches it to the mechanism's
// PollDriver, then advances the cursor (cdc_syncs.confirmed_lsn) / fails the run
// on a retention gap. Streaming Postgres syncs are owned by the cdc-manager, not
// here. Mirrors the polling-scheduler distributed-lock pattern.

import crypto from 'node:crypto';
import { getSchedulerConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { getCdcSourceProfile } from '@/lib/cdc/source-profiles';
import { recordStreamProgress, heartbeatRun, markRunFailed } from './state';
import { SqlServerPollDriver } from './sqlserver-poll-driver';
import { OraclePollDriver } from './oracle-poll-driver';
import type { PollDriver, DuePollSync } from './cdc-poll-driver';

const LOG = '[CDCPoller]';
const LOCK_KEY = 'cdc:poll:lock';
const LOCK_TTL_MS = 30_000;
const TICK_MS = 5_000;

class CdcPoller {
  private readonly instanceId = crypto.randomUUID();
  private readonly sqlserver = new SqlServerPollDriver();
  private readonly oracle = new OraclePollDriver();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, TICK_MS);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    await Promise.all([this.sqlserver.closeAll(), this.oracle.closeAll()]);
  }

  private driverFor(service: string): PollDriver | null {
    const kind = getCdcSourceProfile(service).kind;
    if (kind === 'sqlserver') return this.sqlserver;
    if (kind === 'oracle') return this.oracle;
    return null; // postgres streams via the manager, not here
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (!(await this.acquire())) return; // another replica owns this tick
      try {
        const due = await this.loadDue();
        for (const s of due) {
          if (!s.run_id || !s.output_dataset_id) continue;
          const driver = this.driverFor(s.service);
          if (!driver) continue;
          await this.pollOne(s, driver);
        }
      } finally {
        await this.release();
      }
    } catch (err: any) {
      workerLogger.error({ error: err?.message }, `${LOG} tick error`);
    } finally {
      this.ticking = false;
    }
  }

  private async pollOne(s: DuePollSync, driver: PollDriver): Promise<void> {
    try {
      const res = await driver.pollSync(s);
      if (res.status === 'retention') {
        await markRunFailed(s.run_id as string, s.id, 'stream_failed',
          'The CDC retention window was exceeded — changes since the last sync were no longer available on the source. Delete and re-create the sync to re-snapshot.');
        return;
      }
      if (res.status === 'ok') {
        await recordStreamProgress(s.run_id as string, s.id, res.count, res.newCursor);
      } else {
        await heartbeatRun(s.run_id as string).catch(() => {});
      }
    } catch (err: any) {
      // Transient (the driver dropped its connection) — stay 'streaming', retry next tick.
      workerLogger.warn({ syncId: s.id, service: s.service, error: err?.message }, `${LOG} poll failed — will retry next tick`);
    }
  }

  private async loadDue(): Promise<DuePollSync[]> {
    const { rows } = await workerDb.query<DuePollSync>(
      `SELECT s.id, s.workspace_id, s.credential_id, s.service, s.table_schema, s.table_name,
              s.confirmed_lsn, s.output_dataset_id, s.schema_columns, s.config,
              (SELECT r.id FROM cdc_sync_runs r
                 WHERE r.cdc_sync_id = s.id AND r.status = 'streaming'
                 ORDER BY r.created_at DESC LIMIT 1) AS run_id
         FROM cdc_syncs s
        WHERE s.state = 'active' AND s.snapshot_completed = true AND s.stream_state = 'streaming'
          AND lower(coalesce(s.service, '')) IN ('sqlserver', 'mssql', 'oracle')`,
    );
    return rows;
  }

  private async acquire(): Promise<boolean> {
    const r = getSchedulerConnection();
    const got = await r.set(LOCK_KEY, this.instanceId, 'PX', LOCK_TTL_MS, 'NX');
    return got === 'OK';
  }

  private async release(): Promise<void> {
    try {
      const r = getSchedulerConnection();
      const cur = await r.get(LOCK_KEY);
      if (cur === this.instanceId) await r.del(LOCK_KEY);
    } catch { /* ignore */ }
  }
}

let poller: CdcPoller | null = null;

export function startCdcPoller(): void {
  if (poller) return;
  poller = new CdcPoller();
  poller.start();
  workerLogger.info(`${LOG} started (SQL Server change tables + Oracle LogMiner, ${TICK_MS / 1000}s tick)`);
}

export async function stopCdcPoller(): Promise<void> {
  if (poller) {
    await poller.stop();
    poller = null;
  }
}
