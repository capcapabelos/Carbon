// scripts/backfill-iceberg.ts
// ═══════════════════════════════════════════════════════════════════
// One-shot Iceberg backfill (Stage 0a · Phase 4).
//
// WHY:
//   The commit-ledger poller (lib/workers/iceberg/sync-poller.ts) only sees
//   datasets that emit a row in `dataset_transactions_all`. Datasets created by
//   paths that never commit to the ledger are never published, and a fresh
//   lakehouse needs an initial sweep. This script enqueues a publish for every
//   active dataset, mirroring the poller's enqueue exactly so the two share one
//   idempotency contract.
//
// WHAT IT DOES — for each active dataset:
//   - resolves its latest committed ledger transaction, or a DETERMINISTIC
//     synthetic id for ledger-less datasets (the iceberg_sync_log row and the
//     worker's status updates both match on pg_transaction_id, so it must be
//     non-null and stable across re-runs);
//   - inserts a 'pending' iceberg_sync_log row (ON CONFLICT DO NOTHING);
//   - adds an ICEBERG_SYNC job with the SAME jobId scheme as the poller
//     (`iceberg-<datasetId>-<txn>`) so poller + backfill dedup against each
//     other at the queue level.
//   The running sync-worker writes the snapshot. Publish is an idempotent
//   overwrite → re-running is safe.
//
// FLAGS:
//   --missing-only   skip datasets already published at their latest txn
//   --dry-run        print the plan, enqueue nothing
//   --limit N        cap the number of datasets enqueued
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/backfill-iceberg.ts --missing-only
//   (needs the worker env: worker PG pool + Redis. The sync-worker must be
//    running — locally `npm run workers` with ENABLE_ICEBERG_SYNC=true — to
//    drain the enqueued jobs.)
// ═══════════════════════════════════════════════════════════════════

import { Queue } from 'bullmq';
import { v5 as uuidv5 } from 'uuid';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, JobPriority } from '@/lib/queues/definitions';
import { workerDb } from '@/lib/db/worker-pool';

// Fixed namespace so a ledger-less dataset gets a STABLE synthetic txn across
// re-runs (uuidv5(datasetId, ns) is deterministic) — keeps both the log row and
// the jobId idempotent instead of spawning a fresh publish on every run.
const LEDGERLESS_TXN_NS = '9f1c0b7a-3d2e-4c5b-8a6f-0e1d2c3b4a59';

interface Candidate {
  dataset_id: string;
  workspace_id: string | null;
  latest_txn: string | null;
  already_synced: boolean;
  identity_ready: boolean;
}

function parseArgs(argv: string[]) {
  const missingOnly = argv.includes('--missing-only');
  const dryRun = argv.includes('--dry-run');
  // Fase 2 (WS4): re-snapshot datasets whose latest succeeded snapshot LACKS the
  // identity columns, so the mirror (which now carries identity) backfills them.
  // Unlike --missing-only, this FORCES a re-publish of already-synced-but-
  // identity-less datasets (resets their log row to 'pending').
  const identity = argv.includes('--identity');
  const i = argv.indexOf('--limit');
  const parsed = i >= 0 ? parseInt(argv[i + 1] ?? '', 10) : NaN;
  return { missingOnly, identity, dryRun, limit: Number.isFinite(parsed) ? parsed : null };
}

async function fetchCandidates(): Promise<Candidate[]> {
  const { rows } = await workerDb.query<Candidate>(
    `SELECT d.id AS dataset_id,
            d.workspace_id,
            latest.txn AS latest_txn,
            EXISTS (
              SELECT 1 FROM iceberg_sync_log l
               WHERE l.dataset_id = d.id
                 AND l.status = 'succeeded'
                 AND (latest.txn IS NULL OR l.pg_transaction_id = latest.txn)
            ) AS already_synced,
            EXISTS (
              SELECT 1 FROM iceberg_sync_log l
               WHERE l.dataset_id = d.id
                 AND l.status = 'succeeded'
                 AND l.has_identity = true
                 AND (latest.txn IS NULL OR l.pg_transaction_id = latest.txn)
            ) AS identity_ready
       FROM datasets d
       LEFT JOIN LATERAL (
             SELECT t.transaction_id AS txn
               FROM dataset_transactions_all t
              WHERE t.dataset_id = d.id
                AND t.status = 'committed'
                AND t.committed_at IS NOT NULL
              ORDER BY t.committed_at DESC, t.transaction_id DESC
              LIMIT 1
           ) latest ON true
      WHERE d.status = 'active'
      ORDER BY d.id`,
  );
  return rows;
}

