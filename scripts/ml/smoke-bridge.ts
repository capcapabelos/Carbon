#!/usr/bin/env tsx
// scripts/ml/smoke-bridge.ts
//
// End-to-end smoke for the full Node↔Python bridge:
//
//   createTrainingRun (Node API)
//        │
//        ▼
//   BullMQ enqueue
//        │
//        ▼
//   in-process Worker → processTrainingRun → PythonRunner
//        │
//        ▼
//   POST /materialize (if snapshot pending)  →  POST /train (real)
//        │
//        ▼
//   poll ml_training_runs until terminal
//        │
//        ▼
//   verify run.status='succeeded' + ml_run_metrics + ml_run_artifacts
//   + 3 objects in ml-artifacts/<workspace>/<run_id>/
//
// Pre-requisites:
//   - Redis up (npm run redis:start)
//   - ml-runner up (docker-compose up ml-runner, or Railway URL set)
//   - Migration 20260613_ml_runner_run_writes.sql applied
//   - Bucket bootstrap done (npm run ml:ensure-buckets)
//   - The dataset already has a 'ready' or 'pending' snapshot reachable
//     by the runner. If only 'pending', the bridge will trigger materialize.
//
// Usage:
//   npx tsx scripts/ml/smoke-bridge.ts --dataset-id <uuid> --target-column <col>
//   npm run ml:smoke-bridge -- --dataset-id <uuid> --target-column <col> [--enable-hpo]
//
// Required env:
//   ML_RUNNER_TOKEN
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   REDIS_URL
//
// Exit codes:
//   0  ok
//   1  setup / validation error
//   2  run terminated with status=failed (or worker timed out)
//   3  post-run verification mismatch

import crypto from 'crypto';
import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import { resetRunnerCache } from '@/lib/ml/runner';
import { ML_BUCKETS } from '@/lib/ml/storage';
import { createTrainingRun } from '@/lib/ml/runs/create';
import type { TrainingRunConfig } from '@/lib/ml/types';
import {
  startMLTrainingWorker,
  stopMLTrainingWorker,
} from '@/lib/workers/ml/ml-training-worker';


interface CliOpts {
  datasetId: string;
  targetColumn: string;
  algorithm: string;
  enableHpo: boolean;
  hpoTrials: number;
  runnerUrl: string;
  token: string;
  userId: string;
  pollTimeoutMs: number;
}


// ──────────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────────


