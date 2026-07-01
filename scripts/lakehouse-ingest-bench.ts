// scripts/lakehouse-ingest-bench.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 1 · Fase 4 — CONCURRENCY bench for the chunked iceberg-native ingest path
// and the G1–G4 admission / serialization guards.
//
// Fires N concurrent POST /lakehouse/ingest requests (synthetic datasets) at a LIVE
// ml-runner and reports latency, aggregate throughput, and the outcome mix
// (ok / 503-admission / error) so you can:
//   • confirm the guards hold under burst (error=0 ⇒ G1 catalog lock is holding —
//     no shared-SqlCatalog 500s; --same-dataset error=0 ⇒ G3 serialization holds —
//     no replace drop-race),
//   • see G2 backpressure kick in (503-admission > 0 when jobs > max_concurrent_ingest
//     and a request can't get a slot within ingest_acquire_timeout_s), and
//   • SIZE max_concurrent_ingest by watching throughput vs 503 rate.
//
// This is the concurrency companion to iceberg-read-bench.ts (which times reads).
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-ingest-bench.ts run \
//     [--jobs 32] [--rows 200000] [--cols 8] [--mode replace|append] \
//     [--same-dataset] [--namespace bench]
//   (needs ML_RUNNER_URL + ML_RUNNER_TOKEN. Writes THROWAWAY tables under
//    --namespace — use a scratch namespace and purge it after.)
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'node:crypto';
import { Command } from 'commander';
import { summarize, type LatencyStats } from '@/lib/lakehouse/percentiles';
import {
  ingestDatasetToIceberg,
  type IcebergIngestField,
} from '@/lib/lakehouse/ingest-client';

type WriteMode = 'replace' | 'append';

function genFields(nCols: number): IcebergIngestField[] {
  const fields: IcebergIngestField[] = [{ name: 'id', type: 'long', nullable: false }];
  for (let c = 0; c < nCols; c++) fields.push({ name: `c${c}`, type: 'string', nullable: true });
  return fields;
}

/** Lazily yield synthetic rows — RAM-light on the Node side (one row at a time). */
async function* genRows(nRows: number, nCols: number): AsyncIterable<Record<string, unknown>> {
  for (let i = 0; i < nRows; i++) {
    const row: Record<string, unknown> = { id: i };
    for (let c = 0; c < nCols; c++) row[`c${c}`] = `r${i}c${c}-${(i * 2654435761) % 100000}`;
    yield row;
  }
}

interface JobResult {
  ms: number;
  rows: number;
  ok: boolean;
  status: number;
  err?: string;
}

async function oneIngest(
  datasetId: string,
  fields: IcebergIngestField[],
  rows: number,
  cols: number,
  mode: WriteMode,
  namespace: string,
): Promise<JobResult> {
  const t = performance.now();
  try {
    const res = await ingestDatasetToIceberg(datasetId, fields, genRows(rows, cols), {
      namespace,
      writeMode: mode,
    });
    return { ms: performance.now() - t, rows: res.rows, ok: true, status: 200 };
  } catch (e: unknown) {
    const msg = String((e as Error)?.message ?? e);
    // ingest-client throws `ml-runner /lakehouse/ingest <status>: <body>` — recover it.
    const m = msg.match(/\/lakehouse\/ingest (\d{3})/);
    return { ms: performance.now() - t, rows: 0, ok: false, status: m ? Number(m[1]) : 0, err: msg.slice(0, 160) };
  }
}

const fmt = (s: LatencyStats) =>
  `p50=${s.p50.toFixed(0)}ms p95=${s.p95.toFixed(0)}ms p99=${s.p99.toFixed(0)}ms (n=${s.n})`;

