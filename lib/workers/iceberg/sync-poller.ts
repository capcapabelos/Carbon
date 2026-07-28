// lib/workers/iceberg/sync-poller.ts
/**
 * Iceberg Sync Poller — Stage 0a dual-write trigger.
 *
 * Follows the platform's writer-agnostic commit ledger
 * (`dataset_transactions_all`, the union of dataset_transactions +
 * sdk_dataset_transactions + pipeline_build_transactions) and enqueues
 * exactly one publish per committed dataset onto the `iceberg-sync` queue.
 * The iceberg-sync-worker then calls ml-runner to write the Iceberg snapshot.
 *
 * Why poll the ledger instead of hooking writes: every write path — Node
 * writers, in-Postgres SDK RPCs, pipeline builds — ends in a committed
 * ledger row, so one poller catches them all with zero hot-path overhead.
 * Postgres stays the source of truth; a publish is a full OVERWRITE, so a
 * missed/failed publish self-heals on the dataset's next commit (or the
 * Phase 3 backfill).
 *
 * Pattern mirrors lib/workers/polling/polling-scheduler.ts: a 1-minute
 * node-cron tick guarded by a Redis distributed lock, reading + writing
 * through the worker pg pool.
 */

import { Queue } from 'bullmq';
import * as cron from 'node-cron';
import { getRedisConnection, getSchedulerConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, JobPriority } from '@/lib/queues/definitions';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONFIG
// ============================================================================

const LOCK_KEY = 'iceberg-sync-poller:lock';
// Below the 60s tick so a crashed holder's lock expires before the next tick.
const LOCK_TTL_MS = 55_000;
// Ledger rows consumed per cycle. A larger backlog drains across ticks.
const BATCH_SIZE = 500;
// Let a transaction that commits with an earlier timestamp but becomes visible
// slightly later land in a later window rather than be skipped by the cursor.
const SAFETY_LAG_MS = 5_000;

// ============================================================================
// QUEUE (local, like polling-scheduler)
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAMES.ICEBERG_SYNC, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        priority: JobPriority.LOW,
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
      },
      prefix: 'bull',
    });
    queue.on('error', (e) => workerLogger.error({ error: e.message }, '[ICEBERG] queue error'));
  }
  return queue;
}

// ============================================================================
// DISTRIBUTED LOCK (Redis — getSchedulerConnection)
// ============================================================================

async function acquireLock(): Promise<boolean> {
  try {
    const redis = getSchedulerConnection();
    const r = await redis.set(LOCK_KEY, Date.now().toString(), 'PX', LOCK_TTL_MS, 'NX');
    return r === 'OK';
  } catch {
    return false;
  }
}

async function releaseLock(): Promise<void> {
  try {
    await getSchedulerConnection().del(LOCK_KEY);
  } catch {
    /* best effort */
  }
}

// ============================================================================
// CURSOR — singleton watermark over the commit ledger
// ============================================================================

interface Cursor {
  lastCommittedAt: string;
  lastTransactionId: string | null;
}

async function readCursor(): Promise<Cursor> {
  const { rows } = await workerDb.query<{
    last_committed_at: string;
    last_transaction_id: string | null;
  }>(
    `SELECT last_committed_at, last_transaction_id
       FROM iceberg_sync_cursor
      WHERE id = 'singleton'`,
  );
  const r = rows[0];
  return {
    lastCommittedAt: r?.last_committed_at ?? '-infinity',
    lastTransactionId: r?.last_transaction_id ?? null,
  };
}

async function advanceCursor(committedAt: string, transactionId: string): Promise<void> {
  await workerDb.query(
    `UPDATE iceberg_sync_cursor
        SET last_committed_at = $1, last_transaction_id = $2, updated_at = now()
      WHERE id = 'singleton'`,
    [committedAt, transactionId],
  );
}

// ============================================================================
// LEDGER READ
// ============================================================================

interface LedgerCommit {
  transaction_id: string;
  dataset_id: string;
  workspace_id: string | null;
  committed_at: string;
  /** True when the txn was written iceberg-native (its snapshot is already in R2).
   *  Such txns are carried through so the cursor advances past them, but never
   *  enqueued — mirroring one would read the empty dataset_rows and overwrite the
   *  R2 snapshot with 0 rows. */
  is_native: boolean;
}

