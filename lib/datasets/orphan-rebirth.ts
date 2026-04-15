// lib/datasets/orphan-rebirth.ts
//
// Single source of truth for the "orphan rebirth" paradigm.
//
// When a user trashes + permanently deletes a source, its datasets are
// marked orphaned (status='orphaned' on the row, metadata.orphaned=true on
// the project_files entry). When the user later reconnects the SAME source
// (fresh credential, fresh source folder) and triggers a sync against the
// same logical tables, we want to refresh the existing data IN PLACE
// instead of creating duplicate datasets.
//
// This module exposes three primitives that the dataset writer + API
// preview both use:
//
//   findOrphanCandidates  → detection (shared by API preview and worker)
//   rebirthOrphanInPlace  → re-parents the orphan to the new sync
//   deleteShadowDuplicate → cleans up duplicates left by previous broken runs
//
// The detection accepts TWO signals as "this dataset is orphaned":
//   1. datasets.status === 'orphaned' — the canonical disconnect flag
//   2. The dataset's credential_id no longer exists in user_credentials
//      (dead-credential fallback). This catches legacy data where the
//      disconnect ran before bug fixes were in place AND any future
//      code path that orphans datasets without going through the
//      canonical endpoint.

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface OrphanCandidate {
  id: string;
  name: string;
  file_id: string | null;
  project_id: string | null;
  credential_id: string | null;
  status: string | null;
  sync_file_id: string | null;
  storage_backend: string | null;
}

export interface RebirthContext {
  newCredentialId: string | null;
  newSyncFileId: string | null;
  newProjectId: string;
  newFolderId: string | null;
  newServiceType: string;
  newFileType: string;
}

// ============================================================================
// DETECTION
// ============================================================================

/**
 * Looks up orphan candidates for (user, service, names). Returns a Map keyed
 * by dataset name. The most recently updated orphan wins per name.
 *
 * `excludeSyncFileId` lets the caller skip rows already bound to the current
 * sync — used by the dataset-writer's shadow duplicate path so it doesn't
 * accidentally pick the duplicate as its own orphan.
 *
 * Network cost: 2 round trips total (datasets + user_credentials), regardless
 * of how many names are queried. Caps at 500 names per call to keep query
 * size bounded.
 */
export async function findOrphanCandidates(
  userId: string,
  serviceType: string,
  names: string[],
  options?: { excludeSyncFileId?: string | null },
): Promise<Map<string, OrphanCandidate>> {
  if (names.length === 0) return new Map();

  const { data: candidates, error } = await supabaseAdmin
    .from('datasets')
    .select(
      'id, name, file_id, project_id, credential_id, status, sync_file_id, storage_backend, updated_at',
    )
    .eq('created_by', userId)
    .eq('service', serviceType)
    .in('name', names.slice(0, 500))
    .order('updated_at', { ascending: false });

  if (error || !candidates) {
    if (error) {
      // eslint-disable-next-line no-console
      console.error('[orphan-rebirth] findOrphanCandidates error:', error.message);
    }
    return new Map();
  }

  // Pull live credentials once for the dead-credential fallback. UUIDs are
  // small so the set fits comfortably in memory even for power users.
  const { data: liveCreds } = await supabaseAdmin
    .from('user_credentials')
    .select('id')
    .eq('created_by', userId);
  const liveCredentialIds = new Set<string>(
    (liveCreds ?? []).map((c: any) => c.id as string),
  );

  const result = new Map<string, OrphanCandidate>();
  for (const c of candidates as any[]) {
    if (options?.excludeSyncFileId && c.sync_file_id === options.excludeSyncFileId) continue;
    const isOrphan =
      c.status === 'orphaned' ||
      (c.credential_id && !liveCredentialIds.has(c.credential_id));
    if (!isOrphan) continue;
    // ORDER BY updated_at DESC ensures the first hit per name is the freshest
    if (!result.has(c.name)) {
      result.set(c.name, {
        id: c.id,
        name: c.name,
        file_id: c.file_id,
        project_id: c.project_id,
        credential_id: c.credential_id,
        status: c.status,
        sync_file_id: c.sync_file_id,
        storage_backend: c.storage_backend,
      });
    }
  }
  return result;
}

