// lib/ml/runs/snapshots.ts
//
// Dataset snapshot creation. A snapshot pins the dataset at a moment so a
// training run is reproducible.
//
// PR3 stub: storage_uri is a `placeholder://` URI, columns/row_count come
// from the live `datasets` row. Real materialization (dump rows to
// parquet/jsonl in object storage) lands in PR4.

import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DatasetColumn, DatasetSnapshot } from '../types';

export interface CreateSnapshotInput {
  workspaceId: string;
  datasetId: string;
  createdBy: string;
}

interface DatasetRow {
  id: string;
  schema: unknown;
  row_count: number | null;
}

function normalizeColumns(rawSchema: unknown): DatasetColumn[] {
  if (!Array.isArray(rawSchema)) return [];
  return rawSchema
    .map((c: any) => {
      const name = c?.name ?? c?.column_name ?? (typeof c === 'string' ? c : null);
      if (!name) return null;
      return {
        name: String(name),
        type: String(c?.type ?? c?.data_type ?? 'unknown'),
        nullable: c?.nullable === undefined ? true : Boolean(c.nullable),
      } as DatasetColumn;
    })
    .filter((c): c is DatasetColumn => c !== null);
}

function hashColumns(columns: DatasetColumn[]): string {
  const canonical = columns
    .map((c) => `${c.name}:${c.type}:${c.nullable ? '1' : '0'}`)
    .sort()
    .join('|');
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Create a new snapshot for a dataset. The version is auto-incremented per
 * dataset_id by reading the current MAX(version). UNIQUE (dataset_id, version)
 * catches concurrent inserts; caller may retry.
 */
export async function createDatasetSnapshot(
  db: SupabaseClient,
  input: CreateSnapshotInput,
): Promise<DatasetSnapshot> {
  const { data: dataset, error: dsErr } = await db
    .from('datasets')
    .select('id, schema, row_count')
    .eq('id', input.datasetId)
    .maybeSingle<DatasetRow>();

  if (dsErr) throw new Error(`dataset_lookup_failed: ${dsErr.message}`);
  if (!dataset) throw new Error('dataset_not_found');

  const columns = normalizeColumns(dataset.schema);
  if (columns.length === 0) throw new Error('dataset_schema_empty');

  const schemaHash = hashColumns(columns);
  const rowCount = dataset.row_count ?? 0;

  const { data: latest } = await db
    .from('ml_dataset_snapshots')
    .select('version')
    .eq('dataset_id', input.datasetId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle<{ version: number }>();

  const nextVersion = (latest?.version ?? 0) + 1;
  const storageUri = `placeholder://datasets/${input.datasetId}/snapshot/v${nextVersion}`;

  const { data: inserted, error: insErr } = await db
    .from('ml_dataset_snapshots')
    .insert({
      workspace_id: input.workspaceId,
      dataset_id: input.datasetId,
      version: nextVersion,
      row_count: rowCount,
      schema_hash: schemaHash,
      columns,
      storage_uri: storageUri,
      storage_format: 'parquet',
      created_by: input.createdBy,
    })
    .select('id, workspace_id, dataset_id, version, row_count, schema_hash, columns, storage_uri, storage_format')
    .single();

  if (insErr || !inserted) throw new Error(`snapshot_insert_failed: ${insErr?.message ?? 'unknown'}`);

  return {
    id: inserted.id,
    workspaceId: inserted.workspace_id,
    datasetId: inserted.dataset_id,
    version: inserted.version,
    rowCount: inserted.row_count,
    schemaHash: inserted.schema_hash,
    columns: inserted.columns as DatasetColumn[],
    storageUri: inserted.storage_uri,
    storageFormat: inserted.storage_format as 'parquet' | 'jsonl' | 'csv',
  };
}
