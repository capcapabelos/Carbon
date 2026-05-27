// lib/ml/runs/snapshots.ts
//
// Dataset snapshot lifecycle for ML training runs.
//
// Snapshots are immutable point-in-time freezes of a dataset, keyed by
// (dataset_id, schema_hash). On submission we either:
//   1. Reuse an existing snapshot with status='ready' for the current
//      schema_hash — no rematerialization needed.
//   2. Create a new pending snapshot. The Python /materialize service
//      (PR4.2) flips it to 'ready' once Parquet is uploaded to Storage.
//
// PR4.0 only writes the lifecycle row. The actual data dump lives in
// PR4.2 (Python streams PG cursor → pyarrow → Supabase Storage).

import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveDatasetId } from '@/lib/datasets/resolveDatasetId';
import type { DatasetColumn, DatasetSnapshot, SnapshotStatus } from '../types';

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

interface SnapshotRow {
  id: string;
  workspace_id: string;
  dataset_id: string;
  version: number;
  row_count: number;
  schema_hash: string;
  columns: DatasetColumn[];
  storage_uri: string | null;
  storage_format: 'parquet' | 'jsonl' | 'csv';
  status: SnapshotStatus;
  error: string | null;
  materialized_at: string | null;
  partition_count: number;
}

const SNAPSHOT_COLS = `
  id, workspace_id, dataset_id, version, row_count, schema_hash, columns,
  storage_uri, storage_format, status, error, materialized_at, partition_count
`;

function rowToSnapshot(row: SnapshotRow): DatasetSnapshot {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    datasetId: row.dataset_id,
    version: row.version,
    rowCount: row.row_count,
    schemaHash: row.schema_hash,
    columns: row.columns,
    storageUri: row.storage_uri,
    storageFormat: row.storage_format,
    status: row.status,
    error: row.error,
    materializedAt: row.materialized_at,
    partitionCount: row.partition_count,
  };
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

interface ResolvedSchema {
  columns: DatasetColumn[];
  schemaHash: string;
  rowCount: number;
}

async function resolveDatasetSchema(
  db: SupabaseClient,
  datasetId: string,
): Promise<ResolvedSchema> {
  const { data, error } = await db
    .from('datasets')
    .select('id, schema, row_count')
    .eq('id', datasetId)
    .maybeSingle<DatasetRow>();

  if (error) throw new Error(`dataset_lookup_failed: ${error.message}`);
  if (!data) throw new Error('dataset_not_found');

  const columns = normalizeColumns(data.schema);
  if (columns.length === 0) throw new Error('dataset_schema_empty');

  return {
    columns,
    schemaHash: hashColumns(columns),
    rowCount: data.row_count ?? 0,
  };
}

/**
 * Look up the latest ready snapshot for (dataset_id, schema_hash) within
 * the caller's workspace. Returns null if none exists. Workspace scoping
 * is enforced by RLS on supabaseRLS, but we add the explicit filter for
 * defense in depth.
 */
async function findReusableSnapshot(
  db: SupabaseClient,
  workspaceId: string,
  datasetId: string,
  schemaHash: string,
): Promise<DatasetSnapshot | null> {
  const { data, error } = await db
    .from('ml_dataset_snapshots')
    .select(SNAPSHOT_COLS)
    .eq('workspace_id', workspaceId)
    .eq('dataset_id', datasetId)
    .eq('schema_hash', schemaHash)
    .eq('status', 'ready')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle<SnapshotRow>();

  if (error) throw new Error(`snapshot_lookup_failed: ${error.message}`);
  return data ? rowToSnapshot(data) : null;
}

/**
 * Insert a new snapshot row in 'pending' state. storage_uri stays NULL
 * until /materialize completes. Version is auto-incremented per
 * dataset_id; UNIQUE (dataset_id, version) catches concurrent inserts —
 * caller may retry, the next call will see the new version and bump.
 */
async function createPendingSnapshot(
  db: SupabaseClient,
  input: CreateSnapshotInput,
  schema: ResolvedSchema,
): Promise<DatasetSnapshot> {
  const { data: latest } = await db
    .from('ml_dataset_snapshots')
    .select('version')
    .eq('dataset_id', input.datasetId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle<{ version: number }>();

  const nextVersion = (latest?.version ?? 0) + 1;

  const { data: inserted, error } = await db
    .from('ml_dataset_snapshots')
    .insert({
      workspace_id: input.workspaceId,
      dataset_id: input.datasetId,
      version: nextVersion,
      row_count: schema.rowCount,
      schema_hash: schema.schemaHash,
      columns: schema.columns,
      storage_uri: null,
      storage_format: 'parquet',
      status: 'pending',
      partition_count: 1,
      created_by: input.createdBy,
    })
    .select(SNAPSHOT_COLS)
    .single<SnapshotRow>();

  if (error || !inserted) throw new Error(`snapshot_insert_failed: ${error?.message ?? 'unknown'}`);
  return rowToSnapshot(inserted);
}

/**
 * Snapshot resolution entry point used by createTrainingRun.
 * Either reuses the latest ready snapshot for the current schema or
 * inserts a new pending one. The caller learns whether materialization
 * still needs to happen via the `reused` flag and `snapshot.status`.
 */
export async function findOrCreateSnapshot(
  db: SupabaseClient,
  input: CreateSnapshotInput,
): Promise<{ snapshot: DatasetSnapshot; reused: boolean }> {
  // Pickers across the app (FileBrowserModal, search) hand over a
  // `project_files.id` instead of the underlying `datasets.id`.
  // Canonicalize at the entry so every downstream query uses the real id.
  const resolvedDatasetId = await resolveDatasetId(input.datasetId);
  if (!resolvedDatasetId) throw new Error('dataset_not_found');
  const canonicalInput: CreateSnapshotInput = { ...input, datasetId: resolvedDatasetId };

  const schema = await resolveDatasetSchema(db, canonicalInput.datasetId);

  const reusable = await findReusableSnapshot(
    db,
    canonicalInput.workspaceId,
    canonicalInput.datasetId,
    schema.schemaHash,
  );
  if (reusable) return { snapshot: reusable, reused: true };

  const created = await createPendingSnapshot(db, canonicalInput, schema);
  return { snapshot: created, reused: false };
}

/**
 * Always insert a fresh pending snapshot, never reuse. Used by smoke
 * tests + ops scripts that want to exercise the materialization path
 * on every run. Production code paths must use findOrCreateSnapshot.
 */
export async function forceCreateNewSnapshot(
  db: SupabaseClient,
  input: CreateSnapshotInput,
): Promise<DatasetSnapshot> {
  const resolvedDatasetId = await resolveDatasetId(input.datasetId);
  if (!resolvedDatasetId) throw new Error('dataset_not_found');
  const canonicalInput: CreateSnapshotInput = { ...input, datasetId: resolvedDatasetId };

  const schema = await resolveDatasetSchema(db, canonicalInput.datasetId);
  return createPendingSnapshot(db, canonicalInput, schema);
}