async function main(): Promise<void> {
  const opts = parseArgs();
  const startedAt = Date.now();
  const log = (msg: string): void => {
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(3);
    console.log(`[${elapsed.padStart(7)}s] ${msg}`);
  };

  // Force python mode in this process even if shell env disagrees,
  // and propagate the runner URL/token the bridge will read.
  process.env.ML_RUNNER = 'python';
  process.env.ML_RUNNER_URL = opts.runnerUrl;
  process.env.ML_RUNNER_TOKEN = opts.token;
  resetRunnerCache();

  // ── 1. Look up the dataset ──────────────────────────────────
  log(`📦 Looking up dataset ${opts.datasetId}`);
  const { data: dataset, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, schema, row_count')
    .eq('id', opts.datasetId)
    .maybeSingle<{ id: string; workspace_id: string; schema: any; row_count: number | null }>();

  if (dsErr) {
    console.error(`❌ Dataset lookup failed: ${dsErr.message}`);
    process.exit(1);
  }
  if (!dataset || !dataset.workspace_id) {
    console.error(`❌ Dataset not found or has no workspace_id: ${opts.datasetId}`);
    process.exit(1);
  }

  const schemaCols: Array<{ name: string }> = Array.isArray(dataset.schema)
    ? dataset.schema.map((c: any) => ({ name: String(c?.name ?? c?.column_name ?? c) }))
    : [];
  if (!schemaCols.find((c) => c.name === opts.targetColumn)) {
    console.error(
      `❌ Target column '${opts.targetColumn}' not in dataset.schema. Available: ${schemaCols.map((c) => c.name).join(', ')}`,
    );
    process.exit(1);
  }
  log(`   workspace_id=${dataset.workspace_id} cols=${schemaCols.length}`);

  // ── 2. Build config + create the run via the public API ────
  const config: TrainingRunConfig = {
    algorithm: opts.algorithm,
    ml_task: 'classification',
    target_column: opts.targetColumn,
    hpo: opts.enableHpo
      ? { enabled: true, n_trials: opts.hpoTrials }
      : { enabled: false },
  };

  // Unique idempotencyKey so re-running the smoke always creates a
  // fresh run (default key is hash(dataset+config) which would dedupe).
  const idempotencyKey = `smoke-bridge:${crypto.randomUUID()}`;

  log(`📝 createTrainingRun → ml_training_runs row + BullMQ enqueue`);
  const submission = await createTrainingRun(supabaseAdmin, {
    workspaceId: dataset.workspace_id,
    userId: opts.userId,
    name: `smoke-bridge ${idempotencyKey.slice(-8)}`,
    description: 'smoke-bridge.ts E2E run',
    datasetId: opts.datasetId,
    config,
    idempotencyKey,
  });
  const runId = submission.run.id;

  log(
    `✅ run.id=${runId}  bullmq_job_id=${submission.run.bullmqJobId}  ` +
    `snapshot.id=${submission.run.datasetSnapshotId}  snapshot_reused=${submission.snapshotReused}`,
  );

  // ── 3. Start an in-process worker so the job gets picked up ─
  log(`🧪 Starting in-process ML training worker`);
  const worker = startMLTrainingWorker();

  // ── 4. Poll until terminal ──────────────────────────────────
  const terminalRow = await pollUntilTerminal(runId, opts.pollTimeoutMs, log);

  log(`🛑 Stopping in-process worker`);
  void worker; // keep the variable used; close() below tears it down
  await stopMLTrainingWorker();

  if (!terminalRow) {
    console.error(
      `❌ Worker did not finish within ${opts.pollTimeoutMs}ms — run still in '${await currentStatus(runId)}'`,
    );
    process.exit(2);
  }

  if (terminalRow.status !== 'succeeded') {
    console.error(
      `❌ Run ended with status='${terminalRow.status}' ` +
      `error_code=${terminalRow.error_code ?? 'null'} error=${terminalRow.error ?? 'null'}`,
    );
    process.exit(2);
  }
  log(
    `✅ run.status=succeeded  duration_ms=${terminalRow.duration_ms}  ` +
    `started_at=${terminalRow.started_at}  finished_at=${terminalRow.finished_at}`,
  );

  // ── 5. Verify metrics rows ─────────────────────────────────
  log(`🔍 Verifying ml_run_metrics rows`);
  const { data: metrics, error: metErr } = await supabaseAdmin
    .from('ml_run_metrics')
    .select('key, value')
    .eq('run_id', runId);
  if (metErr) {
    console.error(`❌ Metrics fetch failed: ${metErr.message}`);
    process.exit(3);
  }
  if (!metrics || metrics.length === 0) {
    console.error(`❌ No metrics persisted`);
    process.exit(3);
  }
  const valKeys = metrics.filter((m) => m.key.startsWith('val.')).length;
  const testKeys = metrics.filter((m) => m.key.startsWith('test.')).length;
  if (valKeys === 0 || testKeys === 0) {
    console.error(
      `❌ Missing val.* or test.* metrics: val=${valKeys} test=${testKeys}`,
    );
    process.exit(3);
  }
  log(`   ${metrics.length} metrics persisted (val=${valKeys}, test=${testKeys})`);

  // ── 6. Verify artifact rows ────────────────────────────────
  log(`🔍 Verifying ml_run_artifacts rows`);
  const { data: artifacts, error: artErr } = await supabaseAdmin
    .from('ml_run_artifacts')
    .select('name, uri, size_bytes')
    .eq('run_id', runId);
  if (artErr || !artifacts) {
    console.error(`❌ Artifacts fetch failed: ${artErr?.message ?? 'no rows'}`);
    process.exit(3);
  }
  const expectedArtifacts = ['model.joblib', 'metrics.json', 'feature_importance.json'];
  for (const expected of expectedArtifacts) {
    if (!artifacts.find((a) => a.name === expected)) {
      console.error(`❌ Missing artifact row: ${expected}`);
      process.exit(3);
    }
  }
  log(`   ${artifacts.length} artifact rows present`);

  // ── 7. Verify objects in bucket ────────────────────────────
  const dirPath = `${dataset.workspace_id}/${runId}`;
  log(`🔍 Verifying objects in ${ML_BUCKETS.ARTIFACTS}/${dirPath}/`);
  const { data: list, error: listErr } = await supabaseAdmin.storage
    .from(ML_BUCKETS.ARTIFACTS)
    .list(dirPath);
  if (listErr) {
    console.error(`❌ Storage list failed: ${listErr.message}`);
    process.exit(3);
  }
  for (const expected of expectedArtifacts) {
    const file = list?.find((f) => f.name === expected);
    if (!file) {
      console.error(`❌ ${expected} not found in bucket`);
      console.error(`   listing: ${JSON.stringify(list)}`);
      process.exit(3);
    }
    const size = (file.metadata as any)?.size as number | undefined;
    log(`   ✅ ${expected} present (${size ?? '?'}B)`);
  }

  log(`🎉 Smoke bridge passed — full Node↔Python pipeline is healthy`);
  process.exit(0);
}


// ──────────────────────────────────────────────────────────────────
// Polling
// ──────────────────────────────────────────────────────────────────


interface RunRowSnapshot {
  status: string;
  error: string | null;
  error_code: string | null;
  duration_ms: number | null;
  started_at: string | null;
  finished_at: string | null;
}


async function pollUntilTerminal(
  runId: string,
  budgetMs: number,
  log: (msg: string) => void,
): Promise<RunRowSnapshot | null> {
  const startedAt = Date.now();
  let lastStatus = '';
  while (Date.now() - startedAt < budgetMs) {
    const { data, error } = await supabaseAdmin
      .from('ml_training_runs')
      .select('status, error, error_code, duration_ms, started_at, finished_at')
      .eq('id', runId)
      .maybeSingle<RunRowSnapshot>();

    if (error) {
      console.error(`❌ Run poll failed: ${error.message}`);
      return null;
    }
    if (!data) {
      console.error(`❌ Run row vanished during poll: ${runId}`);
      return null;
    }

    if (data.status !== lastStatus) {
      log(`📡 run.status=${data.status}`);
      lastStatus = data.status;
    }
    if (data.status === 'succeeded' || data.status === 'failed' || data.status === 'cancelled') {
      return data;
    }
    await sleep(1000);
  }
  return null;
}


async function currentStatus(runId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('ml_training_runs')
    .select('status')
    .eq('id', runId)
    .maybeSingle<{ status: string }>();
  return data?.status ?? '<unknown>';
}


function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}


