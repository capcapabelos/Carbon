// app/api/integrations/[service]/disconnect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CANONICAL SOURCES (the 8 registered in app/dashboard/integraciones/lib/registry.ts)
//
// Every entry here is `type: 'polling'` in the registry and stores its
// credential in `user_credentials`. There is no OAuth source in the current
// stack — Outlook/Calendar live behind their own per-service routes
// (e.g. app/api/integrations/microsoft/disconnect/route.ts) and are NOT
// handled here. Keep this list in lock-step with the registry: if a new
// source is added there, add it here too.
// ============================================================================
const CANONICAL_SOURCES = [
  // Databases (polling)
  'oracle',
  'mysql',
  'postgresql',
  'sqlserver',
  'dynamodb',
  // CRM
  'hubspot',
  // Microsoft Graph / Cloud
  'excel',
  'azure',     // ← Azure Cosmos DB (registered as 'azure' in registry.ts)
] as const;

type CanonicalSource = typeof CANONICAL_SOURCES[number];

const CANONICAL_SET: ReadonlySet<string> = new Set(CANONICAL_SOURCES);

const isCanonicalSource = (s: string): s is CanonicalSource => CANONICAL_SET.has(s);

/**
 * Deletes legacy data_signals rows for a service/user.
 *
 * Applies uniformly to all 8 canonical sources — every polling adapter (DB
 * and cloud-API alike) writes signals with `source_id = '{service}:{userId}:*'`,
 * so a single LIKE filter covers both shapes. (Previously this function had
 * branched on a CLOUD_API_SERVICES set, but both branches issued the exact
 * same query — that branching has been removed.)
 *
 * NOTE: this is the *legacy* signals table, distinct from the `datasets` /
 * `dataset_rows` tables consumed by DatasetTab. The orphan paradigm only
 * touches the latter; this cleanup of legacy signals stays as-is.
 */
async function cleanupDataSignals(service: CanonicalSource, userId: string): Promise<number> {
  try {
    const { data: signals } = await supabaseAdmin
      .from('data_signals')
      .select('id')
      .eq('user_id', userId)
      .like('source_id', `${service}:${userId}:%`);

    if (!signals || signals.length === 0) return 0;

    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }

    console.log(`[Disconnect] Cleaned up ${signals.length} data_signals for ${service}/${userId}`);
    return signals.length;
  } catch (err: any) {
    console.error(`[Disconnect] Failed to cleanup data_signals for ${service}:`, err.message);
    return 0;
  }
}

/**
 * Merges `{ orphaned: true, orphanedAt }` into the metadata JSONB of a list
 * of `project_files` rows, and disables `metadata.schedule.enabled` if a
 * schedule is present. Read+merge+write because the supabase JS client does
 * not expose `jsonb_set` directly — N+1 is acceptable for typical N (one
 * source rarely has more than ~100 datasets/syncs).
 *
 * Idempotent: re-marking an already-orphaned file is a no-op overwrite with
 * the same shape.
 */
async function mergeOrphanMetadata(fileIds: string[], orphanedAt: string): Promise<void> {
  if (fileIds.length === 0) return;

  const { data: rows, error } = await supabaseAdmin
    .from('project_files')
    .select('id, metadata')
    .in('id', fileIds);

  if (error || !rows) {
    if (error) console.error('[Disconnect] Failed to load project_files for orphaning:', error.message);
    return;
  }

  for (const row of rows) {
    const meta = (row.metadata && typeof row.metadata === 'object') ? { ...row.metadata } : {};
    meta.orphaned = true;
    meta.orphanedAt = orphanedAt;

    // Belt-and-suspenders: also disable any sync schedule. The polling
    // scheduler's INNER JOIN against user_credentials will already drop
    // orphaned syncs (see lib/db/worker-pool.ts:getDueSyncFiles), but
    // killing the flag here keeps the UI honest in EditSyncsTab.
    if (meta.schedule && typeof meta.schedule === 'object') {
      meta.schedule = { ...meta.schedule, enabled: false };
    }

    await supabaseAdmin
      .from('project_files')
      .update({ metadata: meta })
      .eq('id', row.id);
  }
}

