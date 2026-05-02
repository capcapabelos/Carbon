#!/usr/bin/env tsx
// scripts/ml/smoke-materialize.ts
//
// End-to-end smoke for the Python ml-runner /materialize endpoint.
//
// What it does:
//   1. Looks up the target dataset (workspace_id, schema, row_count).
//   2. Forces a fresh `ml_dataset_snapshots` row in 'pending'.
//   3. Mints a signed upload URL for ml-snapshots/<ws>/<ds>/v<n>/data.parquet.
//   4. POSTs to the runner's /materialize with bearer auth.
//   5. Streams + pretty-prints SSE events with timestamps.
//   6. Verifies post-run state in DB (status='ready', storage_uri set,
//      size_bytes > 0) and confirms the Parquet object exists in the
//      bucket.
//
// Designed for both local dev (`docker-compose up ml-runner`) and
// post-deploy validation against staging/prod.
//
// Usage:
//   npx tsx scripts/ml/smoke-materialize.ts --dataset-id <uuid>
//   npm run ml:smoke-materialize -- --dataset-id <uuid>
//
// Required env:
//   ML_RUNNER_TOKEN
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Exit codes:
//   0  ok
//   1  setup / validation error (bad args, missing dataset, etc.)
//   2  runner returned an error event or non-200 HTTP status
//   3  post-run verification mismatch

import crypto from 'crypto';
import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import { forceCreateNewSnapshot } from '@/lib/ml/runs/snapshots';
import {
  ML_BUCKETS,
  signedUploadUrl,
  snapshotSingleFilePath,
} from '@/lib/ml/storage';

interface CliOpts {
  datasetId: string;
  runnerUrl: string;
  token: string;
  userId: string;
}

interface ParsedSse {
  event: string;
  data: any;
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

