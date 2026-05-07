// app/api/object-type-properties/[id]/history/route.ts
//
// GET /api/object-type-properties/{id}/history
// Auth: Clerk session via requirePermission('view').
// → 200 {
//     property: {...current state...},
//     backingDatasets: [{ datasetId, datasetName }],
//     events: TimelineEvent[],   // ascending by `at`
//   }
//
// Aggregates two sources into a unified property timeline:
//
//   1. property_resolution_events — explicit user/reconciler actions
//      (deprecated, rebound, acknowledged) recorded since 20260626.
//   2. dataset_schema_versions — every schema version of every
//      backing dataset, enriched with per-version column presence +
//      type. These are the implicit "the source data evolved here"
//      checkpoints that contextualize explicit events.
//
// Schema-version events are filtered to those that materially
// affected this property: either the column was added, dropped, or
// changed type. Versions where the property's column stayed
// identical are dropped to keep the timeline noise-free.
//
// Tenancy: requirePermission resolves workspace from Clerk session;
// every query filters on object_type → workspace. The property
// itself is verified to belong to the caller's workspace before any
// data is returned.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { getCompatGroup } from '@/lib/types/base-types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TimelineColumnSnapshot {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

interface TimelineEventBase {
  id: string;
  at: string;
  kind: 'created' | 'schema_version' | 'deprecated' | 'rebound' | 'acknowledged';
  byUserId?: string | null;
}

