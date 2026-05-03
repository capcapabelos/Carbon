#!/usr/bin/env tsx
// scripts/ml/smoke-train.ts
//
// End-to-end smoke for the Python ml-runner /train endpoint.
//
// What it does:
//   1. Looks up the snapshot (must be status='ready' — pre-materialize first
//      via `npm run ml:smoke-materialize -- --dataset-id <ds>`).
//   2. Inserts an `ml_training_runs` row with status='pending'.
//   3. Mints signed download URL for the snapshot Parquet.
//   4. Mints 3 signed upload URLs (model.joblib + metrics.json + importance.json).
//   5. POSTs to the runner's /train with bearer auth.
//   6. Streams + pretty-prints SSE events with timestamps.
//   7. Verifies post-run state in DB (run.status='succeeded',
//      ml_run_metrics rows present, ml_run_artifacts rows present)
//      and confirms each artifact exists in the bucket.
//
// Usage:
//   npx tsx scripts/ml/smoke-train.ts --snapshot-id <uuid> --target-column <col>
//   npm run ml:smoke-train -- --snapshot-id <uuid> --target-column <col>
//
// Required env:
//   ML_RUNNER_TOKEN
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Exit codes:
//   0  ok
//   1  setup / validation error
//   2  runner returned an error event or non-200 HTTP status
//   3  post-run verification mismatch

import crypto from 'crypto';
import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import {
  ML_BUCKETS,
  artifactPath,
  signedDownloadUrl,
  signedUploadUrl,
  snapshotSingleFilePath,
} from '@/lib/ml/storage';

interface CliOpts {
  snapshotId: string;
  targetColumn?: string;
  task: string;
  algorithm: string;
  enableHpo: boolean;
  hpoTrials: number;
  hp: Record<string, number | string | boolean>;
  runnerUrl: string;
  token: string;
  userId: string;
}


const SUPERVISED_TASKS = new Set([
  'binary_classification',
  'multiclass_classification',
  'regression',
]);


/**
 * Parses `--hp key=value` repeatable flag into a map. Numbers parse as
 * numbers (`n_clusters=5`), `true`/`false` as booleans, everything else
 * stays as a string. Forwarded into the wire's
 * `hyperparameters.extra` field by the runner.
 */
function parseHpKeyValue(raw: string, prev: Record<string, number | string | boolean>): Record<string, number | string | boolean> {
  const eq = raw.indexOf('=');
  if (eq <= 0) {
    throw new Error(`--hp must be key=value, got '${raw}'`);
  }
  const key = raw.slice(0, eq).trim();
  const valueStr = raw.slice(eq + 1).trim();
  let value: number | string | boolean = valueStr;
  if (valueStr === 'true') value = true;
  else if (valueStr === 'false') value = false;
  else if (valueStr !== '' && !Number.isNaN(Number(valueStr))) value = Number(valueStr);
  return { ...prev, [key]: value };
}

interface ParsedSse {
  event: string;
  data: any;
}

interface SnapshotRow {
  id: string;
  workspace_id: string;
  dataset_id: string;
  version: number;
  status: string;
  storage_uri: string | null;
  columns: Array<{ name: string; type: string; nullable?: boolean }>;
}