/**
 * Committed ledger rows in `(cursor, now() - lag]`, ordered by the composite
 * `(committed_at, transaction_id)` so ties can't be skipped.
 *
 * The tuple cursor is expressed as two OR'd clauses (not a row-value `>`)
 * specifically so a NULL `last_transaction_id` on the seeded cursor degrades
 * cleanly to a plain `committed_at > '-infinity'` scan on the first run.
 *
 * Ephemeral pipeline checkpoints don't emit ledger transactions, so they're
 * naturally excluded; we still JOIN datasets to drop deleted / non-active
 * rows and to carry workspace_id onto the job.
 */
async function fetchCommittedSince(cursor: Cursor, limit: number): Promise<LedgerCommit[]> {
  const { rows } = await workerDb.query<LedgerCommit>(
    `SELECT dt.transaction_id, dt.dataset_id, d.workspace_id, dt.committed_at,
            -- Stage 0c skip signal: an iceberg-native write stamps sink='iceberg_native'
            -- on its dataset_transactions row (atomic with the commit) and has ALREADY
            -- written its snapshot to R2, leaving dataset_rows EMPTY. The mirror must
            -- never re-publish such a txn — reading the empty dataset_rows would
            -- overwrite the R2 snapshot with 0 rows.
            --
            -- ⚠️ La versión anterior solo miraba el sello de LA PROPIA txn, y razonaba:
            -- "sink lives on dataset_transactions only; sdk / pipeline txns never match
            -- (always PG)". Esa premisa era cierta al escribirla y dejó de serlo cuando
            -- "manual.table" pasó a defaultMode=iceberg_native: su route inserta SIEMPRE
            -- una fila en "pipeline_build_transactions" (tabla que ni siquiera TIENE
            -- columna metadata donde estampar el sink), en ambos brazos. Resultado:
            -- is_native=false → publishable → overwrite de 0 filas sobre una tabla con
            -- datos. Mismo patrón latente en el canary de "pipeline.output".
            --
            -- El sello se busca ahora POR DATASET, no por txn: si un dataset ha escrito
            -- nativo alguna vez, sus filas viven en R2 y el mirror PG→Iceberg no tiene
            -- nada legítimo que publicar sobre él, venga la txn de la tabla que venga.
            -- Sobre-aproximación DELIBERADA: el peor caso es dejar de espejar un dataset
            -- (recuperable), frente a destruirlo (no recuperable).
            --
            -- Se SELECCIONA la bandera (no se filtra por ella) para que estas txns sigan
            -- avanzando el cursor; runIcebergSyncCycle las descarta antes de encolar.
            EXISTS (
              SELECT 1 FROM dataset_transactions ndt
               WHERE ndt.dataset_id = dt.dataset_id
                 AND ndt.metadata->>'sink' = 'iceberg_native'
            ) AS is_native
       FROM dataset_transactions_all dt
       JOIN datasets d ON d.id = dt.dataset_id
      WHERE dt.status = 'committed'
        AND dt.committed_at IS NOT NULL
        AND dt.committed_at <= now() - (($3)::text || ' milliseconds')::interval
        AND (
              dt.committed_at > $1::timestamptz
              OR (dt.committed_at = $1::timestamptz AND dt.transaction_id > $2::uuid)
            )
        AND d.status = 'active'
      ORDER BY dt.committed_at ASC, dt.transaction_id ASC
      LIMIT $4`,
    [cursor.lastCommittedAt, cursor.lastTransactionId, String(SAFETY_LAG_MS), limit],
  );
  return rows;
}

/**
 * Collapse to the LATEST commit per dataset. The input is ascending by
 * `(committed_at, transaction_id)`, so the last row seen for each dataset is
 * its newest commit in this window — and since a publish overwrites the whole
 * dataset, that single publish covers every commit collapsed here.
 */
function dedupeByDataset(commits: LedgerCommit[]): LedgerCommit[] {
  const byDataset = new Map<string, LedgerCommit>();
  for (const c of commits) byDataset.set(c.dataset_id, c);
  return [...byDataset.values()];
}

// ============================================================================
// ENQUEUE
// ============================================================================

