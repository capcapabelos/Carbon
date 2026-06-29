// scripts/check-iceberg-freshness.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0b · P0 acceptance — validate the CORRECTED freshness oracle on
// real data.
//
// WHY:
//   The naive oracle keyed read-your-writes on
//   `iceberg_sync_log.pg_transaction_id == datasets.current_transaction_id`,
//   but current_transaction_id is written ONLY by SDK/branch RPCs — never by
//   polling-ingest or pipeline-build. That made caughtUp permanently FALSE for
//   the majority of datasets, silently pinning every STRICT reader to Postgres
//   forever (doc 02 §3.2). The corrected oracle (migration 20261225) compares
//   the latest succeeded sync txn against MAX(dataset_transactions_all committed).
//
//   This script PROVES the fix: it samples recent committed datasets from each
//   of the three underlying ledger sources (ingest / pipeline-build / SDK) and
//   prints icebergFreshness() for each. The acceptance bar: an INGEST-written
//   and a PIPELINE-built dataset (once synced) report caughtUp=true — exactly
//   the case the broken oracle would have shown false.
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/check-iceberg-freshness.ts            # auto-sample
//   dotenv -e .env.local -- tsx scripts/check-iceberg-freshness.ts --dataset <uuid> [--dataset <uuid>]
//   (--limit N caps the per-source sample; needs the worker PG pool + the
//    Supabase service env that supabaseAdmin uses for the RPC.)
// ═══════════════════════════════════════════════════════════════════

import { workerDb } from '@/lib/db/worker-pool';
import { icebergFreshness } from '@/lib/lakehouse/freshness';

// Underlying ledger tables unioned by dataset_transactions_all, each labelled by
// the writer class it represents. Queried defensively (try/catch per source).
const LEDGER_SOURCES: Array<{ label: string; table: string }> = [
  { label: 'ingest', table: 'dataset_transactions' },
  { label: 'pipeline', table: 'pipeline_build_transactions' },
  { label: 'sdk', table: 'sdk_dataset_transactions' },
];

function parseArgs(argv: string[]) {
  const datasets: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dataset' && argv[i + 1]) datasets.push(argv[++i]);
  }
  const li = argv.indexOf('--limit');
  const parsed = li >= 0 ? parseInt(argv[li + 1] ?? '', 10) : NaN;
  return { datasets, limit: Number.isFinite(parsed) ? parsed : 3 };
}

async function sampleFromSource(table: string, limit: number): Promise<string[]> {
  try {
    const { rows } = await workerDb.query<{ dataset_id: string }>(
      `SELECT DISTINCT dataset_id
         FROM public.${table}
        WHERE status = 'committed' AND committed_at IS NOT NULL
        ORDER BY dataset_id
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => r.dataset_id);
  } catch (err: any) {
    console.warn(`  (skip ${table}: ${err?.message ?? err})`);
    return [];
  }
}

function short(id: string | null): string {
  return id ? id.slice(0, 8) : '—';
}

async function main() {
  const { datasets, limit } = parseArgs(process.argv.slice(2));

  // Build the (datasetId → source label) work list.
  const labelled = new Map<string, string>();
  if (datasets.length > 0) {
    for (const d of datasets) labelled.set(d, 'explicit');
  } else {
    for (const src of LEDGER_SOURCES) {
      const ids = await sampleFromSource(src.table, limit);
      for (const id of ids) if (!labelled.has(id)) labelled.set(id, src.label);
    }
  }

  if (labelled.size === 0) {
    console.log('[freshness] no datasets to check (no committed ledger rows found).');
    process.exit(0);
  }

  console.log(
    `\n[freshness] checking ${labelled.size} dataset(s) via the corrected oracle\n`,
  );
  console.log('  source    dataset   caughtUp  hasSnap  latestTxn  snapshot');
  console.log('  ' + '─'.repeat(60));

  const bySource = new Map<string, { total: number; caught: number }>();
  for (const [datasetId, label] of labelled) {
    let line: string;
    try {
      const f = await icebergFreshness(datasetId);
      const agg = bySource.get(label) ?? { total: 0, caught: 0 };
      agg.total++;
      if (f.caughtUp) agg.caught++;
      bySource.set(label, agg);
      line = `  ${label.padEnd(9)} ${short(datasetId)}  ${String(f.caughtUp).padEnd(8)}  ${String(
        f.hasSucceededSnapshot,
      ).padEnd(7)}  ${short(f.latestCommittedTxn).padEnd(9)}  ${f.latestSucceededSnapshotId ?? '—'}`;
    } catch (err: any) {
      line = `  ${label.padEnd(9)} ${short(datasetId)}  ERROR: ${err?.message ?? err}`;
    }
    console.log(line);
  }

  console.log('\n[freshness] caughtUp by source (the fix: ingest/pipeline must reach true once synced):');
  for (const [label, agg] of bySource) {
    console.log(`  ${label.padEnd(9)} ${agg.caught}/${agg.total} caughtUp`);
  }

  const nonSdkCaught = [...bySource.entries()]
    .filter(([l]) => l === 'ingest' || l === 'pipeline')
    .reduce((n, [, a]) => n + a.caught, 0);
  console.log(
    nonSdkCaught > 0
      ? `\n✅ ${nonSdkCaught} ingest/pipeline dataset(s) report caughtUp=true — the SDK-only oracle bug is fixed.`
      : `\n⚠️  No ingest/pipeline dataset reached caughtUp. Either none are synced yet (run backfill:iceberg), or re-check the oracle.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[freshness] FAILED:', err);
  process.exit(1);
});