/**
 * Orphans every artifact that depended on a now-deleted credential. The
 * promise of the paradigm: a removed source leaves its datasets and syncs
 * intact (just marked as orphaned/read-only). The only filesystem entry
 * we genuinely DELETE is the `source` project_files row itself — it
 * represents the connection, which no longer exists.
 *
 * Concretely:
 *   1. UPDATE every `datasets` row for (user_id, service) → set
 *      status='orphaned' and clear `sync_schedule` (kills auto-refresh in
 *      DatasetTab, which derives `sync_active` from the schedule).
 *   2. Merge `metadata.orphaned=true` into each corresponding
 *      `project_files` row of type='dataset' (so the filesystem UI can
 *      render an orange warning badge next to the row).
 *   3. Merge the same flag into every `project_files` row of type='sync'
 *      whose `source_id` was one of the deleted credentials.
 *   4. DELETE every `project_files` row of type='source' for those
 *      credentials — there is nothing to point at anymore.
 *
 * Returns counts so the caller can report what changed.
 */
async function orphanSourceArtifacts(
  service: CanonicalSource,
  userId: string,
  deletedCredentialIds: string[],
): Promise<{ datasets: number; syncs: number; sourceFilesRemoved: number }> {
  const orphanedAt = new Date().toISOString();
  let orphanedDatasets = 0;
  let orphanedSyncs = 0;
  let sourceFilesRemoved = 0;

  // ── 1. Orphan `project_files` of type='dataset' whose credential is gone ──
  //
  // This MIRRORS the proven sync path below: query `project_files` directly
  // by (user_id, type='dataset', source_id IN deletedCredentialIds) and
  // hand the resulting ids to mergeOrphanMetadata. We do NOT detour through
  // the `datasets` table here because that path silently fails when:
  //   • datasets.credential_id has drifted from the source_id used by the
  //     filesystem row (e.g. legacy data, OAuth services, manual ingest)
  //   • datasets.file_id is null for any reason
  //   • the SDK behaves inconsistently with chained .in() filters
  //
  // The OrphanIndicator across the app reads from project_files.metadata,
  // so this UPDATE is the one that actually controls the warning icons in
  // Project & Files, FileBrowserModal, GraphEditor lineage cards, etc.
  if (deletedCredentialIds.length > 0) {
    try {
      const { data: dsFileRows, error } = await supabaseAdmin
        .from('project_files')
        .select('id')
        .eq('user_id', userId)
        .eq('type', 'dataset')
        .eq('trash_status', 'active')
        .in('source_id', deletedCredentialIds);

      if (error) {
        console.error('[Disconnect] Failed to query dataset project_files:', error.message);
      } else {
        const dsFileIds = (dsFileRows ?? []).map(r => r.id);
        await mergeOrphanMetadata(dsFileIds, orphanedAt);
        orphanedDatasets = dsFileIds.length;
        console.log(
          `[Disconnect] Marked ${dsFileIds.length} dataset project_files as orphaned for ${service}/${userId}`
        );
      }
    } catch (err: any) {
      console.error('[Disconnect] Exception while orphaning dataset files:', err.message);
    }
  }

  // ── 1b. Independently flip `datasets.status='orphaned'` ──
  //
  // The DatasetTab sidebar reads `ds.status === 'orphaned'` (not metadata),
  // so we still need to flip the lifecycle column on the `datasets` table.
  // Done as a SEPARATE step so a failure here cannot prevent the project_files
  // metadata update above — the two are independently load-bearing for
  // different surfaces in the UI and must be allowed to fail individually.
  // Filtered by credential_id because that IS the column on `datasets` that
  // holds the source reference.
  if (deletedCredentialIds.length > 0) {
    try {
      const { data: candidateRows, error: selErr } = await supabaseAdmin
        .from('datasets')
        .select('id, status')
        .eq('user_id', userId)
        .in('credential_id', deletedCredentialIds);

      if (selErr) {
        console.error('[Disconnect] Failed to select datasets table rows:', selErr.message);
      } else {
        const toOrphan = (candidateRows || []).filter(r => r.status !== 'orphaned');
        if (toOrphan.length > 0) {
          const ids = toOrphan.map(r => r.id);
          const { error: updErr } = await supabaseAdmin
            .from('datasets')
            .update({
              status: 'orphaned',
              sync_schedule: null,
              updated_at: orphanedAt,
            })
            .in('id', ids);
          if (updErr) {
            console.error('[Disconnect] Failed to update datasets table rows:', updErr.message);
          } else {
            console.log(
              `[Disconnect] Set datasets.status='orphaned' on ${ids.length} rows for ${service}/${userId}`
            );
          }
        }
      }
    } catch (err: any) {
      console.error('[Disconnect] Exception while updating datasets table:', err.message);
    }
  }

  // ── 2. Orphan `project_files` of type='sync' whose credential is gone ──
  if (deletedCredentialIds.length > 0) {
    try {
      const { data: syncRows, error } = await supabaseAdmin
        .from('project_files')
        .select('id')
        .eq('user_id', userId)
        .eq('type', 'sync')
        .eq('trash_status', 'active')
        .in('source_id', deletedCredentialIds);

      if (error) {
        console.error('[Disconnect] Failed to query sync project_files:', error.message);
      } else {
        const syncFileIds = (syncRows ?? []).map(r => r.id);
        await mergeOrphanMetadata(syncFileIds, orphanedAt);
        orphanedSyncs = syncFileIds.length;
      }
    } catch (err: any) {
      console.error('[Disconnect] Exception while orphaning sync files:', err.message);
    }
  }

  // ── 3. Hard-DELETE the `source` filesystem entry ──
  // The source row in project_files represents the live connection. With
  // the credential gone, there is nothing meaningful left to point at, so
  // we remove the row entirely (datasets and syncs that came from it are
  // siblings in the same folder, not children — nothing cascades).
  if (deletedCredentialIds.length > 0) {
    try {
      const { data: removed, error } = await supabaseAdmin
        .from('project_files')
        .delete()
        .eq('user_id', userId)
        .eq('type', 'source')
        .in('source_id', deletedCredentialIds)
        .select('id');

      if (error) {
        console.error('[Disconnect] Failed to delete source project_files:', error.message);
      } else {
        sourceFilesRemoved = removed?.length ?? 0;
      }
    } catch (err: any) {
      console.error('[Disconnect] Exception while deleting source files:', err.message);
    }
  }

  console.log(
    `[Disconnect] Orphaned ${orphanedDatasets} datasets + ${orphanedSyncs} syncs, ` +
    `removed ${sourceFilesRemoved} source files for ${service}/${userId} ` +
    `(credentials removed: ${deletedCredentialIds.length})`
  );
  return { datasets: orphanedDatasets, syncs: orphanedSyncs, sourceFilesRemoved };
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  try {
    const { service: rawService } = await context.params;
    const service = rawService.toLowerCase();

    if (!isCanonicalSource(service)) {
      return NextResponse.json(
        { success: false, error: `Service "${service}" is not one of the ${CANONICAL_SOURCES.length} canonical sources` },
        { status: 400 }
      );
    }

    let userId: string | null = null;
    try {
      const body = await request.json();
      userId = body.userId;
    } catch {
      userId = request.nextUrl.searchParams.get('userId');
    }

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 400 }
      );
    }

    // All 8 canonical sources store their credential in `user_credentials`.
    // (None of them are OAuth — Outlook/Calendar use their own per-service routes.)
    //
    // We capture the credential ids BEFORE deleting them — we need them to
    // locate the `project_files` of type='sync' that referenced them, since
    // those rows store `source_id = credentialId` and we want to mark them
    // as orphaned (not delete them) once the credential is gone.
    const { data: credRows, error: selectError } = await supabaseAdmin
      .from('user_credentials')
      .select('id')
      .eq('user_id', userId)
      .eq('service_type', service);

    if (selectError) {
      console.error(`[Disconnect] Error reading ${service} credentials:`, selectError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    const credentialIds = (credRows ?? []).map(r => r.id as string);

    const { error: deleteError } = await supabaseAdmin
      .from('user_credentials')
      .delete()
      .eq('user_id', userId)
      .eq('service_type', service);

    if (deleteError) {
      console.error(`[Disconnect] Error deleting ${service}:`, deleteError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    // Cleanup legacy data_signals (uniform across all 8 sources).
    const deletedSignals = await cleanupDataSignals(service, userId);

    // Orphan datasets + sync files instead of deleting them. The data
    // (`dataset_rows`) stays untouched and remains readable from DatasetTab;
    // both filesystem entries get `metadata.orphaned=true` so the UI can
    // surface a banner and disable destructive sync controls.
    const orphaned = await orphanSourceArtifacts(service, userId, credentialIds);

    console.log(
      `[Disconnect] ✅ ${service} disconnected for ${userId} ` +
      `(${deletedSignals} signals removed, ${orphaned.datasets} datasets orphaned, ` +
      `${orphaned.syncs} syncs orphaned, ${orphaned.sourceFilesRemoved} source files removed)`
    );

    return NextResponse.json({
      success: true,
      message: `${service} disconnected successfully`,
      signalsRemoved: deletedSignals,
      datasetsOrphaned: orphaned.datasets,
      syncsOrphaned: orphaned.syncs,
      sourceFilesRemoved: orphaned.sourceFilesRemoved,
    });

  } catch (error: any) {
    console.error('[Disconnect] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  return DELETE(request, context);
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}