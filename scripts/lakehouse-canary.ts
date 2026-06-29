// scripts/lakehouse-canary.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0b · P2 — the lakehouse parity canary.
//
// For each sampled dataset: check the CORRECTED freshness oracle, fetch the
// Iceberg-vs-Postgres row counts (reusing GET /lakehouse/verify), record the
// result to lakehouse_read_parity, and (optionally) smoke-test the full
// read+decode path via the Node read-client. This is the sustained evidence a
// reader graduates shadow→iceberg on — and a gate: it exits non-zero if any
// dataset that is CAUGHT UP nonetheless mismatches (a real parity failure, vs a
// benign ~1-min lag).
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-canary.ts [--limit N] [--smoke] [--dataset <uuid> ...]
//   (needs the worker PG pool, the Supabase service env, and ML_RUNNER_URL/TOKEN.)
// ═══════════════════════════════════════════════════════════════════

import { workerDb } from '@/lib/db/worker-pool';
import { icebergFreshness } from '@/lib/lakehouse/freshness';
import { recordParity } from '@/lib/lakehouse/parity';
import { readDatasetFromIceberg } from '@/lib/lakehouse/read-client';

interface VerifyResult {
  iceberg_rows?: number;
  pg_rows?: number;
  match?: boolean;
  snapshot_id?: number;
  error?: string;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

function parseArgs(argv: string[]) {
  const smoke = argv.includes('--smoke');
  const datasets: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dataset' && argv[i + 1]) datasets.push(argv[++i]);
  }
  const li = argv.indexOf('--limit');
  const parsed = li >= 0 ? parseInt(argv[li + 1] ?? '', 10) : NaN;
  return { smoke, datasets, limit: Number.isFinite(parsed) ? parsed : 20 };
}

async function verifyCounts(datasetId: string): Promise<VerifyResult> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}/lakehouse/verify?dataset_id=${encodeURIComponent(datasetId)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`/lakehouse/verify ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { results?: VerifyResult[] };
  return body.results?.[0] ?? {};
}

async function sampleSyncedDatasets(limit: number): Promise<string[]> {
  const { rows } = await workerDb.query<{ dataset_id: string }>(
    `SELECT DISTINCT dataset_id FROM iceberg_sync_log WHERE status = 'succeeded' ORDER BY dataset_id LIMIT $1`,
    [limit],
  );
  return rows.map((r) => r.dataset_id);
}

async function getSchema(datasetId: string): Promise<Array<{ name: string; type?: string }>> {
  const { rows } = await workerDb.query<{ schema: Array<{ name: string; type?: string }> }>(
    `SELECT schema FROM datasets WHERE id = $1`,
    [datasetId],
  );
  const s = rows[0]?.schema;
  return Array.isArray(s) ? s : [];
}

const short = (id: string | null) => (id ? id.slice(0, 8) : '—');

async function main() {
  const { smoke, datasets, limit } = parseArgs(process.argv.slice(2));
  const ids = datasets.length > 0 ? datasets : await sampleSyncedDatasets(limit);

  if (ids.length === 0) {
    console.log('[canary] no synced datasets found (run backfill:iceberg first).');
    process.exit(0);
  }

  console.log(`\n[canary] checking ${ids.length} dataset(s)${smoke ? ' (+read/decode smoke)' : ''}\n`);
  console.log('  dataset   caughtUp  match   pg_rows   ice_rows  verdict' + (smoke ? '   smoke' : ''));
  console.log('  ' + '─'.repeat(smoke ? 72 : 60));

  let realMismatches = 0;
  let lagging = 0;
  let ok = 0;

  for (const datasetId of ids) {
    try {
      const fresh = await icebergFreshness(datasetId);
      if (!fresh.hasSucceededSnapshot) {
        console.log(`  ${short(datasetId)}  —         —       —         —         no-snapshot`);
        continue;
      }

      const counts = await verifyCounts(datasetId);
      const matched = counts.match === true;
      const realMismatch = fresh.caughtUp && !matched;
      const verdict = realMismatch ? 'MISMATCH' : !matched ? 'lagging' : 'ok';
      if (realMismatch) realMismatches++;
      else if (!matched) lagging++;
      else ok++;

      let smokeStr = '';
      if (smoke) {
        try {
          const rows = await readDatasetFromIceberg(datasetId, {
            schema: await getSchema(datasetId),
            limit: 5,
          });
          smokeStr = `   ${rows.length}rows`;
        } catch (err: any) {
          smokeStr = `   ERR:${(err?.message ?? err).slice(0, 24)}`;
        }
      }

      await recordParity({
        readerId: 'canary',
        datasetId,
        matched,
        level: 'count',
        pgRows: counts.pg_rows ?? null,
        icebergRows: counts.iceberg_rows ?? null,
        pgTxn: fresh.latestCommittedTxn,
        icebergSnapshotId: fresh.latestSucceededSnapshotId,
        diffSummary: { caughtUp: fresh.caughtUp, realMismatch },
      });

      console.log(
        `  ${short(datasetId)}  ${String(fresh.caughtUp).padEnd(8)}  ${String(matched).padEnd(6)}  ${String(
          counts.pg_rows ?? '—',
        ).padEnd(8)}  ${String(counts.iceberg_rows ?? '—').padEnd(8)}  ${verdict}${smokeStr}`,
      );
    } catch (err: any) {
      console.log(`  ${short(datasetId)}  ERROR: ${err?.message ?? err}`);
    }
  }

  console.log(`\n[canary] ok=${ok}  lagging(benign)=${lagging}  REAL-MISMATCH=${realMismatches}`);
  if (realMismatches > 0) {
    console.log('❌ Real parity mismatches found (caught-up datasets disagree) — do NOT flip those readers.');
    process.exit(1);
  }
  console.log('✅ No real mismatches — caught-up datasets agree PG↔Iceberg.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[canary] FAILED:', err);
  process.exit(1);
});
