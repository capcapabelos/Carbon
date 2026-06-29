// scripts/lakehouse-canary.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0b · P2 — run the lakehouse parity canary once and print a report.
// Core logic lives in lib/lakehouse/canary.ts (shared with the scheduled worker
// lib/workers/lakehouse/canary-scheduler.ts). Exits non-zero if any CAUGHT-UP
// dataset mismatches (a real parity failure, vs a benign ~1-min lag).
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-canary.ts [--limit N] [--smoke] [--dataset <uuid> ...]
//   --smoke adds the value-level spot-check on small datasets.
// ═══════════════════════════════════════════════════════════════════

import { runCanary, type CanaryDatasetResult } from '@/lib/lakehouse/canary';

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

const short = (id: string) => id.slice(0, 8);
const spotStr = (r: CanaryDatasetResult) =>
  r.spot ? `${r.spot.matched ? '✓' : '✗'}${r.spot.column}` : '';

async function main() {
  const { smoke, datasets, limit } = parseArgs(process.argv.slice(2));
  const s = await runCanary({
    datasets: datasets.length ? datasets : undefined,
    limit,
    spotCheck: smoke,
  });

  console.log(`\n[canary] checked ${s.checked} dataset(s)${smoke ? ' (+value spot-check)' : ''}\n`);
  console.log('  dataset   caughtUp  match   pg_rows   ice_rows  verdict   spot');
  console.log('  ' + '─'.repeat(70));
  for (const r of s.results) {
    console.log(
      `  ${short(r.datasetId)}  ${String(r.caughtUp).padEnd(8)}  ${String(r.matched ?? '—').padEnd(6)}  ${String(
        r.pgRows ?? '—',
      ).padEnd(8)}  ${String(r.icebergRows ?? '—').padEnd(8)}  ${r.verdict.padEnd(8)}  ${spotStr(r)}${
        r.error ? '  ' + r.error : ''
      }`,
    );
  }

  console.log(
    `\n[canary] ok=${s.ok}  lagging(benign)=${s.lagging}  REAL-MISMATCH=${s.realMismatches}  wedged=${s.wedged.length}`,
  );
  if (s.wedged.length) {
    console.log('⚠️  wedged datasets (sync stuck → STRICT readers pinned to PG):');
    for (const w of s.wedged.slice(0, 10)) console.log(`   ${short(w.datasetId)} ${w.status} ${w.ageMinutes}m`);
  }
  if (s.realMismatches > 0) {
    console.log('❌ Real parity mismatches — do NOT flip those readers.');
    process.exit(1);
  }
  console.log('✅ No real mismatches — caught-up datasets agree PG↔Iceberg.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[canary] FAILED:', err);
  process.exit(1);
});