async function run(opts: {
  jobs: number;
  rows: number;
  cols: number;
  mode: WriteMode;
  sameDataset: boolean;
  namespace: string;
}): Promise<void> {
  if (!process.env.ML_RUNNER_URL) throw new Error('ML_RUNNER_URL not set');
  if (!process.env.ML_RUNNER_TOKEN) throw new Error('ML_RUNNER_TOKEN not set');
  if (opts.mode !== 'replace' && opts.mode !== 'append') {
    throw new Error(`--mode must be replace | append (got "${opts.mode}")`);
  }
  if (!Number.isInteger(opts.jobs) || opts.jobs < 1) throw new Error('--jobs must be an integer >= 1');
  if (!Number.isInteger(opts.rows) || opts.rows < 1) throw new Error('--rows must be an integer >= 1');

  const fields = genFields(opts.cols);
  const sharedId = randomUUID();
  const jobIds = Array.from({ length: opts.jobs }, () => (opts.sameDataset ? sharedId : randomUUID()));

  console.log(
    `\n[ingest-bench] jobs=${opts.jobs} rows=${opts.rows} cols=${opts.cols} mode=${opts.mode} ` +
      `sameDataset=${opts.sameDataset} ns=${opts.namespace}`,
  );
  console.log(`target: ${process.env.ML_RUNNER_URL}`);
  console.log("firing all jobs concurrently — the server's admission semaphore gates them\n");

  const wallStart = performance.now();
  const results = await Promise.all(
    jobIds.map((id) => oneIngest(id, fields, opts.rows, opts.cols, opts.mode, opts.namespace)),
  );
  const wallMs = performance.now() - wallStart;

  const ok = results.filter((r) => r.ok);
  const admission503 = results.filter((r) => r.status === 503);
  const errors = results.filter((r) => !r.ok && r.status !== 503);
  const totalRows = ok.reduce((a, r) => a + r.rows, 0);
  const wallSec = wallMs / 1000;

  console.log('='.repeat(72));
  console.log(
    `wall: ${wallSec.toFixed(1)}s  ·  ok=${ok.length}  503(admission)=${admission503.length}  error=${errors.length}`,
  );
  if (ok.length) console.log(`ok latency: ${fmt(summarize(ok.map((r) => r.ms)))}`);
  console.log(
    `aggregate throughput (ok): ${totalRows.toLocaleString()} rows in ${wallSec.toFixed(1)}s = ` +
      `${wallSec > 0 ? Math.round(totalRows / wallSec).toLocaleString() : '∞'} rows/s`,
  );
  if (errors.length) {
    console.log(`\nnon-503 errors (${errors.length}) — investigate (G1/G3 exposure):`);
    for (const e of errors.slice(0, 5)) console.log(`  status=${e.status} ${e.err}`);
  }
  console.log('='.repeat(72));
  console.log('Interpretation:');
  console.log('  • error=0            → G1 catalog lock holding under concurrency (no shared-SqlCatalog 500s).');
  console.log('  • --same-dataset err=0 → G3 serialization holding (no replace drop-race on one table).');
  console.log('  • 503(admission)>0   → G2 backpressure engaged (jobs outran max_concurrent_ingest).');
  console.log('  • tune: raise max_concurrent_ingest for more throughput, or accept 503 + Node/BullMQ retry.');
  console.log(`  • purge: bench tables live under namespace "${opts.namespace}" (ds_<uuid>) — drop them after.`);

  // Non-503 errors are the real signal (guard failure); 503 is expected backpressure.
  process.exit(errors.length ? 1 : 0);
}

const program = new Command();
program
  .name('lakehouse-ingest-bench')
  .description('Fase 4 concurrency bench for iceberg-native ingest + the G1–G4 guards');
program
  .command('run')
  .option('--jobs <n>', 'concurrent ingest requests fired at once', '32')
  .option('--rows <n>', 'rows per synthetic dataset', '200000')
  .option('--cols <n>', 'string columns per row', '8')
  .option('--mode <m>', 'replace | append', 'replace')
  .option('--same-dataset', 'fire ALL jobs at one dataset_id (exercises G3)', false)
  .option('--namespace <ns>', 'iceberg namespace for throwaway tables', 'bench')
  .action((o) =>
    run({
      jobs: parseInt(o.jobs, 10),
      rows: parseInt(o.rows, 10),
      cols: parseInt(o.cols, 10),
      mode: String(o.mode) as WriteMode,
      sameDataset: !!o.sameDataset,
      namespace: String(o.namespace),
    }),
  );

program.parseAsync(process.argv).catch((err) => {
  console.error('[ingest-bench] FAILED:', err);
  process.exit(1);
});
