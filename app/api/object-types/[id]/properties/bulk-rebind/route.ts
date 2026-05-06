// app/api/object-types/[id]/properties/bulk-rebind/route.ts
//
// POST /api/object-types/{id}/properties/bulk-rebind
// Body: { rebinds: Array<{
//   propertyId:           string;
//   newColumnName:        string;
//   newDataType?:         string;
//   newSourceDatasetId?:  string|null;
// }> }
// Auth: Clerk session via requirePermission('write').
// → 200 {
//     applied:  Array<{ propertyId, columnName, dataType, sourceDatasetId }>,
//     failed:   Array<{ propertyId, error }>,
//     refreshedDeps: boolean,
//   }
//
// Sequential per-property rebind via the `rebind_object_type_property`
// RPC, then a single canonical schema_dependencies refresh at the
// end. Sequential (not parallel) so we don't pile up FOR UPDATE
// contention on the same property rows or refresh races.
//
// Failure handling: per-property errors are captured in the response
// instead of aborting the batch. The frontend renders the partial
// result so the user knows which rows landed and which need a
// follow-up. The dep refresh runs as long as at least one rebind
// succeeded — refreshing on a failure-only batch would be a no-op
// anyway.
//
// Tenancy: every RPC call passes p_workspace_id, so each property's
// parent OT is independently verified. We additionally verify the
// path-param OT belongs to the workspace before any RPC is invoked,
// to fail fast on a clearly-wrong batch.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { refreshObjectTypeDependencies } from '@/lib/datasets/refreshObjectTypeDependencies';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RebindEntry {
  propertyId: string;
  newColumnName: string;
  newDataType?: string;
  newSourceDatasetId?: string | null;
}

interface AppliedEntry {
  propertyId: string;
  columnName: string;
  dataType: string;
  sourceDatasetId: string | null;
  previousColumn: string | null;
}

interface FailedEntry {
  propertyId: string;
  error: string;
}

const MAX_BATCH = 200;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { id } = await params;
  const objectTypeId = id.trim();
  if (!UUID_RE.test(objectTypeId)) {
    return NextResponse.json(
      { error: 'object type id must be a UUID' },
      { status: 400 },
    );
  }

  let body: { rebinds?: RebindEntry[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const rebinds = Array.isArray(body.rebinds) ? body.rebinds : [];
  if (rebinds.length === 0) {
    return NextResponse.json(
      { error: 'rebinds array is required and must not be empty' },
      { status: 400 },
    );
  }
  if (rebinds.length > MAX_BATCH) {
    return NextResponse.json(
      { error: `rebinds array too large (max ${MAX_BATCH})` },
      { status: 400 },
    );
  }

  // Fast workspace guard for the path-param OT.
  const { data: ot, error: otErr } = await supabaseAdmin
    .from('object_types')
    .select('id, workspace_id')
    .eq('id', objectTypeId)
    .maybeSingle();
  if (otErr) {
    return NextResponse.json(
      { error: `object type lookup failed: ${otErr.message}` },
      { status: 500 },
    );
  }
  if (!ot || ot.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'object type not found in this workspace' },
      { status: 404 },
    );
  }

  const applied: AppliedEntry[] = [];
  const failed: FailedEntry[] = [];

  for (const entry of rebinds) {
    const propertyId = (entry.propertyId ?? '').trim();
    const newColumnName = (entry.newColumnName ?? '').trim();
    if (!UUID_RE.test(propertyId)) {
      failed.push({ propertyId, error: 'propertyId must be a UUID' });
      continue;
    }
    if (!newColumnName) {
      failed.push({ propertyId, error: 'newColumnName required' });
      continue;
    }

    const newDataType =
      typeof entry.newDataType === 'string' && entry.newDataType.trim().length > 0
        ? entry.newDataType.trim()
        : null;

    const newSourceDatasetId =
      entry.newSourceDatasetId === undefined || entry.newSourceDatasetId === null
        ? null
        : String(entry.newSourceDatasetId).trim();
    if (newSourceDatasetId !== null && !UUID_RE.test(newSourceDatasetId)) {
      failed.push({ propertyId, error: 'newSourceDatasetId must be a UUID' });
      continue;
    }

    const { data, error } = await supabaseAdmin.rpc(
      'rebind_object_type_property',
      {
        p_property_id: propertyId,
        p_workspace_id: workspaceId,
        p_new_column_name: newColumnName,
        p_new_data_type: newDataType,
        p_new_source_dataset_id: newSourceDatasetId,
        p_rebound_by: userId ?? null,
      },
    );

    if (error) {
      const msg = error.message ?? 'rebind failed';
      failed.push({ propertyId, error: msg });
      continue;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || !row.id) {
      failed.push({ propertyId, error: 'RPC returned no row' });
      continue;
    }
    applied.push({
      propertyId: String(row.id),
      columnName: String(row.column_name),
      dataType: String(row.data_type),
      sourceDatasetId: row.source_dataset_id ? String(row.source_dataset_id) : null,
      previousColumn: row.previous_column ? String(row.previous_column) : null,
    });
  }

  let refreshedDeps = false;
  if (applied.length > 0) {
    try {
      await refreshObjectTypeDependencies(objectTypeId, workspaceId);
      refreshedDeps = true;
    } catch (err) {
      console.error(
        '[bulk-rebind] post-batch refreshObjectTypeDependencies failed:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  return NextResponse.json(
    { applied, failed, refreshedDeps },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
