// scripts/iceberg-read-bench.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0b · P3a — the latency BENCHMARK GATE (Postgres vs Iceberg).
//
// Decides which reader classes can live on Iceberg. Three coded traps it avoids
// by construction:
//   • FALSE-PASS: the Iceberg number is the SERVER-measured scan_ms from
//     GET /lakehouse/bench (real table.scan().to_arrow()), NEVER the metadata-only
//     total-records path verify uses (that touches zero S3 bytes).
//   • WRONG-LAYER: scan_ms (server) is the GATE INPUT; the Node end-to-end number
//     is captured separately as the user-facing SLA, never mixed into the verdict.
//   • WARM-ONLY: --cold runs the Iceberg scan cold (catalog cache evicted) to
//     surface object-storage first-byte vs hot Postgres.
//
// PG baselines issue the EXACT production queries on the worker pool. Corpus is
// pinned (dataset_id + snapshot_id) and the bench refuses to run on snapshot drift.
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/iceberg-read-bench.ts seed [--out <file>]
//   dotenv -e .env.local -- tsx scripts/iceberg-read-bench.ts run [--corpus <file>] [--cold] \
//        [--iterations N] [--warmup N] [--patterns bulk,filtered,point] [--enforce]
//   (needs the worker PG pool + ML_RUNNER_URL/TOKEN; the lakehouse must be synced.)
// ═══════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import { Command } from 'commander';
import { workerDb } from '@/lib/db/worker-pool';
import { summarize, type LatencyStats } from '@/lib/lakehouse/percentiles';
import { readDatasetFromIceberg } from '@/lib/lakehouse/read-client';

type Pattern = 'bulk' | 'filtered' | 'point';

interface CorpusEntry {
  dataset_id: string;
  row_count: number;
  snapshot_id: number | null;
  bucket: string;
}

const DEFAULT_CORPUS = 'scripts/fixtures/iceberg-bench-corpus.json';

// Placeholder thresholds (ms) — TUNE before enforcing. Interactive judged on COLD.
const THRESHOLDS = {
  point: { coldP95: 150 }, // interactive proxy
  filtered: { coldP95: 400 }, // interactive 100-row page proxy
  bulk: { warmRatioVsPg: 3 }, // batch proxy: within 3× PG throughput
};

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

async function wall(fn: () => Promise<unknown>): Promise<number> {
  const t = performance.now();
  await fn();
  return performance.now() - t;
}

/** Collect wall-clock ms over warmup+iters runs. */
async function repeatWall(fn: () => Promise<unknown>, warmup: number, iters: number): Promise<LatencyStats> {
  for (let i = 0; i < warmup; i++) await fn();
  const ms: number[] = [];
  for (let i = 0; i < iters; i++) ms.push(await wall(fn));
  return summarize(ms);
}

/** Collect a server-returned value (e.g. scan_ms) over warmup+iters runs. */
async function repeatValue(fn: () => Promise<number>, warmup: number, iters: number): Promise<LatencyStats> {
  for (let i = 0; i < warmup; i++) await fn();
  const vals: number[] = [];
  for (let i = 0; i < iters; i++) vals.push(await fn());
  return summarize(vals);
}

