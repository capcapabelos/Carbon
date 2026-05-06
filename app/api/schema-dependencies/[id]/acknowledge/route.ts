// app/api/schema-dependencies/[id]/acknowledge/route.ts
//
// POST /api/schema-dependencies/{id}/acknowledge
// Body (optional): { versionId?: string }
// Auth: Clerk session via requirePermission('write').
// → 200 { healthStatus, lastAcknowledgedVersionId }
//
// Marks a schema_dependency as acknowledged: flips health_status
// back to 'healthy', sets last_acknowledged_version_id (defaults
// to the dataset's current head), and clears last_break_reason.
// The next breaking schema_version will re-flag the dependency.
//
// Tenancy: requirePermission resolves the caller's workspace from
// the Clerk session; the RPC verifies the dependency belongs to
// that workspace inside its FOR UPDATE select.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { id } = await params;
  const dependencyId = id.trim();
  if (!UUID_RE.test(dependencyId)) {
    return NextResponse.json(
      { error: 'dependency id must be a UUID' },
      { status: 400 },
    );
  }

  let body: { versionId?: string } = {};
  if (req.headers.get('content-length')) {
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
  }
  const versionId = body.versionId ?? null;
  if (versionId !== null && !UUID_RE.test(versionId)) {
    return NextResponse.json(
      { error: 'versionId must be a UUID' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    'acknowledge_schema_dependency',
    {
      p_dependency_id: dependencyId,
      p_workspace_id: workspaceId,
      p_version_id: versionId,
      p_acknowledged_by: userId ?? null,
    },
  );

  if (error) {
    if (error.message?.includes('DEPENDENCY_NOT_FOUND')) {
      return NextResponse.json(
        { error: 'dependency not found in this workspace' },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { error: `acknowledge failed: ${error.message}` },
      { status: 500 },
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json(
    {
      healthStatus: String(row?.health_status ?? 'healthy'),
      lastAcknowledgedVersionId:
        row?.last_acknowledged_version_id
          ? String(row.last_acknowledged_version_id)
          : null,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