// ──────────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const opts = parseArgs();
  const startedAt = Date.now();
  const log = (msg: string) => {
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(3);
    console.log(`[${elapsed.padStart(7)}s] ${msg}`);
  };

  // ── 1. Look up the snapshot ─────────────────────────────────
  log(`📸 Looking up snapshot ${opts.snapshotId}`);
  const { data: snapshot, error: snapErr } = await supabaseAdmin
    .from('ml_dataset_snapshots')
    .select('id, workspace_id, dataset_id, version, status, storage_uri, columns')
    .eq('id', opts.snapshotId)
    .maybeSingle<SnapshotRow>();

  if (snapErr) {
    console.error(`❌ Snapshot lookup failed: ${snapErr.message}`);
    process.exit(1);
  }
  if (!snapshot) {
    console.error(`❌ Snapshot not found: ${opts.snapshotId}`);
    process.exit(1);
  }
  if (snapshot.status !== 'ready') {
    console.error(
      `❌ Snapshot status is '${snapshot.status}', expected 'ready'. ` +
      `Run \`npm run ml:smoke-materialize -- --dataset-id ${snapshot.dataset_id}\` first.`,
    );
    process.exit(1);
  }
  if (!snapshot.storage_uri) {
    console.error(`❌ Snapshot has no storage_uri`);
    process.exit(1);
  }

  log(`   workspace_id=${snapshot.workspace_id} version=${snapshot.version} cols=${snapshot.columns.length}`);

  // ── 2. Validate target column for supervised tasks ─────────
  const isSupervised = SUPERVISED_TASKS.has(opts.task);
  if (isSupervised && !opts.targetColumn) {
    console.error(
      `❌ --target-column is required for task '${opts.task}'`,
    );
    process.exit(1);
  }
  if (isSupervised) {
    const targetCol = snapshot.columns.find((c) => c.name === opts.targetColumn);
    if (!targetCol) {
      console.error(
        `❌ Target column '${opts.targetColumn}' not in snapshot. ` +
        `Available: ${snapshot.columns.map((c) => c.name).join(', ')}`,
      );
      process.exit(1);
    }
  }

  // For unsupervised tasks all snapshot columns become features.
  const featureColumns = snapshot.columns
    .filter((c) => !isSupervised || c.name !== opts.targetColumn)
    .map((c) => ({
      name: c.name,
      type: normalizeColumnType(c.type),
      nullable: c.nullable ?? true,
    }));
  if (featureColumns.length === 0) {
    console.error(`❌ No feature columns left after excluding target`);
    process.exit(1);
  }

  // ── 3. Insert pending run row ───────────────────────────────
  const runId = crypto.randomUUID();
  const idempotencyKey = `smoke-train:${runId}`;
  log(`📝 Creating ml_training_runs row run_id=${runId}`);

  const config = {
    algorithm: opts.algorithm,
    target_column: opts.targetColumn,
    hpo: { enabled: opts.enableHpo, n_trials: opts.hpoTrials },
  };
  const { error: insErr } = await supabaseAdmin.from('ml_training_runs').insert({
    id: runId,
    workspace_id: snapshot.workspace_id,
    name: `smoke-train ${runId.slice(0, 8)}`,
    description: 'smoke-train.ts E2E run',
    dataset_snapshot_id: snapshot.id,
    config,
    status: 'pending',
    idempotency_key: idempotencyKey,
    initiated_by: opts.userId,
  });
  if (insErr) {
    console.error(`❌ Run insert failed: ${insErr.message}`);
    process.exit(1);
  }

  // ── 4. Mint signed download URL for the snapshot Parquet ───
  const snapshotPath = snapshotSingleFilePath(
    snapshot.workspace_id,
    snapshot.dataset_id,
    snapshot.version,
  );
  log(`🔐 Minting signed download URL for ${ML_BUCKETS.SNAPSHOTS}/${snapshotPath}`);
  const downloadUrl = await signedDownloadUrl(ML_BUCKETS.SNAPSHOTS, snapshotPath, {
    ttlSeconds: 30 * 60,
  });

  // ── 5. Mint 3 signed upload URLs for the artifacts ─────────
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const buildTarget = async (fileName: string) => {
    const path = artifactPath(snapshot.workspace_id, runId, fileName);
    const upload = await signedUploadUrl(ML_BUCKETS.ARTIFACTS, path);
    const publicUrl = `${supabaseUrl}/storage/v1/object/${ML_BUCKETS.ARTIFACTS}/${path}`;
    return { signed_url: upload.signedUrl, object_path: path, public_url: publicUrl };
  };

  log(`🔐 Minting 3 signed upload URLs in ${ML_BUCKETS.ARTIFACTS}/${snapshot.workspace_id}/${runId}/`);
  const artifactUploads = {
    model: await buildTarget('model.joblib'),
    metrics: await buildTarget('metrics.json'),
    feature_importance: await buildTarget('feature_importance.json'),
  };

  // ── 6. POST to ml-runner ────────────────────────────────────
  log(
    `🚀 POST ${opts.runnerUrl}/train  run_id=${runId}  ` +
    `algorithm=${opts.algorithm}  task=${opts.task}  hpo=${opts.enableHpo}`,
  );

  const hasExtras = Object.keys(opts.hp).length > 0;
  const requestBody = {
    run_id: runId,
    workspace_id: snapshot.workspace_id,
    dataset_id: snapshot.dataset_id,
    snapshot_id: snapshot.id,
    snapshot_download_url: downloadUrl,
    algorithm: opts.algorithm,
    target: {
      column: isSupervised ? opts.targetColumn : null,
      task: opts.task,
    },
    feature_columns: featureColumns,
    hpo: { enabled: opts.enableHpo, n_trials: opts.hpoTrials },
    artifact_uploads: artifactUploads,
    // All --hp k=v go into `extra` so the smoke covers both KMeans
    // (n_clusters required) and sklearn fallbacks (C, max_iter, ...)
    // without duplicating the typed/extra split logic from the Node
    // adapter. For boosting the typed fields are taken from defaults.
    ...(hasExtras ? { hyperparameters: { extra: opts.hp } } : {}),
  };

  const response = await fetch(`${opts.runnerUrl}/train`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '<unreadable>');
    console.error(`❌ Runner returned HTTP ${response.status}: ${text}`);
    process.exit(2);
  }
  if (!response.body) {
    console.error(`❌ Runner returned no body to stream`);
    process.exit(2);
  }

  // ── 7. Stream SSE events ────────────────────────────────────
  let doneEvent: any = null;
  let errorEvent: any = null;

  for await (const evt of streamSseEvents(response.body)) {
    if (evt.event === 'progress') {
      log(`📡 progress  ${formatProgress(evt.data)}`);
    } else if (evt.event === 'done') {
      log(
        `✅ done  n_train=${evt.data.n_train}  n_val=${evt.data.n_val}  ` +
        `n_test=${evt.data.n_test}  duration=${evt.data.duration_ms}ms`,
      );
      doneEvent = evt.data;
    } else if (evt.event === 'error') {
      log(`❌ error  code=${evt.data?.code}  message=${evt.data?.message}`);
      errorEvent = evt.data;
    } else {
      log(`ℹ️  event=${evt.event}  data=${JSON.stringify(evt.data)}`);
    }
  }

  if (errorEvent) {
    console.error(
      `\n❌ Training failed at runner: code=${errorEvent.code} message=${errorEvent.message}`,
    );
    process.exit(2);
  }
  if (!doneEvent) {
    console.error(`\n❌ SSE stream ended without a 'done' or 'error' terminal event`);
    process.exit(2);
  }

  // ── 8. Verify run row ───────────────────────────────────────
  log(`🔍 Verifying ml_training_runs row...`);
  const { data: runRow, error: runErr } = await supabaseAdmin
    .from('ml_training_runs')
    .select('status, started_at, finished_at, duration_ms, error, error_code')
    .eq('id', runId)
    .maybeSingle();
  if (runErr || !runRow) {
    console.error(`❌ Could not re-read run: ${runErr?.message ?? 'no row'}`);
    process.exit(3);
  }
  if (runRow.status !== 'succeeded') {
    console.error(
      `❌ Run not succeeded (status=${runRow.status} error_code=${runRow.error_code} error=${runRow.error})`,
    );
    process.exit(3);
  }
  if (!runRow.started_at || !runRow.finished_at) {
    console.error(`❌ Run timestamps missing`);
    process.exit(3);
  }
  log(`   status=succeeded  duration_ms=${runRow.duration_ms}`);

  // ── 9. Verify metrics rows ──────────────────────────────────
  log(`🔍 Verifying ml_run_metrics rows...`);
  const { data: metrics, error: metErr, count: metricsCount } = await supabaseAdmin
    .from('ml_run_metrics')
    .select('key, value', { count: 'exact' })
    .eq('run_id', runId);
  if (metErr) {
    console.error(`❌ Metrics fetch failed: ${metErr.message}`);
    process.exit(3);
  }
  if (!metrics || metrics.length === 0) {
    console.error(`❌ No metrics persisted for run`);
    process.exit(3);
  }
  const valKeys = metrics.filter((m) => m.key.startsWith('val.')).length;
  const testKeys = metrics.filter((m) => m.key.startsWith('test.')).length;
  if (valKeys === 0 || testKeys === 0) {
    console.error(
      `❌ Metrics missing val.* or test.* prefix: val=${valKeys} test=${testKeys}`,
    );
    process.exit(3);
  }
  log(`   ${metricsCount ?? metrics.length} metrics persisted (val=${valKeys}, test=${testKeys})`);

  // ── 10. Verify artifact rows + bucket files ────────────────
  log(`🔍 Verifying ml_run_artifacts rows...`);
  const { data: artifacts, error: artErr } = await supabaseAdmin
    .from('ml_run_artifacts')
    .select('name, uri, hash, size_bytes, content_type, artifact_kind')
    .eq('run_id', runId);
  if (artErr || !artifacts) {
    console.error(`❌ Artifacts fetch failed: ${artErr?.message ?? 'no rows'}`);
    process.exit(3);
  }
  const expectedNames = ['model.joblib', 'metrics.json', 'feature_importance.json'];
  for (const expected of expectedNames) {
    if (!artifacts.find((a) => a.name === expected)) {
      console.error(`❌ Artifact row missing for ${expected}`);
      process.exit(3);
    }
  }
  log(`   ${artifacts.length} artifact rows present`);

  log(`🔍 Verifying objects in bucket ${ML_BUCKETS.ARTIFACTS}/${snapshot.workspace_id}/${runId}/`);
  const { data: list, error: listErr } = await supabaseAdmin.storage
    .from(ML_BUCKETS.ARTIFACTS)
    .list(`${snapshot.workspace_id}/${runId}`);
  if (listErr) {
    console.error(`❌ Storage list failed: ${listErr.message}`);
    process.exit(3);
  }
  for (const expected of expectedNames) {
    const file = list?.find((f) => f.name === expected);
    if (!file) {
      console.error(`❌ ${expected} not found in bucket`);
      console.error(`   bucket listing: ${JSON.stringify(list)}`);
      process.exit(3);
    }
    const observedSize = (file.metadata as any)?.size as number | undefined;
    log(`   ✅ ${expected} present (${observedSize ?? '?'}B)`);
  }

  log(`🎉 Smoke test passed`);
  process.exit(0);
}

