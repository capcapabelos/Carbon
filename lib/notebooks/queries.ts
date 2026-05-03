// lib/notebooks/queries.ts
//
// CRUD on notebooks. PostgREST returns code '23505' on UNIQUE
// violations; we map (workspace_id, name) collisions to
// NotebookNameTakenError and (workspace_id, path) collisions to
// NotebookPathTakenError so the API layer can surface a 409.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { KernelSpec, Notebook, NotebookState } from './types';
import {
  NotebookError,
  NotebookNameTakenError,
  NotebookNotFoundError,
  NotebookPathTakenError,
} from './errors';

const NOTEBOOK_COLS = `
  id, workspace_id, project_id, file_id, name, description, path,
  kernel_spec, state, last_opened_at, last_executed_at, cell_count,
  size_bytes, fingerprint, tags, metadata, created_by, created_at,
  updated_at
`.replace(/\s+/g, ' ').trim();

interface NotebookRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  name: string;
  description: string | null;
  path: string;
  kernel_spec: KernelSpec;
  state: NotebookState;
  last_opened_at: string | null;
  last_executed_at: string | null;
  cell_count: number;
  size_bytes: number;
  fingerprint: string | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function rowToNotebook(row: NotebookRow): Notebook {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    projectId: row.project_id,
    fileId: row.file_id,
    name: row.name,
    description: row.description,
    path: row.path,
    kernelSpec: row.kernel_spec,
    state: row.state,
    lastOpenedAt: row.last_opened_at,
    lastExecutedAt: row.last_executed_at,
    cellCount: row.cell_count,
    sizeBytes: row.size_bytes,
    fingerprint: row.fingerprint,
    tags: row.tags ?? [],
    metadata: row.metadata ?? {},
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// Create
// ─────────────────────────────────────────────────────────────────

export interface CreateNotebookInput {
  id?: string;            // caller-supplied uuid; lets us derive path from id atomically
  workspaceId: string;
  projectId: string;      // FK → user_projects(id) — owning project
  fileId: string;         // FK → project_files(id) — 1:1 satellite (created by caller)
  name: string;
  description?: string;
  path: string;
  kernelSpec?: KernelSpec;
  tags?: string[];
  metadata?: Record<string, unknown>;
  createdBy?: string;
}

export async function createNotebook(
  db: SupabaseClient,
  input: CreateNotebookInput,
): Promise<Notebook> {
  const insertRow: Record<string, unknown> = {
    workspace_id: input.workspaceId,
    project_id: input.projectId,
    file_id: input.fileId,
    name: input.name,
    description: input.description ?? null,
    path: input.path,
    kernel_spec: input.kernelSpec ?? 'python3',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
    created_by: input.createdBy ?? null,
  };
  if (input.id) insertRow.id = input.id;

  const { data, error } = await db
    .from('notebooks')
    .insert(insertRow)
    .select(NOTEBOOK_COLS)
    .single<NotebookRow>();

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      // Distinguish (workspace_id, path) vs (workspace_id, name) — path
      // collision is operationally interesting (caller owns id→path
      // generation), name collision is user-visible.
      const detail = (error as { details?: string }).details ?? '';
      if (detail.includes('path')) throw new NotebookPathTakenError(input.path);
      throw new NotebookNameTakenError(input.name);
    }
    throw new NotebookError('NOTEBOOK_INSERT_FAILED', error.message, error);
  }
  if (!data) throw new NotebookError('NOTEBOOK_INSERT_FAILED', 'no row returned');
  return rowToNotebook(data);
}

// ─────────────────────────────────────────────────────────────────
// Read
// ─────────────────────────────────────────────────────────────────

export async function getNotebookById(
  db: SupabaseClient,
  id: string,
): Promise<Notebook> {
  const { data, error } = await db
    .from('notebooks')
    .select(NOTEBOOK_COLS)
    .eq('id', id)
    .maybeSingle<NotebookRow>();

  if (error) throw new NotebookError('NOTEBOOK_LOOKUP_FAILED', error.message, error);
  if (!data) throw new NotebookNotFoundError(`id=${id}`);
  return rowToNotebook(data);
}