// ──────────────────────────────────────────────────────────────────
// CLI
// ──────────────────────────────────────────────────────────────────


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('smoke-bridge')
    .description('End-to-end smoke for the Node↔Python ML training bridge.')
    .requiredOption('--dataset-id <id>', 'UUID of the dataset to train on')
    .requiredOption(
      '--target-column <name>',
      'name of the target column (must be in dataset.schema)',
    )
    .option('--algorithm <name>', 'algorithm key', 'xgboost_classifier')
    .option('--enable-hpo', 'run Optuna HPO before fit', false)
    .option('--hpo-trials <n>', 'number of HPO trials', (v) => parseInt(v, 10), 10)
    .option(
      '--runner-url <url>',
      'ml-runner base URL',
      process.env.ML_RUNNER_URL ?? 'http://localhost:8000',
    )
    .option('--token <token>', 'bearer token (defaults to $ML_RUNNER_TOKEN)')
    .option('--user-id <id>', 'creator user id', 'smoke-bridge-user')
    .option(
      '--poll-timeout-ms <ms>',
      'how long to wait for the run to terminate',
      (v) => parseInt(v, 10),
      15 * 60 * 1000,
    );

  program.parse(process.argv);
  const opts = program.opts<CliOpts & { token?: string }>();

  const token = opts.token ?? process.env.ML_RUNNER_TOKEN;
  if (!token) {
    console.error('❌ --token or $ML_RUNNER_TOKEN required');
    process.exit(1);
  }
  for (const required of [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'REDIS_URL',
  ]) {
    if (!process.env[required]) {
      console.error(`❌ env var $${required} is required`);
      process.exit(1);
    }
  }
  return { ...opts, token };
}


main().catch((err: any) => {
  console.error(`❌ Unhandled error: ${err?.message ?? err}`);
  if (err?.stack) console.error(err.stack);
  void stopMLTrainingWorker().catch(() => {});
  process.exit(1);
});