  // ── 1. Look up the dataset ──────────────────────────────────
  log(`📦 Looking up dataset ${opts.datasetId}`);
  const { data: dataset, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, schema, row_count')
    .eq('id', opts.datasetId)
    .maybeSingle();

  if (dsErr) {
    console.error(`❌ Dataset lookup failed: ${dsErr.message}`);
    process.exit(1);
  }
  if (!dataset) {
    console.error(`❌ Dataset not found: ${opts.datasetId}`);
    process.exit(1);
  }
  if (!dataset.workspace_id) {
    console.error(`❌ Dataset has no workspace_id — cannot materialize`);
    process.exit(1);
  }

  log(`   workspace_id=${dataset.workspace_id} row_count=${dataset.row_count ?? '?'}`);

  // ── 2. Force a fresh pending snapshot ───────────────────────
  log(`📸 Creating new pending snapshot (always fresh, never reuse)`);
  let snapshot;
  try {
    snapshot = await forceCreateNewSnapshot(supabaseAdmin, {
      workspaceId: dataset.workspace_id,
      datasetId: opts.datasetId,
      createdBy: opts.userId,
    });
  } catch (err: any) {
    console.error(`❌ Snapshot creation failed: ${err.message}`);
    process.exit(1);
  }

  log(
    `✅ snapshot.id=${snapshot.id} version=${snapshot.version} ` +
    `cols=${snapshot.columns.length} schema_hash=${snapshot.schemaHash.slice(0, 8)}…`,
  );

  // ── 3. Mint signed upload URL ───────────────────────────────
  const objectPath = snapshotSingleFilePath(
    dataset.workspace_id,
    opts.datasetId,
    snapshot.version,
  );
  log(`🔐 Minting signed upload URL for ${ML_BUCKETS.SNAPSHOTS}/${objectPath}`);

  const upload = await signedUploadUrl(ML_BUCKETS.SNAPSHOTS, objectPath);
  // The runner persists this string verbatim into ml_dataset_snapshots.storage_uri.
  // We use the canonical Supabase Storage object URL — private bucket, so this
  // URL needs to be re-signed for download, but it's the stable identifier.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publicUrl = `${supabaseUrl}/storage/v1/object/${ML_BUCKETS.SNAPSHOTS}/${objectPath}`;

  // ── 4. POST to ml-runner ────────────────────────────────────
  const runId = crypto.randomUUID();
  log(`🚀 POST ${opts.runnerUrl}/materialize  run_id=${runId}`);

  const requestBody = {
    run_id: runId,
    snapshot_id: snapshot.id,
    workspace_id: dataset.workspace_id,
    dataset_id: opts.datasetId,
    version: snapshot.version,
    expected_row_count: dataset.row_count ?? 0,
    columns: snapshot.columns.map((c) => ({
      name: c.name,
      type: normalizeColumnType(c.type),
      nullable: c.nullable ?? true,
    })),
    upload: {
      signed_url: upload.signedUrl,
      object_path: objectPath,
      public_url: publicUrl,
    },
  };

  const response = await fetch(`${opts.runnerUrl}/materialize`, {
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

  // ── 5. Stream SSE events ────────────────────────────────────
  let doneEvent: any = null;
  let errorEvent: any = null;

  for await (const evt of streamSseEvents(response.body)) {
    if (evt.event === 'progress') {
      const phase = evt.data?.phase ?? '?';
      let detail = '';
      if (phase === 'stream') {
        detail = `rows_read=${evt.data.rows_read}`;
      } else if (phase === 'upload') {
        const pct = Math.floor((evt.data.bytes_uploaded / evt.data.bytes_total) * 100);
        detail = `bytes=${evt.data.bytes_uploaded}/${evt.data.bytes_total} (${pct}%)`;
      }
      log(`📡 progress  phase=${phase}${detail ? '  ' + detail : ''}`);
    } else if (evt.event === 'done') {
      log(
        `✅ done  rows=${evt.data.row_count}  size=${evt.data.size_bytes}B  ` +
        `partitions=${evt.data.partition_count}  duration=${evt.data.duration_ms}ms  ` +
        `sha256=${String(evt.data.sha256 ?? '').slice(0, 12)}…`,
      );
      doneEvent = evt.data;
    } else if (evt.event === 'error') {
      log(`❌ error  code=${evt.data?.code} message=${evt.data?.message}`);
      errorEvent = evt.data;
    } else {
      log(`ℹ️  event=${evt.event}  data=${JSON.stringify(evt.data)}`);
    }
  }

  if (errorEvent) {
    console.error(
      `\n❌ Materialization failed at runner: code=${errorEvent.code} message=${errorEvent.message}`,
    );
    process.exit(2);
  }
  if (!doneEvent) {
    console.error(`\n❌ SSE stream ended without a 'done' or 'error' terminal event`);
    process.exit(2);
  }

  // ── 6. Verify DB state ──────────────────────────────────────
  log(`🔍 Verifying ml_dataset_snapshots row...`);
  const { data: ready, error: readyErr } = await supabaseAdmin
    .from('ml_dataset_snapshots')
    .select('status, storage_uri, size_bytes, materialized_at, partition_count, error')
    .eq('id', snapshot.id)
    .maybeSingle();

  if (readyErr || !ready) {
    console.error(`❌ Could not re-read snapshot: ${readyErr?.message ?? 'no row'}`);
    process.exit(3);
  }
  if (ready.status !== 'ready') {
    console.error(
      `❌ Snapshot is not ready (status=${ready.status} error=${ready.error ?? 'none'})`,
    );
    process.exit(3);
  }
  if (!ready.storage_uri) {
    console.error(`❌ storage_uri is null on a 'ready' snapshot`);
    process.exit(3);
  }
  if (ready.storage_uri !== publicUrl) {
    console.error(
      `❌ storage_uri mismatch:\n   expected=${publicUrl}\n   actual  =${ready.storage_uri}`,
    );
    process.exit(3);
  }
  if (!ready.size_bytes || ready.size_bytes <= 0) {
    console.error(`❌ size_bytes is ${ready.size_bytes} on a 'ready' snapshot`);
    process.exit(3);
  }

  log(
    `   status=ready  size_bytes=${ready.size_bytes}  ` +
    `materialized_at=${ready.materialized_at}  partition_count=${ready.partition_count}`,
  );

  // ── 7. Verify file in bucket ────────────────────────────────
  const dirPath = `${dataset.workspace_id}/${opts.datasetId}/v${snapshot.version}`;
  log(`🔍 Verifying object in bucket ${ML_BUCKETS.SNAPSHOTS}/${dirPath}/data.parquet`);

  const { data: list, error: listErr } = await supabaseAdmin.storage
    .from(ML_BUCKETS.SNAPSHOTS)
    .list(dirPath);

  if (listErr) {
    console.error(`❌ Storage list failed: ${listErr.message}`);
    process.exit(3);
  }
  const file = list?.find((f) => f.name === 'data.parquet');
  if (!file) {
    console.error(`❌ data.parquet not found in ${dirPath}`);
    console.error(`   bucket listing: ${JSON.stringify(list)}`);
    process.exit(3);
  }

  const observedSize = (file.metadata as any)?.size as number | undefined;
  if (observedSize !== undefined && observedSize !== ready.size_bytes) {
    console.error(
      `❌ size_bytes mismatch:\n   db=${ready.size_bytes}\n   storage=${observedSize}`,
    );
    process.exit(3);
  }
  log(`   ✅ data.parquet present, observed_size=${observedSize ?? '?'}`);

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
    // Flush any trailing single block (no terminating \n\n).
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

/** Normalize the schema column type to one the Python service supports. */
function normalizeColumnType(raw: string): string {
  const lower = raw.toLowerCase();
  if (SUPPORTED_TYPES.has(lower)) return lower;
  // Best-effort coercion of common Postgres / dataset type names.
  if (/(^|\W)(int|bigint|smallint|serial)\b/.test(lower)) return 'integer';
  if (/(^|\W)(float|double|real|numeric|decimal)\b/.test(lower)) return 'number';
  if (/(^|\W)(bool)\b/.test(lower)) return 'boolean';
  if (/(timestamp|date|time)/.test(lower)) return 'timestamp';
  return 'string';
}

function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('smoke-materialize')
    .description('End-to-end smoke test for the ml-runner /materialize endpoint.')
    .requiredOption('--dataset-id <id>', 'UUID of the dataset to materialize')
    .option(
      '--runner-url <url>',
      'ml-runner base URL',
      process.env.ML_RUNNER_URL || 'http://localhost:8000',
    )
    .option('--token <token>', 'bearer token (defaults to $ML_RUNNER_TOKEN)')
    .option('--user-id <id>', 'creator user id (Clerk userId)', 'smoke-test-user');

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
