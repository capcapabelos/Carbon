// scripts/lakehouse-cutover.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0c · P3 — the per-dataset cutover engine (reverse-shadow → flip).
//
// Safely moves ONE dataset from Postgres-authoritative to iceberg_native, gated
// by the content checksum. One direction. The sequence:
//
//   check  <ds>            checksum PG vs the current Iceberg table (the dual-write
//                          mirror). Must MATCH before flipping — proves the pipeline
//                          faithfully holds this dataset's values.
//   flip   <ds> --commit   gate on check, then set the dataset-scoped write flags to
//                          iceberg_native (poller now skips it; next sync writes the
//                          native snapshot with row_index). Dry-run without --commit.
//   verify <ds>            checksum PG vs the NATIVE snapshot (run AFTER the first
//                          native sync) — proves the native write path is faithful
//                          for this dataset too.
//
// Read cutover + drain are deliberate follow-ups (printed as next steps): flip the
// dataset's readers with scripts/lakehouse-flags.ts, then drain in P5. Interactive
// STRICT readers stay on PG until the Carbon cache (P4) — draining a dataset they
// serve before P4 regresses p95.
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-cutover.ts check  <datasetId>
//   dotenv -e .env.local -- tsx scripts/lakehouse-cutover.ts flip   <datasetId> [--commit] [--force]
//   dotenv -e .env.local -- tsx scripts/lakehouse-cutover.ts verify <datasetId>
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { workerDb } from '@/lib/db/worker-pool';
import { resolveIcebergSchema, type IcebergField } from '@/lib/types/iceberg-types';
import { checksumDataset, type ChecksumResult } from '@/lib/lakehouse/checksum-client';
import { writeIcebergNativeSnapshot } from '@/lib/lakehouse/iceberg-native-write';

interface DatasetMeta {
  columns: Array<{ name: string; type?: string; nullable?: boolean; isPrimaryKey?: boolean }>;
  workspaceId: string | null;
}

// The writers that can produce a dataset. Flipping all of them dataset-scoped
// covers connector full_sync, incremental_sync (merge-on-read by PK), and file
// ingest/parse — so whichever path runs next writes native, never the drained
// dataset_rows. The poller skip-guard fires on ANY iceberg_native dataset flag.
// `pipeline.output` (2d.2) covers the transform/join/split Apply-path + the deploy
// materialiser — its native write is triggered by a RE-DEPLOY / re-apply (not the
// poller), so after `flip` the dataset must be re-deployed to emit the native
// snapshot, then `verify`. Only the replace-safe (first-deploy / empty-target)
// case writes native today; merge/append-preservante + delta fail loud (2d.3).
const CUTOVER_WRITERS = ['sync.full', 'sync.incremental', 'ingest.api', 'cdc.append', 'pipeline.output'];

async function loadFields(datasetId: string): Promise<IcebergField[]> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('schema')
    .eq('id', datasetId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const schema = data?.schema;
  if (!Array.isArray(schema) || schema.length === 0) {
    throw new Error(`dataset ${datasetId} has no schema`);
  }
  return resolveIcebergSchema(schema);
}

async function loadDatasetMeta(datasetId: string): Promise<DatasetMeta> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('schema, workspace_id')
    .eq('id', datasetId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const schema = data?.schema;
  if (!Array.isArray(schema) || schema.length === 0) {
    throw new Error(`dataset ${datasetId} has no schema`);
  }
  return { columns: schema, workspaceId: (data?.workspace_id as string | null) ?? null };
}

/** Stream the dataset's current PG rows (the `data` payloads) by keyset on
 *  row_index — memory-bounded for a large backfill. */
async function* pgRowStream(datasetId: string): AsyncIterable<Record<string, unknown>> {
  const PAGE = 1000;
  let last = -1;
  for (;;) {
    const { rows } = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(
      `SELECT row_index, data FROM dataset_rows
        WHERE dataset_id = $1 AND row_index > $2
        ORDER BY row_index LIMIT $3`,
      [datasetId, last, PAGE],
    );
    if (rows.length === 0) break;
    for (const r of rows) {
      yield r.data;
      last = r.row_index;
    }
    if (rows.length < PAGE) break;
  }
}

function reportChecksum(c: ChecksumResult): void {
  console.log(`  pg_rows=${c.pg_rows}  iceberg_rows=${c.iceberg_rows}`);
  console.log(`  pg_digest=${c.pg_digest}`);
  console.log(`  ice_digest=${c.iceberg_digest}`);
  console.log(`  match=${c.match ? '✅ MATCH' : '❌ MISMATCH'}`);
}