export interface ListNotebooksInput {
  workspaceId: string;
  state?: NotebookState;
  limit?: number;
}

export async function listNotebooks(
  db: SupabaseClient,
  input: ListNotebooksInput,
): Promise<Notebook[]> {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  let q = db
    .from('notebooks')
    .select(NOTEBOOK_COLS)
    .eq('workspace_id', input.workspaceId);
  if (input.state) q = q.eq('state', input.state);

  const { data, error } = await q
    .order('updated_at', { ascending: false })
    .limit(limit)
    .returns<NotebookRow[]>();

  if (error) throw new NotebookError('NOTEBOOK_LIST_FAILED', error.message, error);
  return (data ?? []).map(rowToNotebook);
}

// ─────────────────────────────────────────────────────────────────
// Update
// ─────────────────────────────────────────────────────────────────

export interface UpdateNotebookInput {
  name?: string;
  description?: string | null;
  tags?: string[];
  metadata?: Record<string, unknown>;
  lastOpenedAt?: string;
  lastExecutedAt?: string;
  cellCount?: number;
  sizeBytes?: number;
  fingerprint?: string | null;
}

export async function updateNotebook(
  db: SupabaseClient,
  id: string,
  patch: UpdateNotebookInput,
): Promise<Notebook> {
  const dbPatch: Record<string, unknown> = {};
  if (patch.name !== undefined)            dbPatch.name = patch.name;
  if (patch.description !== undefined)     dbPatch.description = patch.description;
  if (patch.tags !== undefined)            dbPatch.tags = patch.tags;
  if (patch.metadata !== undefined)        dbPatch.metadata = patch.metadata;
  if (patch.lastOpenedAt !== undefined)    dbPatch.last_opened_at = patch.lastOpenedAt;
  if (patch.lastExecutedAt !== undefined)  dbPatch.last_executed_at = patch.lastExecutedAt;
  if (patch.cellCount !== undefined)       dbPatch.cell_count = patch.cellCount;
  if (patch.sizeBytes !== undefined)       dbPatch.size_bytes = patch.sizeBytes;
  if (patch.fingerprint !== undefined)     dbPatch.fingerprint = patch.fingerprint;

  if (Object.keys(dbPatch).length === 0) {
    return getNotebookById(db, id);
  }

  const { data, error } = await db
    .from('notebooks')
    .update(dbPatch)
    .eq('id', id)
    .select(NOTEBOOK_COLS)
    .maybeSingle<NotebookRow>();

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new NotebookNameTakenError(String(patch.name ?? ''));
    }
    throw new NotebookError('NOTEBOOK_UPDATE_FAILED', error.message, error);
  }
  if (!data) throw new NotebookNotFoundError(`id=${id}`);
  return rowToNotebook(data);
}

export async function archiveNotebook(
  db: SupabaseClient,
  id: string,
): Promise<Notebook> {
  const { data, error } = await db
    .from('notebooks')
    .update({ state: 'archived' })
    .eq('id', id)
    .select(NOTEBOOK_COLS)
    .maybeSingle<NotebookRow>();

  if (error) throw new NotebookError('NOTEBOOK_ARCHIVE_FAILED', error.message, error);
  if (!data) throw new NotebookNotFoundError(`id=${id}`);
  return rowToNotebook(data);
}

export async function unarchiveNotebook(
  db: SupabaseClient,
  id: string,
): Promise<Notebook> {
  const { data, error } = await db
    .from('notebooks')
    .update({ state: 'active' })
    .eq('id', id)
    .select(NOTEBOOK_COLS)
    .maybeSingle<NotebookRow>();

  if (error) throw new NotebookError('NOTEBOOK_ARCHIVE_FAILED', error.message, error);
  if (!data) throw new NotebookNotFoundError(`id=${id}`);
  return rowToNotebook(data);
}

export async function deleteNotebook(
  db: SupabaseClient,
  id: string,
): Promise<void> {
  const { error } = await db.from('notebooks').delete().eq('id', id);
  if (error) throw new NotebookError('NOTEBOOK_DELETE_FAILED', error.message, error);
}
