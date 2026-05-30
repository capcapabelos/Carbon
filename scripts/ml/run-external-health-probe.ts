#!/usr/bin/env tsx
// scripts/ml/run-external-health-probe.ts
//
// EH-2.4 — Drive one health-probe cycle over every ready/degraded
// external alias and persist the result on each `ml_model_aliases`
// row via `ml_record_deployment_health`.
//
// Designed for scheduled execution:
//   • Vercel Cron job pointing at the API route (when we add one), OR
//   • External cron / k8s CronJob invoking this script directly.
//
// The script is idempotent and stateless — running it more often than
// needed costs a probe per target but never produces inconsistent
// state. Default cadence: every 5 minutes per ops note.
//
// Required env:
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY     (service role → bypasses RLS; the
//                                   probe runs as a workspace-agnostic
//                                   system actor)
//   ML_EXTERNAL_CONFIG_KEY        (or CREDENTIALS_ENCRYPTION_KEY)
//
// Exit codes:
//   0  ok — cycle completed (some targets may have failed; check counters)
//   1  setup / validation error
//   2  cycle failed catastrophically (rare; per-target errors are folded
//      into the `errored` counter and do not bubble)

import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import {
  findProbeTargets,
  runHealthProbeCycle,
} from '@/lib/ml/registry/external-health-probe';


interface CliOpts {
  /** Override the per-probe timeout. Default 3000ms. */
  timeoutMs: number;
  /** Cap on how many targets we probe in one cycle — protects against
   *  long bursts. A target list bigger than the cap is sliced FIFO. */
  maxTargets: number;
}


async function main(): Promise<void> {
  const opts = parseArgs();
  const startedAt = Date.now();

  console.log(
    `[ml/external-health-probe] cycle starting `
    + `timeoutMs=${opts.timeoutMs} maxTargets=${opts.maxTargets}`,
  );

  let allTargets;
  try {
    allTargets = await findProbeTargets(supabaseAdmin as never);
  } catch (err) {
    console.error(`[ml/external-health-probe] target selection failed: `
      + `${err instanceof Error ? err.message : err}`);
    process.exit(2);
  }

  const targets = allTargets.slice(0, opts.maxTargets);
  const dropped = allTargets.length - targets.length;
  if (dropped > 0) {
    console.log(`[ml/external-health-probe] ${dropped} target(s) dropped by --max-targets cap`);
  }
  console.log(`[ml/external-health-probe] ${targets.length} target(s) to probe`);

  let counters;
  try {
    counters = await runHealthProbeCycle(supabaseAdmin as never, targets, {
      timeoutMs: opts.timeoutMs,
    });
  } catch (err) {
    console.error(`[ml/external-health-probe] cycle failed: `
      + `${err instanceof Error ? err.message : err}`);
    process.exit(2);
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(
    `[ml/external-health-probe] cycle done in ${elapsedMs}ms — `
    + `probed=${counters.probed} ok=${counters.ok} `
    + `failed=${counters.failed} timeout=${counters.timeout} `
    + `errored=${counters.errored}`,
  );
  process.exit(0);
}


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('run-external-health-probe')
    .description('Probe every ready/degraded external alias once and persist the result.')
    .option('--timeout-ms <ms>',  'per-probe timeout', '3000')
    .option('--max-targets <n>',  'cap on probes per cycle', '500');

  program.parse(process.argv);
  const raw = program.opts<{ timeoutMs: string; maxTargets: string }>();

  for (const required of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!process.env[required]) {
      console.error(`❌ env var $${required} is required`);
      process.exit(1);
    }
  }
  if (!process.env.ML_EXTERNAL_CONFIG_KEY && !process.env.CREDENTIALS_ENCRYPTION_KEY) {
    console.error(
      '❌ env var $ML_EXTERNAL_CONFIG_KEY or $CREDENTIALS_ENCRYPTION_KEY is required',
    );
    process.exit(1);
  }

  const timeoutMs  = Math.max(500, Number.parseInt(raw.timeoutMs,  10) || 3000);
  const maxTargets = Math.max(1,   Number.parseInt(raw.maxTargets, 10) || 500);
  return { timeoutMs, maxTargets };
}


main().catch((err: unknown) => {
  console.error(`❌ Unhandled error: ${err instanceof Error ? err.message : err}`);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(2);
});
