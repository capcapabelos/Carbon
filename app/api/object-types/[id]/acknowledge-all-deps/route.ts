// app/api/object-types/[id]/acknowledge-all-deps/route.ts
//
// POST /api/object-types/{id}/acknowledge-all-deps
// Body: {} (empty)
// Auth: Clerk session via requirePermission('write').
// → 200 {
//     acknowledgedCount: number,  // deps that flipped to healthy
//     skippedCount:      number,  // deps already at head + healthy
//     dependencyIds:     string[],
//   }
//
// Bulk-accepts every pending schema break for an object_type. Wraps
// `acknowledge_dependencies_by_version` (20260627). One transaction,
// one event row per affected dep, returns the count for toast UX.
//
// Use case: a refactor changed many columns at once, the operator
// reviewed the impact and decided NOT to rebind (e.g. those props
// are intentionally being phased out). Acknowledging clears the
// red/amber tone everywhere without touching the property bindings.
//
// Tenancy: the RPC verifies that the OT belongs to the caller's
// workspace inside its OBJECT_TYPE_NOT_FOUND / WORKSPACE_MISMATCH
// guards.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _req: NextRequest,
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

  const { data, error } = await supabaseAdmin.rpc(
    'acknowledge_dependencies_by_version',
    {
      p_object_type_id: objectTypeId,
      p_workspace_id: workspaceId,
      p_acknowledged_by: userId ?? null,
    },
  );

  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('OBJECT_TYPE_NOT_FOUND')) {
      return NextResponse.json(
        { error: 'object type not found' },
        { status: 404 },
      );
    }
    if (msg.includes('WORKSPACE_MISMATCH')) {
      return NextResponse.json(
        { error: 'object type does not belong to this workspace' },
        { status: 403 },
      );
    }
    return NextResponse.json(
      { error: `bulk acknowledge failed: ${msg || 'unknown error'}` },
      { status: 500 },
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json(
    {
      acknowledgedCount: Number(row?.acknowledged_count ?? 0),
      skippedCount: Number(row?.skipped_count ?? 0),
      dependencyIds: Array.isArray(row?.dependency_ids)
        ? row.dependency_ids.map(String)
        : [],
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
