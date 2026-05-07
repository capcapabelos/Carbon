// app/api/object-type-properties/[id]/rebind/route.ts
//
// POST /api/object-type-properties/{id}/rebind
// Body: {
//   newColumnName:        string;       required
//   newDataType?:         string;       canonical type label
//   newSourceDatasetId?:  string|null;  uuid; null/omit = keep current
// }
// Auth: Clerk session via requirePermission('write').
// → 200 {
//     property: { id, columnName, dataType, sourceDatasetId, ... },
//     previousColumn:    string,
//     previousDatasetId: string|null,
//     refreshedDeps:     boolean,
//   }
//
// Atomic re-bind via rebind_object_type_property RPC + canonical
// schema_dependencies refresh. After this returns, the property's
// deprecated_at is cleared, schema_dependencies.column_refs reflects
// the new union, and the next reconciliation pass will re-flag only
// if the new binding itself drifts.
//
// Tenancy: requirePermission resolves the workspace from the Clerk
// session. The RPC verifies that the property's parent object_type
// belongs to that workspace inside its FOR UPDATE select.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { refreshObjectTypeDependencies } from '@/lib/datasets/refreshObjectTypeDependencies';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RebindBody {
  newColumnName?: string;
  newDataType?: string;
  newSourceDatasetId?: string | null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { id } = await params;
  const propertyId = id.trim();
  if (!UUID_RE.test(propertyId)) {
    return NextResponse.json(
      { error: 'property id must be a UUID' },
      { status: 400 },
    );
  }

  let body: RebindBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const newColumnName = (body.newColumnName ?? '').trim();
  if (!newColumnName) {
    return NextResponse.json(
      { error: 'newColumnName required' },
      { status: 400 },
    );
  }
  if (newColumnName.length > 256) {
    return NextResponse.json(
      { error: 'newColumnName too long (max 256 chars)' },
      { status: 400 },
    );
  }

  const newDataType =
    typeof body.newDataType === 'string' && body.newDataType.trim().length > 0
      ? body.newDataType.trim()
      : null;

  const newSourceDatasetId =
    body.newSourceDatasetId === null || body.newSourceDatasetId === undefined
      ? null
      : body.newSourceDatasetId.trim();
  if (newSourceDatasetId !== null && !UUID_RE.test(newSourceDatasetId)) {
    return NextResponse.json(
      { error: 'newSourceDatasetId must be a UUID' },
      { status: 400 },
    );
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
    const msg = error.message ?? '';
    if (msg.includes('PROPERTY_NOT_FOUND')) {
      return NextResponse.json(
        { error: 'property not found' },
        { status: 404 },
      );
    }
    if (msg.includes('WORKSPACE_MISMATCH')) {
      return NextResponse.json(
        { error: 'property does not belong to this workspace' },
        { status: 403 },
      );
    }
    if (msg.includes('DATASET_NOT_LINKED')) {
      return NextResponse.json(
        {
          error:
            'target dataset is not a backing source for this object type — link it first',
        },
        { status: 400 },
      );
    }
    if (msg.includes('COLUMN_ALREADY_MAPPED')) {
      return NextResponse.json(
        { error: msg.replace(/^COLUMN_ALREADY_MAPPED:\s*/i, '') },
        { status: 409 },
      );
    }
    if (msg.includes('INVALID_INPUT')) {
      return NextResponse.json(
        { error: msg.replace(/^INVALID_INPUT:\s*/i, '') },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: `rebind failed: ${msg || 'unknown error'}` },
      { status: 500 },
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.id) {
    return NextResponse.json(
      { error: 'rebind succeeded but RPC returned no row' },
      { status: 500 },
    );
  }

  // Refresh schema_dependencies.column_refs for the OT — drops the
  // old column from the union and adds the new one. Best-effort:
  // log + swallow so the rebind itself stays atomic from the user's
  // perspective. The next reconciliation pass would converge anyway.
  let refreshedDeps = false;
  try {
    await refreshObjectTypeDependencies(String(row.object_type_id), workspaceId);
    refreshedDeps = true;
  } catch (err) {
    console.error(
      '[rebind] post-RPC refreshObjectTypeDependencies failed:',
      err instanceof Error ? err.message : err,
    );
  }

  return NextResponse.json(
    {
      property: {
        id: String(row.id),
        objectTypeId: String(row.object_type_id),
        columnName: String(row.column_name),
        dataType: String(row.data_type),
        sourceDatasetId: row.source_dataset_id ? String(row.source_dataset_id) : null,
        deprecatedAt: row.deprecated_at ?? null,
        deprecationReason: row.deprecation_reason ?? null,
      },
      previousColumn: row.previous_column ? String(row.previous_column) : null,
      previousDatasetId: row.previous_dataset_id ? String(row.previous_dataset_id) : null,
      refreshedDeps,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
