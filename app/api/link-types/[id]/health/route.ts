// app/api/link-types/[id]/health/route.ts
//
// GET /api/link-types/{id}/health
// Auth: Clerk session via requirePermission('view').
// → 200 {
//     linkType: { id, name, displayName, sourceTypeId, targetTypeId,
//                 cardinality, foreignKeyColumn, joinMethod,
//                 backingObjectTypeId | null, joinDatasetId | null },
//     dependency: { id, datasetId, datasetName, healthStatus,
//                   lastBreakReason, columnRefs, lastAcknowledgedVersionId,
//                   pinnedVersionId } | null,
//     sourceDataset: { id, name } | null,
//   }
//
// Single read used by the LinkSchemaHealthBanner. The link's
// dependency row tells us health + last break reason; the source
// dataset id resolves the column-pool URL the rebind picker will
// later fetch via /api/model/schema?datasetId=X.
//
// Tenancy: link_types.workspace_id verified against the caller's
// workspace before any data is returned.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const { id } = await params;
  const linkTypeId = id.trim();
  if (!UUID_RE.test(linkTypeId)) {
    return NextResponse.json(
      { error: 'link type id must be a UUID' },
      { status: 400 },
    );
  }

  const { data: lt, error: ltErr } = await supabaseAdmin
    .from('link_types')
    .select(
      'id, name, display_name, workspace_id, source_type_id, target_type_id, cardinality, foreign_key_column, metadata',
    )
    .eq('id', linkTypeId)
    .maybeSingle();

  if (ltErr) {
    return NextResponse.json(
      { error: `link type fetch failed: ${ltErr.message}` },
      { status: 500 },
    );
  }
  if (!lt) {
    return NextResponse.json({ error: 'link type not found' }, { status: 404 });
  }
  if (lt.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'link type not found in this workspace' },
      { status: 404 },
    );
  }

  const meta = (lt.metadata as Record<string, unknown> | null) ?? {};
  const joinMethodRaw = String((meta.join_method as string) ?? 'fk');
  const joinMethod: 'fk' | 'backing_object' | 'join_table' =
    joinMethodRaw === 'backing_object' || joinMethodRaw === 'join_table'
      ? joinMethodRaw
      : 'fk';

  // Source dataset (where the FK column lives for fk-style links).
  let sourceDataset: { id: string; name: string | null } | null = null;
  if (lt.source_type_id) {
    const { data: ot } = await supabaseAdmin
      .from('object_types')
      .select('dataset_id, dataset_name')
      .eq('id', lt.source_type_id)
      .maybeSingle();
    if ((ot as any)?.dataset_id) {
      sourceDataset = {
        id: String((ot as any).dataset_id),
        name: (ot as any).dataset_name ?? null,
      };
    }
  }

  // Dependency for the link (only fk-style links have one today).
  const { data: dep } = await supabaseAdmin
    .from('schema_dependencies')
    .select(
      'id, dataset_id, health_status, last_break_reason, column_refs, last_acknowledged_version_id, pinned_version_id, last_health_check_at',
    )
    .eq('consumer_kind', 'link_type')
    .eq('consumer_id', linkTypeId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  let dependency:
    | {
        id: string;
        datasetId: string;
        datasetName: string | null;
        healthStatus: 'healthy' | 'degraded' | 'broken';
        lastBreakReason: Record<string, unknown> | null;
        columnRefs: string[];
        lastAcknowledgedVersionId: string | null;
        pinnedVersionId: string | null;
        lastHealthCheckAt: string | null;
      }
    | null = null;

  if (dep) {
    let depDatasetName: string | null = null;
    if (dep.dataset_id) {
      const { data: ds } = await supabaseAdmin
        .from('datasets')
        .select('name')
        .eq('id', dep.dataset_id)
        .maybeSingle();
      depDatasetName = (ds as any)?.name ?? null;
    }
    dependency = {
      id: String(dep.id),
      datasetId: String(dep.dataset_id),
      datasetName: depDatasetName,
      healthStatus: (dep.health_status ?? 'healthy') as
        | 'healthy'
        | 'degraded'
        | 'broken',
      lastBreakReason:
        (dep.last_break_reason as Record<string, unknown> | null) ?? null,
      columnRefs: Array.isArray(dep.column_refs) ? dep.column_refs : [],
      lastAcknowledgedVersionId: dep.last_acknowledged_version_id ?? null,
      pinnedVersionId: dep.pinned_version_id ?? null,
      lastHealthCheckAt: dep.last_health_check_at ?? null,
    };
  }

  return NextResponse.json(
    {
      linkType: {
        id: String(lt.id),
        name: String(lt.name),
        displayName: lt.display_name ?? null,
        sourceTypeId: lt.source_type_id ?? null,
        targetTypeId: lt.target_type_id ?? null,
        cardinality: String(lt.cardinality ?? ''),
        foreignKeyColumn: lt.foreign_key_column ?? null,
        joinMethod,
        backingObjectTypeId:
          (meta.backing_object_type_id as string | undefined) ?? null,
        joinDatasetId: (meta.join_dataset_id as string | undefined) ?? null,
      },
      dependency,
      sourceDataset,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
