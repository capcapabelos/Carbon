// lib/notebooks/queries.ts
//
// CRUD on notebooks. PostgREST returns code '23505' on UNIQUE
// violations; the only remaining UNIQUE index since Phase 3.4 is
// (workspace_id, name), so any 23505 here maps to NotebookNameTakenError
// (the API layer surfaces it as 409).

import type { SupabaseClient } from '@supabase/supabase-js';
import type { KernelSpec, Notebook, NotebookState } from './types';
import {
  NotebookError,
  NotebookNameTakenError,
  NotebookNotFoundError,
} from './errors';

const NOTEBOOK_COLS = `
  id, workspace_id, project_id, file_id, name, description, path,
  kernel_spec, state, last_opened_at, last_executed_at, cell_count,
  size_bytes, fingerprint, tags, metadata, current_branch_id,
  adapter_class, adapter_file_name, adapter_last_verified_at, adapter_kind,
  created_by, created_at, updated_at
`.replace(/\s+/g, ' ').trim();

interface NotebookRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  name: string;
  description: string | null;
  // Deprecated columns (Phase 3.4) — kept nullable in DB; reads only.
  path: string | null;
  kernel_spec: KernelSpec | null;
  cell_count: number | null;
  size_bytes: number | null;
  fingerprint: string | null;
  last_executed_at: string | null;
  // Active columns
  state: NotebookState;
  last_opened_at: string | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  // Branches paradigm (migration 20260653) — NOT NULL after backfill.
  current_branch_id: string;
  // Adapter state (migration 20260926) — both-or-neither per DB CHECK.
  // Populated by AliasSidebar after it writes the .py, and by the
  // publish endpoint when a version lands with an adapter source.
  adapter_class: string | null;
  adapter_file_name: string | null;
  adapter_last_verified_at: string | null;
  // Adapter kind (migration 20261112) — 'upload' | 'external'. NULL on
  // legacy adapter-bearing rows; coalesced to 'upload' in rowToNotebook.
  adapter_kind: 'upload' | 'external' | null;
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
    currentBranchId: row.current_branch_id,
    adapterClass: row.adapter_class,
    adapterFileName: row.adapter_file_name,
    adapterLastVerifiedAt: row.adapter_last_verified_at,
    // Single source of truth for the NULL→'upload' coalesce: kind is
    // non-null whenever an adapter exists, null when none.
    adapterKind: row.adapter_class ? (row.adapter_kind ?? 'upload') : null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ─────────────────────────────────────────────────────────────────
// Create
// ─────────────────────────────────────────────────────────────────

export interface CreateNotebookInput {
  id?: string;            // caller-supplied uuid; named-server name on the Hub side
  workspaceId: string;
  projectId: string;      // FK → user_projects(id) — owning project
  fileId: string;         // FK → project_files(id) — 1:1 satellite (created by caller)
  name: string;
  description?: string;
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
      // The (workspace_id, path) UNIQUE index was dropped in Phase 3.4
      // — only (workspace_id, name) remains. Any 23505 here is a name
      // collision, surfaced as 409 by the API layer.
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

/** Look up a notebook by EITHER its `notebooks.id` OR its `file_id`
 *  (= `project_files.id`). UI surfaces like FileBrowserModal hand back
 *  the file row's id (which is what project_files.id contains), while
 *  server-side helpers historically take notebooks.id. Accepting both
 *  here means callers don't need to do a separate roundtrip just to
 *  translate ids before issuing a notebook-scoped request. */
export async function getNotebookByIdOrFileId(
  db: SupabaseClient,
  id: string,
): Promise<Notebook> {
  const { data, error } = await db
    .from('notebooks')
    .select(NOTEBOOK_COLS)
    .or(`id.eq.${id},file_id.eq.${id}`)
    .maybeSingle<NotebookRow>();

  if (error) throw new NotebookError('NOTEBOOK_LOOKUP_FAILED', error.message, error);
  if (!data) throw new NotebookNotFoundError(`id_or_file_id=${id}`);
  return rowToNotebook(data);
}

/** Look up a notebook by its `(workspace_id, name)` pair. Returns null
 *  instead of throwing on miss so callers can do an explicit
 *  find-or-create branch without try/catch.
 *
 *  Name uniqueness moved from per-workspace to per-folder (migration
 *  20261117), so a workspace CAN now hold several notebooks with the
 *  same name in different folders. This is a best-effort "find-or-append"
 *  helper (canvas "Analyze in Jupyter"); we return the oldest match and
 *  cap at one row so the call never throws on a multi-row result. */
export async function findNotebookByName(
  db: SupabaseClient,
  input: { workspaceId: string; name: string },
): Promise<Notebook | null> {
  const { data, error } = await db
    .from('notebooks')
    .select(NOTEBOOK_COLS)
    .eq('workspace_id', input.workspaceId)
    .eq('name', input.name)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle<NotebookRow>();

  if (error) throw new NotebookError('NOTEBOOK_LOOKUP_FAILED', error.message, error);
  return data ? rowToNotebook(data) : null;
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

  // Hide notebooks whose project_files row was moved to trash. The
  // satellite row survives a soft-trash, so the file row is the source of
  // truth for "active" — same pattern as the pipelines list.
  let rows = data ?? [];
  const fileIds = rows.map((r) => r.file_id).filter(Boolean);
  if (fileIds.length > 0) {
    const { data: trashedRows } = await db
      .from('project_files')
      .select('id')
      .in('id', fileIds)
      .eq('trash_status', 'trashed');
    const trashed = new Set((trashedRows ?? []).map((r: { id: string }) => r.id));
    if (trashed.size > 0) rows = rows.filter((r) => !trashed.has(r.file_id));
  }
  return rows.map(rowToNotebook);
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

  // Per-folder name uniqueness lives on the project_files row
  // (ux_project_files_artifact_path, migration 20261117), not on the
  // notebooks satellite. When the name changes, update the file row
  // FIRST so a same-folder collision is rejected before the satellite,
  // and so the Files tab name stays in sync with the notebook.
  if (patch.name !== undefined) {
    const { data: nb, error: lookupErr } = await db
      .from('notebooks')
      .select('file_id')
      .eq('id', id)
      .maybeSingle<{ file_id: string }>();
    if (lookupErr) throw new NotebookError('NOTEBOOK_UPDATE_FAILED', lookupErr.message, lookupErr);
    if (!nb) throw new NotebookNotFoundError(`id=${id}`);

    const { error: fileErr } = await db
      .from('project_files')
      .update({ name: patch.name })
      .eq('id', nb.file_id);
    if (fileErr) {
      if ((fileErr as { code?: string }).code === '23505') {
        throw new NotebookNameTakenError(String(patch.name));
      }
      throw new NotebookError('NOTEBOOK_UPDATE_FAILED', fileErr.message, fileErr);
    }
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

export async function deleteNotebook(
  db: SupabaseClient,
  id: string,
): Promise<void> {
  const { error } = await db.from('notebooks').delete().eq('id', id);
  if (error) throw new NotebookError('NOTEBOOK_DELETE_FAILED', error.message, error);
}