async function check(datasetId: string): Promise<ChecksumResult> {
  const fields = await loadFields(datasetId);
  console.log(`[cutover] checksum PG vs Iceberg for ${datasetId} …`);
  const c = await checksumDataset(datasetId, fields);
  reportChecksum(c);
  return c;
}

async function setNativeFlag(writerId: string, datasetId: string): Promise<void> {
  // One override per (writer, dataset) scope — replace any existing.
  await supabaseAdmin
    .from('lakehouse_write_flags')
    .delete()
    .eq('writer_id', writerId)
    .eq('scope_dataset_id', datasetId);
  const { error } = await supabaseAdmin.from('lakehouse_write_flags').insert({
    writer_id: writerId,
    mode: 'iceberg_native',
    scope_dataset_id: datasetId,
    note: 'Stage 0c cutover',
    updated_at: new Date().toISOString(),
    updated_by: 'lakehouse-cutover-cli',
  });
  if (error) throw new Error(error.message);
}

async function backfill(datasetId: string): Promise<void> {
  // For a dataset with no Iceberg mirror, write the FIRST native snapshot from the
  // current PG rows (reusing the iceberg-native write path: txn → ingest → commit →
  // sync_log → stats). Flip to iceberg_native FIRST so the poller skips it and
  // can't race. The real gate is `verify` afterwards (checksum PG vs native).
  const meta = await loadDatasetMeta(datasetId);
  console.log(`[cutover] backfilling native snapshot for ${datasetId} from PG …`);
  const res = await writeIcebergNativeSnapshot({
    datasetId,
    workspaceId: meta.workspaceId,
    columns: meta.columns,
    rows: pgRowStream(datasetId),
    metadata: { source: 'cutover_backfill' },
  });
  console.log(
    `  ✅ wrote ${res.rows} rows → snapshot ${res.snapshotId} (${res.identifier}), txn ${res.transactionId}`,
  );
  console.log(`  next: tsx scripts/lakehouse-cutover.ts verify ${datasetId}`);
}

async function flip(datasetId: string, argv: string[]): Promise<void> {
  const commit = argv.includes('--commit');
  const force = argv.includes('--force');

  // Pre-check is best-effort: a dataset with no mirror yet (NoSuchTable) can't be
  // compared — the gate then becomes `verify` after the native write. A real
  // MISMATCH still blocks (unless --force).
  let c: ChecksumResult | null = null;
  try {
    c = await check(datasetId);
  } catch (err: any) {
    console.warn(`  (pre-check unavailable — likely no mirror yet: ${err.message})`);
    console.warn('  → proceeding; the post-backfill `verify` is the real gate.');
  }
  if (c && !c.match && !force) {
    throw new Error('checksum MISMATCH — refusing to flip. Re-sync, or pass --force to override.');
  }
  if (!commit) {
    console.log('\n(dry-run) would set iceberg_native for:', CUTOVER_WRITERS.join(', '));
    console.log('Re-run with --commit to apply.');
    return;
  }
  for (const w of CUTOVER_WRITERS) await setNativeFlag(w, datasetId);
  console.log(`\n✅ ${datasetId} → iceberg_native (writers: ${CUTOVER_WRITERS.join(', ')})`);
  console.log('   The poller now skips this dataset. Next steps:');
  console.log(`   1. Write the first native snapshot — either trigger a connector sync, OR backfill now:`);
  console.log(`        tsx scripts/lakehouse-cutover.ts backfill ${datasetId}`);
  console.log(`   2. tsx scripts/lakehouse-cutover.ts verify ${datasetId}`);
  console.log('   3. Flip its readers to iceberg (scripts/lakehouse-flags.ts set <reader> iceberg --dataset ' + datasetId + ').');
  console.log('   4. (P5) drain dataset_rows once verified. NB: interactive STRICT readers need P4 first.');
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const datasetId = argv[1];
  if (!datasetId && cmd !== undefined && ['check', 'flip', 'verify', 'backfill'].includes(cmd)) {
    throw new Error(`usage: ${cmd} <datasetId>`);
  }
  if (cmd === 'check') {
    const c = await check(datasetId);
    process.exit(c.match ? 0 : 1);
  } else if (cmd === 'verify') {
    console.log('[cutover] verifying NATIVE snapshot vs PG (run AFTER the native write):');
    const c = await check(datasetId);
    process.exit(c.match ? 0 : 1);
  } else if (cmd === 'flip') {
    await flip(datasetId, argv);
    process.exit(0);
  } else if (cmd === 'backfill') {
    await backfill(datasetId);
    process.exit(0);
  } else {
    console.log(
      'commands: check <ds> | flip <ds> [--commit] [--force] | backfill <ds> | verify <ds>',
    );
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('[lakehouse-cutover] FAILED:', err.message ?? err);
  process.exit(1);
});