// ============================================================================
// READ-TIME ENRICHMENT
// ============================================================================

/**
 * Enriches a list of dataset-shaped rows with the orphan flag, computed
 * from BOTH signals at read time:
 *
 *   1. row.status === 'orphaned' — the canonical write-time flag
 *   2. row.credential_id refers to a credential that no longer exists in
 *      user_credentials — the dead-credential fallback
 *
 * Mutates each row in place: when EITHER signal is true, sets
 * `row.status = 'orphaned'` and (if the row supports it) `row.is_orphaned
 * = true`. Returns the same array for chaining.
 *
 * Why this exists: every API endpoint that serves dataset rows hits this
 * function on its way out. The frontend reads `row.status === 'orphaned'`
 * everywhere, so by overwriting that single column at the API boundary
 * we make the entire app self-healing — even if the disconnect path
 * silently fails to write the column, every surface in the UI still
 * shows the orphan icon because the credential is dead.
 *
 * Cost: ONE round trip total (loads live credentials once), regardless
 * of how many rows are passed in. Cached per call — call it once per
 * request, never per row.
 */
export async function enrichDatasetsWithOrphanFlag<
  T extends { status?: string | null; credential_id?: string | null },
>(userId: string, rows: T[]): Promise<T[]> {
  if (!rows || rows.length === 0) return rows;

  // Pull live credential ids once. UUIDs are tiny so the set fits
  // comfortably in memory even for power users with hundreds of credentials.
  const { data: liveCreds } = await supabaseAdmin
    .from('user_credentials')
    .select('id')
    .eq('created_by', userId);
  const liveCredentialIds = new Set<string>(
    (liveCreds ?? []).map((c: any) => c.id as string),
  );

  for (const row of rows) {
    if (!row) continue;
    const alreadyOrphaned = row.status === 'orphaned';
    const credIsDead = !!row.credential_id && !liveCredentialIds.has(row.credential_id);
    if (alreadyOrphaned || credIsDead) {
      row.status = 'orphaned';
      // Also expose a normalised boolean for callers that don't want to
      // string-compare. Cast through unknown so we can attach it without
      // forcing every caller's row type to declare it.
      (row as unknown as Record<string, unknown>).is_orphaned = true;
    } else {
      (row as unknown as Record<string, unknown>).is_orphaned = false;
    }
  }
  return rows;
}

// ============================================================================
// REBIRTH
// ============================================================================

/**
 * Performs the rebirth UPDATE on an orphaned dataset row + its project_files
 * row. Does NOT touch dataset_rows — those are kept and refreshed by the
 * normal sync flow afterwards (the row insert/upsert path runs against the
 * orphan's existing dataset_id, so existing rows are updated in place and
 * new rows are appended).
 *
 * Idempotent: re-running on an already-reborn dataset is a no-op overwrite.
 *
 * Side effects on `datasets`:
 *   - credential_id  → newCredentialId
 *   - sync_file_id   → newSyncFileId
 *   - status         → null (clears 'orphaned')
 *   - sync_schedule  → null (user re-enables manually if desired)
 *   - updated_at     → now
 *
 * Side effects on `project_files` (the dataset's filesystem entry):
 *   - parent_id  → newFolderId   (moves the row to the new source folder)
 *   - project_id → newProjectId  (cross-project rebirth supported)
 *   - source_id  → newCredentialId
 *   - type       → newFileType
 *   - metadata   → merged in JS: drops `orphaned` + `orphanedAt`,
 *                  refreshes credential_id / sync_file_id / service hints
 */