function txnFor(c: Candidate): { txn: string; synthetic: boolean } {
  if (c.latest_txn) return { txn: c.latest_txn, synthetic: false };
  return { txn: uuidv5(c.dataset_id, LEDGERLESS_TXN_NS), synthetic: true };
}

async function main() {
  const { missingOnly, identity, dryRun, limit } = parseArgs(process.argv.slice(2));
  console.log(
    `[iceberg-backfill] start (identity=${identity} missingOnly=${missingOnly} dryRun=${dryRun} limit=${limit ?? '∞'})`,
  );

  const all = await fetchCandidates();
  const eligible = identity
    ? all.filter((c) => !c.identity_ready)
    : missingOnly
      ? all.filter((c) => !c.already_synced)
      : all;
  const candidates = limit !== null ? eligible.slice(0, limit) : eligible;

  console.log(
    `[iceberg-backfill] ${all.length} active dataset(s); ${candidates.length} to enqueue` +
      (identity
        ? ` (--identity: ${all.length - eligible.length} already identity-ready, skipped)`
        : missingOnly
          ? ` (${all.length - eligible.length} already synced, skipped)`
          : ''),
  );

  if (dryRun) {
    for (const c of candidates) {
      const { txn, synthetic } = txnFor(c);
      console.log(`  would enqueue ds=${c.dataset_id} txn=${txn}${synthetic ? ' (synthetic)' : ''}`);
    }
    console.log('[iceberg-backfill] dry run — nothing enqueued');
    process.exit(0);
  }

  const queue = new Queue(QUEUE_NAMES.ICEBERG_SYNC, {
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

  let enqueued = 0;
  let synthetic = 0;
  for (const c of candidates) {
    const { txn, synthetic: isSynthetic } = txnFor(c);
    if (isSynthetic) synthetic++;
    try {
      if (identity) {
        // Force a re-publish: a succeeded-but-identity-less row already exists at
        // this txn, so reset it to 'pending' (the mirror now writes identity). A
        // distinct jobId avoids dedup against the prior completed publish.
        await workerDb.query(
          `INSERT INTO iceberg_sync_log (dataset_id, pg_transaction_id, workspace_id, status, has_identity)
           VALUES ($1, $2, $3, 'pending', false)
           ON CONFLICT (dataset_id, pg_transaction_id)
             WHERE pg_transaction_id IS NOT NULL
             DO UPDATE SET status = 'pending', has_identity = false, finished_at = NULL, error = NULL`,
          [c.dataset_id, txn, c.workspace_id],
        );
      } else {
        await workerDb.query(
          `INSERT INTO iceberg_sync_log (dataset_id, pg_transaction_id, workspace_id, status)
           VALUES ($1, $2, $3, 'pending')
           ON CONFLICT (dataset_id, pg_transaction_id)
             WHERE pg_transaction_id IS NOT NULL
             DO NOTHING`,
          [c.dataset_id, txn, c.workspace_id],
        );
      }
      await queue.add(
        'publish',
        { datasetId: c.dataset_id, workspaceId: c.workspace_id, pgTransactionId: txn },
        { jobId: `iceberg-${c.dataset_id}-${txn}${identity ? '-identity' : ''}` },
      );
      enqueued++;
    } catch (err: any) {
      console.error(`  ✗ ds=${c.dataset_id}: ${err?.message ?? err}`);
    }
  }

  await queue.close();
  console.log(
    `[iceberg-backfill] DONE — enqueued ${enqueued}/${candidates.length} (${synthetic} synthetic-txn / ledger-less)`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[iceberg-backfill] FAILED:', err);
  process.exit(1);
});
