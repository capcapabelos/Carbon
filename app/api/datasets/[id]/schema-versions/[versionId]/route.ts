// app/api/datasets/[id]/schema-versions/[versionId]/route.ts
//
// GET /api/datasets/{id}/schema-versions/{versionId}
// Auth: Clerk session via requirePermission('view').
// → 200 {
//     dataset: { id, name },
//     version: { id, datasetId, versionNumber, origin, createdAt,
//                createdBy, isHead, columns[] }
//   }
//
// Reads a single immutable schema_version row. Used by the
// CompareWithSource modal to load the dataset's column shape at a
// specific historical version. Light wrapper around
// dataset_schema_versions — no aggregations, no derived fields.
//
// Tenancy: workspace_id on the version row is verified against the
// caller's workspace. RLS would do this too, but we run with the
// service-role client so we explicitly compare.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const { id, versionId } = await params;
  const datasetId = id.trim();
  const verId = versionId.trim();
  if (!UUID_RE.test(datasetId) || !UUID_RE.test(verId)) {
    return NextResponse.json(
      { error: 'dataset id and version id must be UUIDs' },
      { status: 400 },
    );
  }

  const { data: version, error: vErr } = await supabaseAdmin
    .from('dataset_schema_versions')
    .select(
      'id, dataset_id, workspace_id, version_number, columns, origin, created_at, created_by, superseded_at',
    )
    .eq('id', verId)
    .eq('dataset_id', datasetId)
    .maybeSingle();

  if (vErr) {
    return NextResponse.json(
      { error: `version fetch failed: ${vErr.message}` },
      { status: 500 },
    );
  }
  if (!version) {
    return NextResponse.json({ error: 'version not found' }, { status: 404 });
  }
  if (version.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'version not found in this workspace' },
      { status: 404 },
    );
  }

  const { data: ds } = await supabaseAdmin
    .from('datasets')
    .select('id, name, current_schema_version_id')
    .eq('id', datasetId)
    .maybeSingle();

  return NextResponse.json(
    {
      dataset: {
        id: datasetId,
        name: ds?.name ?? null,
      },
      version: {
        id: String(version.id),
        datasetId: String(version.dataset_id),
        versionNumber: Number(version.version_number),
        origin: String(version.origin),
        createdAt: String(version.created_at),
        createdBy: version.created_by ?? null,
        isHead:
          ds?.current_schema_version_id != null &&
          String(ds.current_schema_version_id) === String(version.id),
        supersededAt: version.superseded_at ?? null,
        columns: Array.isArray(version.columns) ? version.columns : [],
      },
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}