export async function rebirthOrphanInPlace(
  orphan: OrphanCandidate,
  ctx: RebirthContext,
): Promise<void> {
  const now = new Date().toISOString();

  // ── 1. Update datasets row ──
  const { error: dsErr } = await supabaseAdmin
    .from('datasets')
    .update({
      credential_id: ctx.newCredentialId,
      sync_file_id: ctx.newSyncFileId,
      status: null,
      sync_schedule: null,
      updated_at: now,
    })
    .eq('id', orphan.id);
  if (dsErr) {
    // eslint-disable-next-line no-console
    console.error('[orphan-rebirth] failed to update datasets row:', dsErr.message);
    return;
  }

  // ── 2. Read+merge project_files.metadata, then update ──
  if (orphan.file_id) {
    const { data: pfRow } = await supabaseAdmin
      .from('project_files')
      .select('metadata')
      .eq('id', orphan.file_id)
      .maybeSingle();

    const oldMeta = (pfRow?.metadata && typeof pfRow.metadata === 'object')
      ? { ...(pfRow.metadata as Record<string, any>) }
      : {};

    // Drop orphan markers — the OrphanIndicator across the app reads these.
    delete oldMeta.orphaned;
    delete oldMeta.orphanedAt;

    // Refresh parentage hints stored in metadata so any code path that
    // reads them sees the new credential / sync / service.
    oldMeta.credential_id = ctx.newCredentialId;
    oldMeta.sync_file_id = ctx.newSyncFileId;
    oldMeta.service = ctx.newServiceType;

    const { error: pfErr } = await supabaseAdmin
      .from('project_files')
      .update({
        type: ctx.newFileType,
        parent_id: ctx.newFolderId || null,
        project_id: ctx.newProjectId,
        source_id: ctx.newCredentialId || '',
        metadata: oldMeta,
      })
      .eq('id', orphan.file_id);

    if (pfErr) {
      // eslint-disable-next-line no-console
      console.error('[orphan-rebirth] failed to update project_files row:', pfErr.message);
    }
  }

  // eslint-disable-next-line no-console
  console.info(
    `[orphan-rebirth] 🌱 Reborn dataset "${orphan.name}" (id=${orphan.id}) → ` +
    `cred=${ctx.newCredentialId} sync=${ctx.newSyncFileId} folder=${ctx.newFolderId}`,
  );
}

// ============================================================================
// SHADOW DUPLICATE CLEANUP
// ============================================================================

/**
 * Hard-deletes a "shadow duplicate" — a dataset row that was created by a
 * previous (broken) rebirth attempt and now lives alongside the real
 * orphaned dataset. The duplicate's data is presumed lost; only the orphan
 * keeps the user's history.
 *
 * Removes (in FK-safe order):
 *   1. dataset_rows where dataset_id = shadow.id
 *   2. dataset_transactions where dataset_id = shadow.id
 *   3. the datasets row itself
 *   4. the project_files row that backed it
 *
 * Idempotent: missing rows are silently skipped.
 */
export async function deleteShadowDuplicate(
  shadowDatasetId: string,
  shadowFileId: string | null,
): Promise<void> {
  // dataset_rows first — usually the largest, must go before the parent
  // datasets row to keep any FK constraints happy.
  const { error: rowsErr } = await supabaseAdmin
    .from('dataset_rows')
    .delete()
    .eq('dataset_id', shadowDatasetId);
  if (rowsErr) {
    // eslint-disable-next-line no-console
    console.error('[orphan-rebirth] failed to delete dataset_rows:', rowsErr.message);
    // Keep going — partial cleanup is better than aborting.
  }

  // dataset_transactions — same FK consideration.
  await supabaseAdmin
    .from('dataset_transactions')
    .delete()
    .eq('dataset_id', shadowDatasetId);

  // The datasets row itself.
  const { error: dsErr } = await supabaseAdmin
    .from('datasets')
    .delete()
    .eq('id', shadowDatasetId);
  if (dsErr) {
    // eslint-disable-next-line no-console
    console.error('[orphan-rebirth] failed to delete shadow datasets row:', dsErr.message);
  }

  // The project_files row that surfaced the shadow in Project & Files.
  if (shadowFileId) {
    await supabaseAdmin
      .from('project_files')
      .delete()
      .eq('id', shadowFileId);
  }

  // eslint-disable-next-line no-console
  console.info(
    `[orphan-rebirth] 🗑 Deleted shadow duplicate dataset id=${shadowDatasetId} file=${shadowFileId}`,
  );
}