async function enqueuePublish(c: LedgerCommit): Promise<void> {
  // Idempotent audit row. The partial unique index is on
  // (dataset_id, pg_transaction_id) WHERE pg_transaction_id IS NOT NULL, so we
  // mirror that predicate on the conflict target for inference.
  await workerDb.query(
    `INSERT INTO iceberg_sync_log (dataset_id, pg_transaction_id, workspace_id, status)
     VALUES ($1, $2, $3, 'pending')
     ON CONFLICT (dataset_id, pg_transaction_id)
       WHERE pg_transaction_id IS NOT NULL
       DO NOTHING`,
    [c.dataset_id, c.transaction_id, c.workspace_id],
  );

  // jobId dedups against a second poller replica racing the same window.
  await getQueue().add(
    'publish',
    {
      datasetId: c.dataset_id,
      workspaceId: c.workspace_id,
      pgTransactionId: c.transaction_id,
    },
    { jobId: `iceberg-${c.dataset_id}-${c.transaction_id}` },
  );
}

// ============================================================================
// MAIN CYCLE
// ============================================================================

export async function runIcebergSyncCycle(): Promise<{
  scanned: number;
  datasets: number;
  enqueued: number;
}> {
  const stats = { scanned: 0, datasets: 0, enqueued: 0 };

  if (!(await acquireLock())) {
    workerLogger.debug({}, '⏭️ [ICEBERG] another instance holds the lock');
    return stats;
  }

  try {
    const cursor = await readCursor();
    const commits = await fetchCommittedSince(cursor, BATCH_SIZE);
    stats.scanned = commits.length;
    if (commits.length === 0) {
      workerLogger.debug({}, '😴 [ICEBERG] nothing new');
      return stats;
    }

    // Drop iceberg-native txns: their snapshot is already in R2 (the writer wrote it
    // and stamped the txn). They remain in `commits` so the cursor advances past them
    // below — critical now that native is the default and most txns are native, or the
    // cursor would stall and rescan an ever-growing window.
    const publishable = commits.filter((c) => !c.is_native);
    const nativeSkipped = commits.length - publishable.length;
    const deduped = dedupeByDataset(publishable);
    stats.datasets = deduped.length;
    if (nativeSkipped > 0) {
      workerLogger.debug({ nativeSkipped }, '⏭️ [ICEBERG] skipped iceberg-native txns (already in R2)');
    }

    for (const c of deduped) {
      try {
        await enqueuePublish(c);
        stats.enqueued++;
      } catch (err: any) {
        workerLogger.error(
          { error: err.message, datasetId: c.dataset_id },
          '❌ [ICEBERG] enqueue failed',
        );
      }
    }

    // Always advance the cursor to the batch max — even if some enqueues
    // failed. Holding the cursor on a permanently-failing dataset would wedge
    // the ENTIRE pipeline (head-of-line blocking, no poison-pill path). Failed
    // datasets leave a 'pending' iceberg_sync_log row (recovered by the Phase 4
    // retry sweep) and self-heal on their next commit (publish is idempotent
    // overwrite). Liveness > per-cycle guaranteed delivery.
    const last = commits[commits.length - 1];
    await advanceCursor(last.committed_at, last.transaction_id);
    const failed = stats.datasets - stats.enqueued;
    if (failed > 0) {
      workerLogger.warn(
        { ...stats, failed },
        '⚠️ [ICEBERG] some enqueues failed — cursor advanced; pending rows await retry',
      );
    } else {
      workerLogger.info(stats, '✅ [ICEBERG] poll cycle complete');
    }
  } finally {
    await releaseLock();
  }

  return stats;
}

// ============================================================================
// CRON LIFECYCLE
// ============================================================================

let task: ReturnType<typeof cron.schedule> | null = null;

export function startIcebergSyncPoller(cronExpression: string = '* * * * *'): void {
  if (task) {
    workerLogger.warn({}, '[ICEBERG] poller already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runIcebergSyncCycle().catch((e) =>
        workerLogger.error({ error: e.message }, '[ICEBERG] cycle error'),
      );
    },
    { timezone: 'UTC' },
  );
  workerLogger.info({ cronExpression }, '⏰ [ICEBERG] sync poller started (Stage 0a)');
}

export function stopIcebergSyncPoller(): void {
  if (task) {
    task.stop();
    task = null;
    workerLogger.info({}, '⏰ [ICEBERG] sync poller stopped');
  }
}

export async function closeIcebergSyncPoller(): Promise<void> {
  stopIcebergSyncPoller();
  if (queue) {
    await queue.close();
    queue = null;
  }
}

export default {
  startIcebergSyncPoller,
  stopIcebergSyncPoller,
  closeIcebergSyncPoller,
  runIcebergSyncCycle,
};