// ──────────────────────────────────────────────────────────────────
// SSE streaming
// ──────────────────────────────────────────────────────────────────

async function* streamSseEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncIterable<ParsedSse> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const parsed = parseBlock(block);
        if (parsed) yield parsed;
      }
    }
    if (buffer.trim()) {
      const parsed = parseBlock(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseBlock(block: string): ParsedSse | null {
  let event = '';
  let data = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) event = line.slice(7).trim();
    else if (line.startsWith('data: ')) data = line.slice(6).trim();
  }
  if (!event) return null;
  try {
    return { event, data: data ? JSON.parse(data) : null };
  } catch {
    return { event, data };
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const SUPPORTED_TYPES = new Set([
  'integer',
  'number',
  'string',
  'boolean',
  'timestamp',
]);

function normalizeColumnType(raw: string): string {
  const lower = raw.toLowerCase();
  if (SUPPORTED_TYPES.has(lower)) return lower;
  if (/(^|\W)(int|bigint|smallint|serial)\b/.test(lower)) return 'integer';
  if (/(^|\W)(float|double|real|numeric|decimal)\b/.test(lower)) return 'number';
  if (/(^|\W)(bool)\b/.test(lower)) return 'boolean';
  if (/(timestamp|date|time)/.test(lower)) return 'timestamp';
  return 'string';
}

function formatProgress(data: any): string {
  const phase = data?.phase ?? '?';
  if (phase === 'download') {
    return `phase=download bytes=${data.bytes_downloaded}/${data.bytes_total}`;
  }
  if (phase === 'load') return `phase=load rows_loaded=${data.rows_loaded}`;
  if (phase === 'split') {
    return `phase=split n_train=${data.n_train} n_val=${data.n_val} n_test=${data.n_test}`;
  }
  if (phase === 'hpo') {
    return `phase=hpo trial=${data.trial_number}/${data.total_trials}`;
  }
  if (phase === 'eval' && data.metric_key) {
    return `phase=eval ${data.metric_key}=${Number(data.metric_value).toFixed(4)}`;
  }
  if (phase === 'upload' && data.artifact) {
    return `phase=upload artifact=${data.artifact} bytes=${data.bytes_uploaded}/${data.bytes_total}`;
  }
  return `phase=${phase}`;
}

function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('smoke-train')
    .description('End-to-end smoke test for the ml-runner /train endpoint.')
    .requiredOption('--snapshot-id <id>', 'UUID of a ready ml_dataset_snapshots row')
    .option(
      '--target-column <name>',
      'target column name (required for supervised tasks)',
    )
    .option(
      '--task <task>',
      'binary_classification | multiclass_classification | regression | clustering | anomaly_detection',
      'binary_classification',
    )
    .option('--algorithm <name>', 'algorithm key', 'xgboost_classifier')
    .option('--enable-hpo', 'run Optuna HPO before fit', false)
    .option('--hpo-trials <n>', 'number of HPO trials', (v) => parseInt(v, 10), 10)
    .option(
      '--hp <key=value>',
      'extra hyperparameter (repeatable, e.g. --hp n_clusters=5 --hp contamination=0.05)',
      parseHpKeyValue,
      {},
    )
    .option(
      '--runner-url <url>',
      'ml-runner base URL',
      process.env.ML_RUNNER_URL || 'http://localhost:8000',
    )
    .option('--token <token>', 'bearer token (defaults to $ML_RUNNER_TOKEN)')
    .option('--user-id <id>', 'creator user id', 'smoke-train-user');

  program.parse(process.argv);
  const opts = program.opts<CliOpts & { token?: string }>();

  const token = opts.token ?? process.env.ML_RUNNER_TOKEN;
  if (!token) {
    console.error('❌ --token or $ML_RUNNER_TOKEN required');
    process.exit(1);
  }
  for (const required of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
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
  process.exit(1);
});