// ── Iceberg server-measured scan_ms (the GATE INPUT) ──
async function benchServerScanMs(
  datasetId: string,
  opts: { columns?: string[]; limit?: number | null; cold: boolean },
): Promise<number> {
  const { url, token } = runnerConfig();
  const q = new URLSearchParams({ dataset_id: datasetId, mode: opts.cold ? 'cold' : 'warm' });
  if (opts.limit != null) q.set('limit', String(opts.limit));
  if (opts.columns?.length) q.set('columns', opts.columns.join(','));
  const res = await fetch(`${url}/lakehouse/bench?${q.toString()}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`/lakehouse/bench ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const b = (await res.json()) as { scan_ms: number };
  return b.scan_ms;
}

// ── Postgres baselines (the EXACT production read shapes) ──
async function pgBulk(datasetId: string): Promise<void> {
  let cursor = -1;
  const PAGE = 2000;
  for (;;) {
    const { rows } = await workerDb.query<{ row_index: number }>(
      `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND row_index > $2 ORDER BY row_index ASC LIMIT $3`,
      [datasetId, cursor, PAGE],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].row_index;
    if (rows.length < PAGE) break;
  }
}
async function pgFiltered(datasetId: string): Promise<void> {
  await workerDb.query(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 AND data::text ILIKE $2 LIMIT 100`,
    [datasetId, '%a%'],
  );
}
async function pgPoint(datasetId: string): Promise<void> {
  await workerDb.query(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index ASC LIMIT 1`,
    [datasetId],
  );
}

async function getSchema(datasetId: string): Promise<Array<{ name: string; type?: string }>> {
  const { rows } = await workerDb.query<{ schema: Array<{ name: string; type?: string }> }>(
    `SELECT schema FROM datasets WHERE id = $1`,
    [datasetId],
  );
  return Array.isArray(rows[0]?.schema) ? rows[0].schema : [];
}

async function latestSnapshot(datasetId: string): Promise<number | null> {
  const { rows } = await workerDb.query<{ iceberg_snapshot_id: string | null }>(
    `SELECT iceberg_snapshot_id FROM iceberg_sync_log WHERE dataset_id = $1 AND status = 'succeeded' ORDER BY finished_at DESC NULLS LAST LIMIT 1`,
    [datasetId],
  );
  const v = rows[0]?.iceberg_snapshot_id;
  return v != null ? Number(v) : null;
}

const fmt = (s: LatencyStats) => `p50=${s.p50.toFixed(1)} p95=${s.p95.toFixed(1)} p99=${s.p99.toFixed(1)} (n=${s.n})`;

// ── seed ──
async function seed(out: string): Promise<void> {
  const buckets = [
    { name: 'tiny', min: 1, max: 1_000 },
    { name: 'small', min: 10_000, max: 50_000 },
    { name: 'medium', min: 100_000, max: 500_000 },
    { name: 'large', min: 1_000_000, max: 1e12 },
  ];
  const corpus: CorpusEntry[] = [];
  for (const b of buckets) {
    const { rows } = await workerDb.query<{ id: string; row_count: number; snap: string | null }>(
      `SELECT d.id, d.row_count, l.iceberg_snapshot_id AS snap
         FROM datasets d
         JOIN LATERAL (
           SELECT iceberg_snapshot_id FROM iceberg_sync_log
            WHERE dataset_id = d.id AND status = 'succeeded'
            ORDER BY finished_at DESC NULLS LAST LIMIT 1
         ) l ON true
        WHERE d.status = 'active' AND d.row_count BETWEEN $1 AND $2
        ORDER BY d.row_count DESC LIMIT 1`,
      [b.min, b.max],
    );
    if (rows[0]) {
      corpus.push({
        dataset_id: rows[0].id,
        row_count: rows[0].row_count,
        snapshot_id: rows[0].snap != null ? Number(rows[0].snap) : null,
        bucket: b.name,
      });
    }
  }
  fs.mkdirSync(out.substring(0, out.lastIndexOf('/')) || '.', { recursive: true });
  fs.writeFileSync(out, JSON.stringify(corpus, null, 2));
  console.log(`[bench] seeded ${corpus.length} dataset(s) → ${out}`);
  for (const c of corpus) console.log(`  ${c.bucket.padEnd(7)} ${c.dataset_id.slice(0, 8)}  rows=${c.row_count}  snap=${c.snapshot_id}`);
  process.exit(0);
}

// ── run ──
async function run(opts: { corpus: string; cold: boolean; iterations: number; warmup: number; patterns: Pattern[]; enforce: boolean }): Promise<void> {
  if (!Number.isInteger(opts.iterations) || opts.iterations < 1) throw new Error('--iterations must be an integer >= 1');
  if (!Number.isInteger(opts.warmup) || opts.warmup < 0) throw new Error('--warmup must be an integer >= 0');
  if (!fs.existsSync(opts.corpus)) throw new Error(`corpus not found: ${opts.corpus} (run 'seed' first)`);
  const corpus = JSON.parse(fs.readFileSync(opts.corpus, 'utf8')) as CorpusEntry[];
  if (corpus.length === 0) throw new Error(`corpus is empty: ${opts.corpus} (run 'seed')`);

  // point/filtered are interactive classes — judged on the COLD distribution.
  // Without --cold they produce no verdict; refuse to --enforce a vacuous green.
  const interactive = opts.patterns.some((p) => p === 'point' || p === 'filtered');
  if (interactive && !opts.cold) {
    const msg = 'point/filtered are interactive classes judged on COLD — pass --cold for a real verdict';
    if (opts.enforce) throw new Error(`${msg}; refusing to --enforce a vacuous green`);
    console.log(`⚠️  ${msg}. No verdict will be emitted for those patterns.`);
  }

  console.log(`\n[bench] ${corpus.length} dataset(s) · patterns=${opts.patterns.join(',')} · iters=${opts.iterations} warmup=${opts.warmup} cold=${opts.cold}`);
  console.log('='.repeat(78));

  const failures: string[] = [];

  for (const c of corpus) {
    if (c.snapshot_id == null) {
      console.log(`\n⚠️  ${c.bucket} ${c.dataset_id.slice(0, 8)} — no pinned snapshot in corpus; SKIP (re-seed once synced)`);
      continue;
    }
    const live = await latestSnapshot(c.dataset_id);
    if (live !== c.snapshot_id) {
      console.log(`\n⚠️  ${c.bucket} ${c.dataset_id.slice(0, 8)} — snapshot drift (pinned ${c.snapshot_id} != live ${live}); SKIP (re-seed)`);
      continue;
    }
    const schema = await getSchema(c.dataset_id);
    const firstCol = schema[0]?.name;
    console.log(`\n■ ${c.bucket} ${c.dataset_id.slice(0, 8)} (rows=${c.row_count}, snap=${live})`);

    for (const pattern of opts.patterns) {
      const limit = pattern === 'point' ? 1 : pattern === 'filtered' ? 100 : null;
      const columns = pattern === 'filtered' && firstCol ? [firstCol] : undefined;
      const pgFn = pattern === 'bulk' ? () => pgBulk(c.dataset_id) : pattern === 'filtered' ? () => pgFiltered(c.dataset_id) : () => pgPoint(c.dataset_id);

      // Cold FIRST so the warm pass / PG / e2e don't pre-heat the OS/gateway cache
      // for this dataset (the catalog rebuild can't reset those).
      const iceCold = opts.cold
        ? await repeatValue(() => benchServerScanMs(c.dataset_id, { columns, limit, cold: true }), 0, opts.iterations)
        : null;
      const iceWarm = await repeatValue(() => benchServerScanMs(c.dataset_id, { columns, limit, cold: false }), opts.warmup, opts.iterations);
      const pg = await repeatWall(pgFn, opts.warmup, opts.iterations);
      const e2e = await repeatWall(() => readDatasetFromIceberg(c.dataset_id, { schema, columns, limit: limit ?? undefined }), opts.warmup, opts.iterations);

      console.log(`  ${pattern.padEnd(8)} PG:      ${fmt(pg)}`);
      console.log(`  ${' '.repeat(8)} ICE-scan(warm): ${fmt(iceWarm)}   [GATE INPUT]`);
      if (iceCold) console.log(`  ${' '.repeat(8)} ICE-scan(cold): ${fmt(iceCold)}   [GATE INPUT · interactive]`);
      console.log(`  ${' '.repeat(8)} ICE-e2e(node):  ${fmt(e2e)}   [SLA, not gate]`);

      // Verdict (placeholder thresholds — informational unless --enforce).
      let verdict = 'n/a';
      if (pattern === 'point' && iceCold) verdict = iceCold.p95 <= THRESHOLDS.point.coldP95 ? 'PASS' : 'FAIL';
      else if (pattern === 'filtered' && iceCold) verdict = iceCold.p95 <= THRESHOLDS.filtered.coldP95 ? 'PASS' : 'FAIL';
      else if (pattern === 'bulk') verdict = iceWarm.p95 <= pg.p95 * THRESHOLDS.bulk.warmRatioVsPg ? 'PASS' : 'FAIL';
      console.log(`  ${' '.repeat(8)} verdict: ${verdict}`);
      if (verdict === 'FAIL') failures.push(`${c.bucket}/${pattern}`);
      if (opts.enforce && verdict === 'n/a') failures.push(`${c.bucket}/${pattern}:no-verdict`);
    }
  }

  console.log('\n' + '='.repeat(78));
  console.log(`[bench] done. failures: ${failures.length ? failures.join(', ') : 'none'}`);
  console.log('NB: thresholds are placeholders — tune before relying on the verdict. Interactive classes are EXPECTED to fail cold (stay on Postgres until Carbon).');
  console.log('NB: filtered/point are projected-limit scans (Iceberg has no predicate pushdown until Phase 4); the PG baselines do real filter/point work — not apples-to-apples.');
  if (opts.enforce && failures.length) process.exit(1);
  process.exit(0);
}

const program = new Command();
program.name('iceberg-read-bench').description('Stage 0b P3 latency gate (PG vs Iceberg)');
program.command('seed').option('--out <file>', 'corpus output', DEFAULT_CORPUS).action((o) => seed(o.out));
program
  .command('run')
  .option('--corpus <file>', 'pinned corpus', DEFAULT_CORPUS)
  .option('--cold', 'also run Iceberg cold', false)
  .option('--iterations <n>', 'samples per pattern', '5')
  .option('--warmup <n>', 'warmup runs', '2')
  .option('--patterns <csv>', 'bulk,filtered,point', 'bulk,filtered,point')
  .option('--enforce', 'exit non-zero on FAIL', false)
  .action((o) =>
    run({
      corpus: o.corpus,
      cold: !!o.cold,
      iterations: parseInt(o.iterations, 10),
      warmup: parseInt(o.warmup, 10),
      patterns: String(o.patterns).split(',').map((p) => p.trim()) as Pattern[],
      enforce: !!o.enforce,
    }),
  );

program.parseAsync(process.argv).catch((err) => {
  console.error('[bench] FAILED:', err);
  process.exit(1);
});
