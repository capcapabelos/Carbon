// lib/notebooks/adapters.ts
//
// Service-layer wrappers for the adapter-state columns added in
// migration 20260926 (notebooks.adapter_class / .adapter_file_name /
// .adapter_last_verified_at). Callers that just need to read the
// canonical state should pull the columns off the Notebook row
// directly — these helpers exist for the WRITE paths.
//
// Write paths:
//   • AliasSidebar after `bridge.writeFile(<alias>_adapter.py)` lands
//   • Picker scan opportunistic write-back when listing the Hub
//     reveals an adapter that the DB didn't know about
//   • publish() server-side after a multipart upload with an
//     adapter_source file
//
// Forget paths:
//   • Picker scan self-heal when an opportunistic Hub HEAD reveals
//     the .py is gone
//   • Future: explicit "remove adapter" affordance in the UI

import type { SupabaseClient } from '@supabase/supabase-js';
import { NotebookError, NotebookNotFoundError } from './errors';
import type { Notebook } from './types';
import { getNotebookByIdOrFileId } from './queries';

export interface NotebookAdapterState {
  className: string;
  fileName: string;
  lastVerifiedAt: string;
}

/** Pull the adapter state off a notebook row in the canonical shape.
 *  Returns null when no adapter is recorded (DB CHECK enforces
 *  both-or-neither so we only need to gate on one column). */
export function adapterStateOf(notebook: Notebook): NotebookAdapterState | null {
  if (!notebook.adapterClass || !notebook.adapterFileName) return null;
  return {
    className: notebook.adapterClass,
    fileName: notebook.adapterFileName,
    lastVerifiedAt: notebook.adapterLastVerifiedAt ?? notebook.updatedAt,
  };
}

export interface RecordAdapterInput {
  /** Accepts either notebooks.id or project_files.id (file_id). The
   *  helper resolves both — callers don't have to know which they have. */
  notebookIdOrFileId: string;
  className: string;
  fileName: string;
  /** 'upload' (BaseAdapter) or 'external' (ExternalAdapter). Defaults to
   *  'upload' so adapter-bearing rows never carry a NULL kind. */
  kind?: 'upload' | 'external';
}

/** Record (or refresh) the adapter pointer on a notebook. Bumps
 *  `adapter_last_verified_at` to now() so the picker's self-heal
 *  cooldown knows when the last positive confirmation was. */
export async function recordNotebookAdapter(
  db: SupabaseClient,
  input: RecordAdapterInput,
): Promise<Notebook> {
  // Resolve first so callers get a clean 404 if the id is bad, and so
  // we always UPDATE by the canonical notebooks.id (not by file_id,
  // which isn't indexed for the WHERE clause).
  const notebook = await getNotebookByIdOrFileId(db, input.notebookIdOrFileId);

  const { error } = await db
    .from('notebooks')
    .update({
      adapter_class: input.className,
      adapter_file_name: input.fileName,
      adapter_kind: input.kind ?? 'upload',
      adapter_last_verified_at: new Date().toISOString(),
    })
    .eq('id', notebook.id);

  if (error) {
    throw new NotebookError(
      'NOTEBOOK_UPDATE_FAILED',
      `Could not record adapter for notebook ${notebook.id}: ${error.message}`,
      error,
    );
  }
  return {
    ...notebook,
    adapterClass: input.className,
    adapterFileName: input.fileName,
    adapterKind: input.kind ?? 'upload',
    adapterLastVerifiedAt: new Date().toISOString(),
  };
}

/** Clear the adapter pointer on a notebook. Used by the picker's
 *  self-heal when a verification HEAD reveals the .py was deleted
 *  outside our flow, and by future explicit "remove adapter"
 *  affordances. No-op (200) when no adapter was recorded. */
export async function forgetNotebookAdapter(
  db: SupabaseClient,
  notebookIdOrFileId: string,
): Promise<void> {
  const notebook = await getNotebookByIdOrFileId(db, notebookIdOrFileId);
  if (!notebook.adapterClass) return; // nothing to clear
  const { error } = await db
    .from('notebooks')
    .update({
      adapter_class: null,
      adapter_file_name: null,
      adapter_kind: null,
      adapter_last_verified_at: null,
    })
    .eq('id', notebook.id);
  if (error) {
    throw new NotebookError(
      'NOTEBOOK_UPDATE_FAILED',
      `Could not clear adapter for notebook ${notebook.id}: ${error.message}`,
      error,
    );
  }
}

/** Bump `adapter_last_verified_at` without changing the pointer.
 *  Used by the scan endpoint after a successful Hub HEAD verifies
 *  the existing record is still accurate — resets the self-heal
 *  cooldown so we don't re-verify for another window. */
export async function touchAdapterVerification(
  db: SupabaseClient,
  notebookId: string,
): Promise<void> {
  const { error } = await db
    .from('notebooks')
    .update({ adapter_last_verified_at: new Date().toISOString() })
    .eq('id', notebookId);
  if (error) {
    // Non-fatal: this is a cache-freshness write, not load-bearing.
    // Log and continue.
    // eslint-disable-next-line no-console
    console.warn('[adapters] touchAdapterVerification failed:', error.message);
  }
}

// Re-export for symmetry — callers usually want the not-found error
// type when wrapping the helpers above.
export { NotebookNotFoundError };
