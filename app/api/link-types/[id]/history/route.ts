// app/api/link-types/[id]/history/route.ts
//
// GET /api/link-types/{id}/history
// Auth: Clerk session via requirePermission('view').
// → 200 BindingHistoryResponse  // same envelope as property history
//
// Mirror of /api/object-type-properties/[id]/history — returns the
// link_type's lifecycle events (deprecated, rebound, acknowledged)
// plus the source dataset's schema-version checkpoints, normalized
// to the same payload shape BindingTimeline already renders.
//
// Normalization at the API layer (instead of forking the timeline
// component): link rebound events stamp link-specific field names
// in payload (previousForeignKeyColumn / newForeignKeyColumn). We
// echo them under the property-equivalent names too
// (previousColumnName / newColumnName) so BindingTimeline's
// describe() handles them without a new branch.
//
// Tenancy: link_types.workspace_id verified before any data ships.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { getCompatGroup } from '@/lib/types/base-types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TimelineColumnSnapshot {
  name: string;
  type: string;
}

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
      'id, name, display_name, workspace_id, source_type_id, target_type_id, foreign_key_column, cardinality, metadata, created_at',
    )
    .eq('id', linkTypeId)
    .maybeSingle();

  if (ltErr) {
    return NextResponse.json(
      { error: `link type fetch failed: ${ltErr.message}` },
      { status: 500 },
    );
  }
  if (!lt || lt.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'link type not found in this workspace' },
      { status: 404 },
    );
  }

  // Source OT + its primary dataset (scope of the schema-version
  // checkpoints).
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

  // Schema versions for the source dataset (asc by version_number).
  let versions: any[] = [];
  let headVersionId: string | null = null;
  if (sourceDataset) {
    const { data: vs } = await supabaseAdmin
      .from('dataset_schema_versions')
      .select(
        'id, dataset_id, version_number, columns, origin, created_at, created_by',
      )
      .eq('dataset_id', sourceDataset.id)
      .order('version_number', { ascending: true });
    versions = vs ?? [];
    const { data: ds } = await supabaseAdmin
      .from('datasets')
      .select('current_schema_version_id')
      .eq('id', sourceDataset.id)
      .maybeSingle();
    headVersionId = (ds as any)?.current_schema_version_id ?? null;
  }

  // Resolution events keyed by link_type_id.
  const { data: linkEvents } = await supabaseAdmin
    .from('property_resolution_events')
    .select(
      'id, at, kind, by_user_id, payload, schema_version_id, dependency_id',
    )
    .eq('link_type_id', linkTypeId)
    .order('at', { ascending: true });

  // Build schema_version events. The link's "interesting column" is
  // its current foreign_key_column — same scan-for-presence logic as
  // the property timeline. Re-binds change the FK over time, which
  // means earlier versions can show the CURRENT FK as 'added' even
  // when that column has been in the dataset forever. Same trade-off
  // as property history; acceptable until per-rebind FK tracking is
  // wired.
  const targetCol = (lt.foreign_key_column ?? '').toLowerCase();
  const events: any[] = [];

  if (sourceDataset && targetCol) {
    let prevType: string | null = null;
    for (let i = 0; i < versions.length; i++) {
      const v = versions[i];
      const cols: TimelineColumnSnapshot[] = Array.isArray(v.columns)
        ? (v.columns as TimelineColumnSnapshot[])
        : [];
      const match = cols.find(
        (c) => String(c.name).toLowerCase() === targetCol,
      );
      const present = !!match;
      const type = match?.type ?? null;

      let change: 'added' | 'dropped' | 'retyped-compat' | 'retyped-cross' | 'unchanged';
      if (i === 0) {
        change = present ? 'added' : 'unchanged';
      } else if (!prevType && present) {
        change = 'added';
      } else if (prevType && !present) {
        change = 'dropped';
      } else if (prevType && present && prevType !== type) {
        change =
          getCompatGroup(prevType) === getCompatGroup(type ?? '')
            ? 'retyped-compat'
            : 'retyped-cross';
      } else {
        change = 'unchanged';
      }

      const isHead = headVersionId !== null && headVersionId === String(v.id);

      if (change !== 'unchanged' || isHead) {
        events.push({
          id: `sv:${v.id}`,
          at: String(v.created_at),
          kind: 'schema_version',
          byUserId: v.created_by ?? null,
          payload: {
            datasetId: sourceDataset.id,
            datasetName: sourceDataset.name,
            versionId: String(v.id),
            versionNumber: Number(v.version_number),
            origin: String(v.origin),
            isHead,
            columnPresent: present,
            columnType: type,
            change,
            previousType: prevType,
          },
        });
      }

      prevType = type;
    }
  }

  // Normalize link events to the property-shaped payloads so the
  // shared BindingTimeline renders them without a new branch.
  for (const e of linkEvents ?? []) {
    const raw = (e.payload ?? {}) as Record<string, unknown>;
    let normalized: Record<string, unknown> = { ...raw };
    if (e.kind === 'rebound') {
      normalized = {
        ...raw,
        previousColumnName: raw.previousForeignKeyColumn ?? null,
        newColumnName: raw.newForeignKeyColumn ?? null,
        previousDataType: '—',
        newDataType: '—',
        crossDataset: false,
        typeChanged: false,
      };
    } else if (e.kind === 'deprecated') {
      const dropped = Array.isArray(raw.droppedColumns)
        ? (raw.droppedColumns as string[])
        : [];
      const incompat = Array.isArray(raw.incompatibleTypeChanges)
        ? (raw.incompatibleTypeChanges as Array<{
            column: string;
            from: string;
            to: string;
          }>)
        : [];
      normalized = {
        ...raw,
        columnName: dropped[0] ?? incompat[0]?.column ?? lt.foreign_key_column ?? null,
        dataType: '—',
        kindOfBreak: incompat.length > 0 ? 'cross-compat-retype' : 'column-dropped',
        retypedFrom: incompat[0]?.from ?? null,
        retypedTo: incompat[0]?.to ?? null,
      };
    }
    events.push({
      id: String(e.id),
      at: String(e.at),
      kind: e.kind,
      byUserId: e.by_user_id ?? null,
      payload: normalized,
    });
  }

  // Synthetic 'created' anchor — the link's first appearance.
  if ((lt as any).created_at) {
    events.push({
      id: `link:${lt.id}:created`,
      at: String((lt as any).created_at),
      kind: 'created',
      byUserId: null,
      payload: {
        columnName: lt.foreign_key_column ?? '—',
        dataType: '—',
        sourceDatasetId: sourceDataset?.id ?? null,
      },
    });
  }

  events.sort((a, b) => {
    const ta = new Date(a.at).getTime();
    const tb = new Date(b.at).getTime();
    return ta - tb;
  });

  // Property-shaped envelope so the shared BindingTimeline + the
  // existing useBindingHistory hook can render this as-is.
  return NextResponse.json(
    {
      property: {
        id: String(lt.id),
        objectTypeId: String(lt.source_type_id ?? ''),
        objectTypeName: null,
        columnName: lt.foreign_key_column ?? '—',
        displayName: lt.display_name ?? lt.name,
        dataType: '—',
        sourceDatasetId: sourceDataset?.id ?? null,
        deprecatedAt: null,
        deprecationReason: null,
      },
      backingDatasets: sourceDataset
        ? [
            {
              datasetId: sourceDataset.id,
              datasetName: sourceDataset.name,
            },
          ]
        : [],
      events,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
