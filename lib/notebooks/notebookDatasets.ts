// lib/notebooks/notebookDatasets.ts
//
// CRUD on notebook_datasets — pulled-dataset bindings per notebook.
// Each row is a reference: the dataset's rows live in dataset_rows
// keyed by dataset_id, and the binding only stores who owns it,
// what it points at, and a denormalized name so the side-panel can
// render without a JOIN if the dataset row is gone.
//
// `pull` is idempotent — the UNIQUE(notebook_id, dataset_id) index
// turns "pull twice" into "return the existing row".

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  NotebookError,
  NotebookDatasetNotFoundError,
} from './errors';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export type NotebookDatasetState = 'pending' | 'ready' | 'error';

export interface NotebookDataset {
  id: string;
  workspaceId: string;
  notebookId: string;
  datasetId: string;

  sourceName: string;
  state: NotebookDatasetState;
  error: string | null;
  metadata: Record<string, unknown>;

  createdBy: string | null;
  createdAt: string;
  updatedAt: string;

  // Enriched from datasets via PostgREST embed (null if the source
  // is gone or RLS-hidden — sourceName above is the safe fallback).
  dataset: {
    id: string;
    name: string;
    displayName: string | null;
    service: string;
    rowCount: number | null;
    sizeBytes: number | null;
    status: string | null;
    contentType: string | null;
  } | null;
}

interface NotebookDatasetRow {
  id: string;
  workspace_id: string;
  notebook_id: string;
  dataset_id: string;
  source_name: string;
  state: NotebookDatasetState;
  error: string | null;
  metadata: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Embedded resource via PostgREST FK alias.
  datasets: {
    id: string;
    name: string;
    display_name: string | null;
    service: string;
    row_count: number | null;
    size_bytes: number | null;
    status: string | null;
    content_type: string | null;
  } | null;
}

const NOTEBOOK_DATASET_COLS = `
  id, workspace_id, notebook_id, dataset_id, source_name, state,
  error, metadata, created_by, created_at, updated_at,
  datasets (
    id, name, display_name, service, row_count, size_bytes, status, content_type
  )
`.replace(/\s+/g, ' ').trim();

function rowToNotebookDataset(row: NotebookDatasetRow): NotebookDataset {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    notebookId: row.notebook_id,
    datasetId: row.dataset_id,
    sourceName: row.source_name,
    state: row.state,
    error: row.error,
    metadata: row.metadata ?? {},
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dataset: row.datasets
      ? {
          id: row.datasets.id,
          name: row.datasets.name,
          displayName: row.datasets.display_name,
          service: row.datasets.service,
          rowCount: row.datasets.row_count,
          sizeBytes: row.datasets.size_bytes,
          status: row.datasets.status,
          contentType: row.datasets.content_type,
        }
      : null,
  };
}

// ─────────────────────────────────────────────────────────────────
// List
// ─────────────────────────────────────────────────────────────────

export async function listNotebookDatasets(
  db: SupabaseClient,
  notebookId: string,
): Promise<NotebookDataset[]> {
  const { data, error } = await db
    .from('notebook_datasets')
    .select(NOTEBOOK_DATASET_COLS)
    .eq('notebook_id', notebookId)
    .order('created_at', { ascending: true })
    .returns<NotebookDatasetRow[]>();

  if (error) {
    throw new NotebookError(
      'NOTEBOOK_DATASET_LIST_FAILED',
      error.message,
      error,
    );
  }
  return (data ?? []).map(rowToNotebookDataset);
}

// ─────────────────────────────────────────────────────────────────
// Pull (idempotent insert)
// ─────────────────────────────────────────────────────────────────

export interface PullNotebookDatasetInput {
  workspaceId: string;
  notebookId: string;
  datasetId: string;
  sourceName: string;
  createdBy?: string | null;
  metadata?: Record<string, unknown>;
}

export async function pullNotebookDataset(
  db: SupabaseClient,
  input: PullNotebookDatasetInput,
): Promise<NotebookDataset> {
  const insertRow = {
    workspace_id: input.workspaceId,
    notebook_id: input.notebookId,
    dataset_id: input.datasetId,
    source_name: input.sourceName,
    metadata: input.metadata ?? {},
    created_by: input.createdBy ?? null,
  };

  const { data, error } = await db
    .from('notebook_datasets')
    .insert(insertRow)
    .select(NOTEBOOK_DATASET_COLS)
    .single<NotebookDatasetRow>();

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      // Idempotent contract: the same dataset is pulled at most once
      // into a given notebook. Fetch and return the existing row.
      const { data: existing, error: fetchErr } = await db
        .from('notebook_datasets')
        .select(NOTEBOOK_DATASET_COLS)
        .eq('notebook_id', input.notebookId)
        .eq('dataset_id', input.datasetId)
        .maybeSingle<NotebookDatasetRow>();
      if (fetchErr) {
        throw new NotebookError(
          'NOTEBOOK_DATASET_LOOKUP_FAILED',
          fetchErr.message,
          fetchErr,
        );
      }
      if (!existing) {
        throw new NotebookError(
          'NOTEBOOK_DATASET_INSERT_FAILED',
          'duplicate insert returned no existing row',
        );
      }
      return rowToNotebookDataset(existing);
    }
    throw new NotebookError(
      'NOTEBOOK_DATASET_INSERT_FAILED',
      error.message,
      error,
    );
  }
  if (!data) {
    throw new NotebookError(
      'NOTEBOOK_DATASET_INSERT_FAILED',
      'no row returned',
    );
  }
  return rowToNotebookDataset(data);
}

// ─────────────────────────────────────────────────────────────────
// Remove
// ─────────────────────────────────────────────────────────────────

export async function removeNotebookDataset(
  db: SupabaseClient,
  bindingId: string,
): Promise<void> {
  const { data, error } = await db
    .from('notebook_datasets')
    .delete()
    .eq('id', bindingId)
    .select('id')
    .maybeSingle<{ id: string }>();

  if (error) {
    throw new NotebookError(
      'NOTEBOOK_DATASET_DELETE_FAILED',
      error.message,
      error,
    );
  }
  if (!data) throw new NotebookDatasetNotFoundError(`id=${bindingId}`);
}

// ─────────────────────────────────────────────────────────────────
// Read by id (used by the binding-scoped DELETE route to RLS-check
// before deleting; also useful for future PATCH state transitions).
// ─────────────────────────────────────────────────────────────────

export async function getNotebookDatasetById(
  db: SupabaseClient,
  bindingId: string,
): Promise<NotebookDataset> {
  const { data, error } = await db
    .from('notebook_datasets')
    .select(NOTEBOOK_DATASET_COLS)
    .eq('id', bindingId)
    .maybeSingle<NotebookDatasetRow>();

  if (error) {
    throw new NotebookError(
      'NOTEBOOK_DATASET_LOOKUP_FAILED',
      error.message,
      error,
    );
  }
  if (!data) throw new NotebookDatasetNotFoundError(`id=${bindingId}`);
  return rowToNotebookDataset(data);
}
