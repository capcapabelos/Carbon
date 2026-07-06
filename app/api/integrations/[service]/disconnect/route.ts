// app/api/integrations/[service]/disconnect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';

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
 * `dataset_rows` tables. The source detach below only touches the latter;
 * this cleanup of legacy signals stays as-is.
 */
async function cleanupDataSignals(service: CanonicalSource, userId: string): Promise<number> {
  try {
    const { data: signals } = await supabaseAdmin
      .from('data_signals')
      .select('id')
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
 * Detaches every artifact that depended on a now-deleted credential.
 *
 * Post data/Files decoupling, removing a source is NOT a data event: the
 * synced tables live in the Warehouse (Catalog › Schema › Table), decoupled
 * from Project & Files. So a removed source simply STOPS FEEDING its tables —
 * the tables persist, frozen, and remain queryable in the Warehouse. We no
 * longer mark anything "orphaned" (that paradigm was Files-coupled and is
 * retired).
 *
 * Concretely:
 *   1. Freeze auto-refresh: clear `datasets.sync_schedule` for the deleted
 *      credentials. The scheduler already skips them once the credential is
 *      gone (its INNER JOIN against user_credentials finds nothing), but
 *      nulling the schedule keeps the UI honest. We do NOT touch
 *      `datasets.status` — the dataset stays a live, queryable Warehouse table.
 *   2. DELETE the `type='source'` project_files row — the connection is gone,
 *      so its navigable representation in Files goes with it. Datasets/syncs
 *      that fed off it are siblings, not children; nothing cascades.
 *
 * Returns counts so the caller can report what changed.
 */
async function detachSourceArtifacts(
  service: CanonicalSource,
  userId: string,
  deletedCredentialIds: string[],
): Promise<{ datasetsFrozen: number; sourceFilesRemoved: number }> {
  let datasetsFrozen = 0;
  let sourceFilesRemoved = 0;

  if (deletedCredentialIds.length === 0) {
    return { datasetsFrozen, sourceFilesRemoved };
  }

  // ── 1. Freeze auto-refresh on the datasets (NO orphaned flag) ──
  try {
    const { data: frozen, error } = await supabaseAdmin
      .from('datasets')
      .update({ sync_schedule: null, updated_at: new Date().toISOString() })
      .in('credential_id', deletedCredentialIds)
      .not('sync_schedule', 'is', null)
      .select('id');

    if (error) {
      console.error('[Disconnect] Failed to freeze datasets:', error.message);
    } else {
      datasetsFrozen = frozen?.length ?? 0;
    }
  } catch (err: any) {
    console.error('[Disconnect] Exception while freezing datasets:', err.message);
  }

  // ── 2. Hard-DELETE the `source` filesystem entry ──
  // The source row in project_files represents the live connection. With the
  // credential gone, there is nothing meaningful left to point at, so we remove
  // the row entirely. The datasets it fed are siblings in the Warehouse, not
  // children — nothing cascades, and they persist.
  try {
    const { data: removed, error } = await supabaseAdmin
      .from('project_files')
      .delete()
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

  console.log(
    `[Disconnect] Detached source: froze ${datasetsFrozen} datasets, ` +
    `removed ${sourceFilesRemoved} source files for ${service}/${userId} ` +
    `(credentials removed: ${deletedCredentialIds.length})`
  );
  return { datasetsFrozen, sourceFilesRemoved };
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

    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId } = ctx;

    // A user can now have several sources of the same service_type (e.g.
    // two Postgres connections) — credentialId identifies exactly which one
    // to disconnect. Without it we would delete every credential of that
    // type for the user, which used to be correct (only one could ever
    // exist) but is now destructive.
    let credentialId: string | undefined;
    try {
      const body = await request.json();
      credentialId = body?.credentialId;
    } catch { /* ok if empty */ }

    if (!credentialId) {
      return NextResponse.json(
        { success: false, error: 'credentialId is required' },
        { status: 400 }
      );
    }

    // We capture the credential id BEFORE deleting it — we need it to
    // locate the `project_files` of type='source' that referenced it (that
    // row stores `source_id = credentialId`), so we can remove it.
    const { data: credRow, error: selectError } = await supabaseAdmin
      .from('user_credentials')
      .select('id')
      .eq('id', credentialId)
      .eq('service_type', service)
      .maybeSingle();

    if (selectError) {
      console.error(`[Disconnect] Error reading ${service} credential ${credentialId}:`, selectError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    const credentialIds = credRow ? [credRow.id as string] : [];

    const { error: deleteError } = await supabaseAdmin
      .from('user_credentials')
      .delete()
      .eq('id', credentialId)
      .eq('service_type', service);

    if (deleteError) {
      console.error(`[Disconnect] Error deleting ${service} credential ${credentialId}:`, deleteError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    // Cleanup legacy data_signals (uniform across all 8 sources).
    const deletedSignals = await cleanupDataSignals(service, userId);

    // Detach the source: freeze the datasets' auto-refresh and remove the
    // source file from Files. The synced tables persist in the Warehouse
    // (decoupled from Files), so removing a source is NOT a data event —
    // nothing is deleted or orphaned.
    const detached = await detachSourceArtifacts(service, userId, credentialIds);

    console.log(
      `[Disconnect] ✅ ${service} disconnected for ${userId} ` +
      `(${deletedSignals} signals removed, ${detached.datasetsFrozen} datasets frozen, ` +
      `${detached.sourceFilesRemoved} source files removed)`
    );

    return NextResponse.json({
      success: true,
      message: `${service} disconnected successfully`,
      signalsRemoved: deletedSignals,
      datasetsFrozen: detached.datasetsFrozen,
      sourceFilesRemoved: detached.sourceFilesRemoved,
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
