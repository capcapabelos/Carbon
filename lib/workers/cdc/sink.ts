// lib/workers/cdc/sink.ts
// The output side of the CDC engine: materialise the change-stream dataset in
// the NODE database (via workerDb) and append change rows to it. Mirrors the
// house producer pattern (model-node-materialiser / transformPaths): rows land
// in dataset_rows with a grouping transaction_id and a row_index continued from
// MAX(row_index); the datasets row carries the running count + status. The
// output is APPEND-only (the change stream), so we never delete or upsert rows.

import { randomUUID } from 'node:crypto';
import { workerDb } from '@/lib/db/worker-pool';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { writeIcebergNativeSnapshot } from '@/lib/lakehouse/iceberg-native-write';
import { CdcSyncError } from './errors';
import type { DatasetSchemaCol } from './schema';

/** The cdc_syncs row fields the sink needs to materialise the output dataset. */
export interface CdcSyncRow {
  id: string;
  workspace_id: string;
  created_by: string | null;
  table_name: string;
  sync_resource_id: string | null;
  output_dataset_name: string | null;
  output_dataset_id: string | null;
  output_dataset_file_id: string | null;
  output_project_id: string | null;
  output_folder_id: string | null;
}

export interface OutputDataset { datasetId: string; fileId: string | null; created: boolean; }

/** Resolve (reuse) or create the change-stream output dataset, and link it back
 *  onto cdc_syncs (output_dataset_id / output_dataset_file_id). */
export async function ensureCdcOutputDataset(sync: CdcSyncRow, datasetSchema: DatasetSchemaCol[]): Promise<OutputDataset> {
  // Reuse an already-materialised dataset (re-activation after a restart).
  if (sync.output_dataset_id) {
    const r = await workerDb.query<{ id: string }>(
      `SELECT id FROM datasets WHERE id = $1 AND workspace_id = $2`,
      [sync.output_dataset_id, sync.workspace_id],
    );
    if (r.rows.length > 0) {
      return { datasetId: sync.output_dataset_id, fileId: sync.output_dataset_file_id, created: false };
    }
  }

  if (!sync.output_project_id) {
    throw new CdcSyncError('config_invalid', 'The CDC sync has no output location — pick a project/folder for the output dataset before activating it.');
  }

  const name = (sync.output_dataset_name || sync.table_name || 'cdc_stream').trim();
  // Atomic: the project_files satellite + datasets row + the back-link onto
  // cdc_syncs land together (no orphaned project_files if a step fails).
  const { datasetId, fileId } = await workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const res = await createDatasetArtifact(client, {
        workspaceId: sync.workspace_id,
        projectId: sync.output_project_id as string,
        createdBy: sync.created_by ?? '',
        parentId: sync.output_folder_id ?? null,
        name,
        service: 'cdc_stream',
        metadata: {
          service: 'cdc_stream',
          cdc_sync_id: sync.id,
          source_table: sync.sync_resource_id,
        },
        schema: datasetSchema,
      });
      await client.query(
        `UPDATE cdc_syncs SET output_dataset_id = $1, output_dataset_file_id = $2, updated_at = now() WHERE id = $3`,
        [res.datasetId, res.fileId, sync.id],
      );
      await client.query('COMMIT');
      return res;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    }
  });

  return { datasetId, fileId, created: true };
}

/** Append a batch of change rows to the stream dataset AND advance the dataset's
 *  running count, atomically in one transaction. row_index continues from
 *  MAX(row_index) so the stream stays a monotonic, ordered changelog (WITH
 *  ORDINALITY makes the in-batch order deterministic). Atomicity keeps the
 *  invariant row_count ≥ MAX(row_index): rows and the count never diverge if a
 *  step fails mid-flush. Returns the count written. */
export async function writeChangeBatch(datasetId: string, rows: Record<string, unknown>[]): Promise<number> {
  if (rows.length === 0) return 0;

  // ── Stage 0c write seam (doc 04) — cdc.append surface ──
  // For an iceberg_native CDC dataset, append the change batch straight to the
  // lakehouse (monotonic row_index continued server-side); dataset_rows is NOT
  // written. Defaults to pg → existing path below, unchanged.
  const sink = await resolveDatasetRowSink('cdc.append', datasetId);
  if (sink.sink === 'iceberg') {
    const { rows: dsr } = await workerDb.query<{ schema: any[]; workspace_id: string | null }>(
      `SELECT schema, workspace_id FROM datasets WHERE id = $1`,
      [datasetId],
    );
    const columns = Array.isArray(dsr[0]?.schema) ? dsr[0].schema : [];
    async function* iter(): AsyncIterable<Record<string, unknown>> {
      for (const r of rows) yield r;
    }
    await writeIcebergNativeSnapshot({
      datasetId,
      workspaceId: dsr[0]?.workspace_id ?? null,
      columns,
      rows: iter(),
      writeMode: 'append',
      metadata: { sink_caller: 'cdc' },
    });
    return rows.length;
  }

  const transactionId = randomUUID();
  await workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      await client.query(
        `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)
           SELECT $1::uuid, $2::uuid,
                  (COALESCE((SELECT MAX(row_index) FROM dataset_rows WHERE dataset_id = $1), -1) + ord)::bigint,
                  elem
             FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(elem, ord)`,
        [datasetId, transactionId, JSON.stringify(rows)],
      );
      await client.query(
        `UPDATE datasets
            SET row_count = COALESCE(row_count, 0) + $2, status = 'active', last_sync_at = now()
          WHERE id = $1`,
        [datasetId, rows.length],
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    }
  });
  return rows.length;
}