type TimelineEvent =
  | (TimelineEventBase & {
      kind: 'created';
      payload: { columnName: string; dataType: string; sourceDatasetId: string | null };
    })
  | (TimelineEventBase & {
      kind: 'schema_version';
      payload: {
        datasetId: string;
        datasetName: string | null;
        versionId: string;
        versionNumber: number;
        origin: string;
        isHead: boolean;
        columnPresent: boolean;
        columnType: string | null;
        // What changed for the property's column relative to the
        // previous version of this same dataset (added, dropped,
        // type-changed within compat, type-changed across compat).
        change:
          | 'added'
          | 'dropped'
          | 'retyped-compat'
          | 'retyped-cross'
          | 'unchanged';
        previousType?: string | null;
      };
    })
  | (TimelineEventBase & {
      kind: 'deprecated';
      payload: Record<string, unknown>;
    })
  | (TimelineEventBase & {
      kind: 'rebound';
      payload: Record<string, unknown>;
    })
  | (TimelineEventBase & {
      kind: 'acknowledged';
      payload: Record<string, unknown>;
    });

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const { id } = await params;
  const propertyId = id.trim();
  if (!UUID_RE.test(propertyId)) {
    return NextResponse.json(
      { error: 'property id must be a UUID' },
      { status: 400 },
    );
  }

  // 1. Property + parent OT — verify workspace tenancy.
  const { data: prop, error: propErr } = await supabaseAdmin
    .from('object_type_properties')
    .select(
      'id, object_type_id, column_name, display_name, data_type, source_dataset_id, deprecated_at, deprecation_reason, created_at, object_types!inner(workspace_id, name)',
    )
    .eq('id', propertyId)
    .maybeSingle();

  if (propErr) {
    return NextResponse.json(
      { error: `property fetch failed: ${propErr.message}` },
      { status: 500 },
    );
  }
  if (!prop) {
    return NextResponse.json(
      { error: 'property not found' },
      { status: 404 },
    );
  }
  const otRecord = Array.isArray(prop.object_types)
    ? prop.object_types[0]
    : prop.object_types;
  if (!otRecord || otRecord.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'property not found in this workspace' },
      { status: 404 },
    );
  }

  // 2. Backing datasets of the parent OT.
  const { data: bindings } = await supabaseAdmin
    .from('object_type_datasets')
    .select('dataset_id, dataset_name')
    .eq('object_type_id', prop.object_type_id);
  const backingDatasets = (bindings ?? [])
    .filter((b: any) => !!b.dataset_id)
    .map((b: any) => ({
      datasetId: String(b.dataset_id),
      datasetName: b.dataset_name ?? null,
    }));

  // 3. Schema versions for every backing dataset (asc by version).
  const datasetIds = backingDatasets.map((d) => d.datasetId);
  const versions = datasetIds.length
    ? (
        await supabaseAdmin
          .from('dataset_schema_versions')
          .select(
            'id, dataset_id, workspace_id, version_number, columns, origin, superseded_at, created_at, created_by',
          )
          .in('dataset_id', datasetIds)
          .order('dataset_id', { ascending: true })
          .order('version_number', { ascending: true })
      ).data ?? []
    : [];

  // 4. Resolution events for this property — and (optionally) for
  // its current dependency, since acknowledge events are dep-scoped
  // not property-scoped.
  const { data: directEvents } = await supabaseAdmin
    .from('property_resolution_events')
    .select(
      'id, at, kind, by_user_id, payload, schema_version_id, dependency_id',
    )
    .eq('property_id', propertyId)
    .order('at', { ascending: true });

  // Acknowledge events: scoped to the OT's deps that touch a dataset
  // backing this property. We surface them in the timeline because
  // an acknowledge bumps the OT-wide acknowledged version, which is
  // observable to the user even though it's not per-property.
  const { data: ackEvents } = await supabaseAdmin
    .from('property_resolution_events')
    .select(
      'id, at, kind, by_user_id, payload, schema_version_id, dependency_id',
    )
    .eq('object_type_id', prop.object_type_id)
    .eq('kind', 'acknowledged')
    .order('at', { ascending: true });

  // 5. Build schema_version events.
  // For each (datasetId, versionN) compute presence + type of the
  // property's current column_name in that snapshot. We compare
  // against the IMMEDIATELY PREVIOUS version of the same dataset
  // to label change kind. The property's column_name may have been
  // different in the past (rebinds), which means earlier versions
  // can show the property's CURRENT column as 'added' even though
  // the dataset has had it forever — acceptable trade-off given we
  // don't track the property's column history elsewhere.
  const versionsByDataset = new Map<string, any[]>();
  for (const v of versions) {
    const list = versionsByDataset.get(String(v.dataset_id)) ?? [];
    list.push(v);
    versionsByDataset.set(String(v.dataset_id), list);
  }

  const dsHeadByDsId = new Map<string, string>();
  if (datasetIds.length) {
    const { data: dsRows } = await supabaseAdmin
      .from('datasets')
      .select('id, current_schema_version_id')
      .in('id', datasetIds);
    for (const r of dsRows ?? []) {
      if ((r as any).current_schema_version_id) {
        dsHeadByDsId.set(
          String((r as any).id),
          String((r as any).current_schema_version_id),
        );
      }
    }
  }

  const targetCol = String(prop.column_name).toLowerCase();
  const events: TimelineEvent[] = [];

  for (const ds of backingDatasets) {
    const list = versionsByDataset.get(ds.datasetId) ?? [];
    let prevType: string | null = null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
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

      // Only surface meaningful versions to keep the timeline tight.
      if (change !== 'unchanged' || dsHeadByDsId.get(ds.datasetId) === String(v.id)) {
        events.push({
          id: `sv:${v.id}`,
          at: String(v.created_at),
          kind: 'schema_version',
          byUserId: v.created_by ?? null,
          payload: {
            datasetId: ds.datasetId,
            datasetName: ds.datasetName,
            versionId: String(v.id),
            versionNumber: Number(v.version_number),
            origin: String(v.origin),
            isHead: dsHeadByDsId.get(ds.datasetId) === String(v.id),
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

  // 6. Wrap explicit events.
  for (const e of directEvents ?? []) {
    events.push({
      id: String(e.id),
      at: String(e.at),
      kind: e.kind as any,
      byUserId: e.by_user_id ?? null,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    } as TimelineEvent);
  }
  for (const e of ackEvents ?? []) {
    events.push({
      id: String(e.id),
      at: String(e.at),
      kind: 'acknowledged',
      byUserId: e.by_user_id ?? null,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    });
  }

  // 7. Synthetic 'created' anchor — the property's first appearance
  // in the ontology, derived from object_type_properties.created_at
  // when present. Provides a clean origin for the timeline ribbon.
  if ((prop as any).created_at) {
    events.push({
      id: `prop:${prop.id}:created`,
      at: String((prop as any).created_at),
      kind: 'created',
      byUserId: null,
      payload: {
        columnName: String(prop.column_name),
        dataType: String(prop.data_type),
        sourceDatasetId: prop.source_dataset_id
          ? String(prop.source_dataset_id)
          : null,
      },
    });
  }

  events.sort((a, b) => {
    const ta = new Date(a.at).getTime();
    const tb = new Date(b.at).getTime();
    return ta - tb;
  });

  return NextResponse.json(
    {
      property: {
        id: String(prop.id),
        objectTypeId: String(prop.object_type_id),
        objectTypeName: otRecord.name ?? null,
        columnName: String(prop.column_name),
        displayName: String(prop.display_name),
        dataType: String(prop.data_type),
        sourceDatasetId: prop.source_dataset_id
          ? String(prop.source_dataset_id)
          : null,
        deprecatedAt: prop.deprecated_at ?? null,
        deprecationReason: prop.deprecation_reason ?? null,
      },
      backingDatasets,
      events,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
