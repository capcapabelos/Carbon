// lib/lakehouse/iceberg-native-write.ts
//
// Stage 0c · P2 — the iceberg-native write orchestration shared by all three
// oleada-1 sinks (DatasetWriter full_sync, ingest API, parse). It writes a
// dataset snapshot straight to the lakehouse and keeps ONLY the control plane in
// Postgres — dataset_rows is never touched:
//
//   1. open a dataset_transactions ledger row (so the freshness oracle + canary
//      see a committed txn for this dataset)
//   2. stream the rows to ml-runner POST /lakehouse/ingest (the snapshot)
//   3. commit the ledger txn
//   4. record the snapshot in iceberg_sync_log as 'succeeded' — this is what makes
//      the Stage 0b read-seam oracle report the dataset caught-up, reusing all of
//      0b's machinery with zero new freshness code
//   5. update datasets stats (row_count, schema, size) — no dataset_rows write
//
// The async poller MUST skip iceberg_native datasets (write-router doc 04 §3,
// enforced in sync-poller.ts), otherwise it would re-mirror this committed txn by
// reading the now-empty dataset_rows and overwrite the snapshot with zero rows.

import supabaseAdmin from '@/lib/db/client';
import { resolveIcebergSchema } from '@/lib/types/iceberg-types';
import { ingestDatasetToIceberg } from './ingest-client';

export interface NativeWriteColumns {
  name: string;
  type?: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

export interface NativeWriteResult {
  transactionId: string;
  rows: number;
  snapshotId: number | null;
  sizeBytes: number;
  identifier: string;
}

export interface NativeWriteOptions {
  datasetId: string;
  workspaceId: string | null;
  /** The dataset's column schema (BASE types); resolved to Iceberg types here. */
  columns: NativeWriteColumns[];
  /** The rows to write (the JSONB `data` payloads). row_index is stamped server-side. */
  rows: AsyncIterable<Record<string, unknown>>;
  /** 'replace' = full overwrite snapshot (full_sync); 'upsert' = merge the delta by
   *  the dataset PRIMARY KEY (incremental_sync); 'append' = append a batch (CDC
   *  changelog). Defaults to 'replace'. */
  writeMode?: 'replace' | 'upsert' | 'append';
  namespace?: string;
  metadata?: Record<string, unknown>;
}

export async function writeIcebergNativeSnapshot(
  opts: NativeWriteOptions,
): Promise<NativeWriteResult> {
  const { datasetId, workspaceId, columns, rows } = opts;
  const writeMode = opts.writeMode ?? 'replace';
  const fields = resolveIcebergSchema(columns);
  const primaryKey = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  if (writeMode === 'upsert' && primaryKey.length === 0) {
    throw new Error(
      `[iceberg-native] upsert (incremental) needs a primary key, but dataset ${datasetId} has none in its schema`,
    );
  }

  // 1. Open the ledger transaction (control plane stays in Postgres). upsert and
  //    append are incremental changes (APPEND-class); a replace is a full SNAPSHOT.
  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: datasetId,
      type: writeMode === 'replace' ? 'SNAPSHOT' : 'APPEND',
      status: 'open',
      metadata: { ...(opts.metadata ?? {}), sink: 'iceberg_native', write_mode: writeMode },
    })
    .select('id')
    .single();
  if (txnErr || !txn) {
    throw new Error(`[iceberg-native] ledger txn open failed: ${txnErr?.message ?? 'no row'}`);
  }
  const txnId = txn.id as string;

  try {
    // 2. Stream the rows straight to the lakehouse — dataset_rows is NOT touched.
    const result = await ingestDatasetToIceberg(datasetId, fields, rows, {
      namespace: opts.namespace,
      writeMode,
      primaryKey,
    });

    const now = new Date().toISOString();

    // 3. Commit the ledger txn.
    await supabaseAdmin
      .from('dataset_transactions')
      .update({
        status: 'committed',
        row_count: result.rows,
        size_bytes: result.size_bytes,
        committed_at: now,
      })
      .eq('id', txnId);

    // 4. Record the snapshot so the freshness oracle reports caught-up.
    await supabaseAdmin.from('iceberg_sync_log').insert({
      dataset_id: datasetId,
      pg_transaction_id: txnId,
      workspace_id: workspaceId,
      status: 'succeeded',
      iceberg_table: result.identifier,
      iceberg_snapshot_id: result.snapshot_id,
      rows: result.rows,
      size_bytes: result.size_bytes,
      // Fase 2: native writes always carry the __row_index/__row_id identity cols.
      has_identity: true,
      started_at: now,
      finished_at: now,
    });

    // 5. Update dataset stats. Columns already carry the PK by this point (full
    //    discovery / ensurePrimaryKey upstream), so we persist them as-is.
    await supabaseAdmin
      .from('datasets')
      .update({
        row_count: result.rows,
        size_bytes: result.size_bytes,
        column_count: columns.length,
        schema: columns,
        last_sync_at: now,
        status: 'active',
        sync_error: null,
      })
      .eq('id', datasetId);

    return {
      transactionId: txnId,
      rows: result.rows,
      snapshotId: result.snapshot_id,
      sizeBytes: result.size_bytes,
      identifier: result.identifier,
    };
  } catch (err: any) {
    await supabaseAdmin
      .from('dataset_transactions')
      .update({ status: 'aborted' })
      .eq('id', txnId)
      .then(() => {}, () => {}); // fire-and-forget — don't mask the original error
    throw err;
  }
}
