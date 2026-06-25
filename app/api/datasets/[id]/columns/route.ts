// app/api/datasets/[id]/columns/route.ts
//
// PATCH /api/datasets/{id}/columns
// Body: {
//   columnName: string;        // current name of the column to edit
//   updates: {
//     name?:        string;
//     type?:        string;    // must be a DATASET_TYPES canonical
//     description?: string | null;
//   };
// }
// Auth: Clerk session via requirePermission('write').
// → 200 {
//     dataset: { id, schema },
//     versionId: string | null,   // new schema_version id when emitted
//     versionNumber: number | null,
//     isNew: boolean,             // false on no-op edits
//   }
//
// Atomic per-column metadata edit for editable datasets. Refuses to
// touch sync_active datasets (those carry the refresh badge in the
// UI — connector-owned, read-only). Validates the new type belongs
// to the canonical DATASET_TYPES vocabulary (physical column types)
// so downstream consumers stay in the typed pipeline.
//
// On rename: enforces uniqueness against sibling columns. Downstream
// schema_dependencies that pin to the old name will see a "column
// dropped + column added" diff in the next reconciliation pass —
// the canonical Phase 5 cascade handles deprecation/resolution UX
// from there.
//
// Persists in two strokes:
//   1. UPDATE datasets.schema  — the live shape readers consume.
//   2. recordSchemaVersion({ origin: 'edit' }) — emits a new version
//      row + advances the head pointer. The reconciler runs
//      fire-and-forget afterwards (Phase 5 wiring).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { DATASET_TYPES } from '@/lib/types/base-types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CANONICAL_TYPES = new Set(DATASET_TYPES.map((t) => t.value));

interface PatchBody {
  columnName?: string;
  updates?: {
    name?: string;
    type?: string;
    description?: string | null;
  };
}

interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
  description?: string | null;
  // Allow forward-compat extras (isPrimaryKey, etc.) to pass through
  // untouched.
  [k: string]: unknown;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { id } = await params;
  const datasetId = id.trim();
  if (!UUID_RE.test(datasetId)) {
    return NextResponse.json(
      { error: 'dataset id must be a UUID' },
      { status: 400 },
    );
  }

  let body: PatchBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const targetName = (body.columnName ?? '').trim();
  if (!targetName) {
    return NextResponse.json(
      { error: 'columnName required' },
      { status: 400 },
    );
  }
  const updates = body.updates ?? {};
  const wantsRename =
    typeof updates.name === 'string' && updates.name.trim() !== targetName;
  const wantsTypeChange = typeof updates.type === 'string';
  const wantsDescription =
    Object.prototype.hasOwnProperty.call(updates, 'description');
  if (!wantsRename && !wantsTypeChange && !wantsDescription) {
    return NextResponse.json(
      { error: 'updates must include name, type, or description' },
      { status: 400 },
    );
  }

  if (wantsRename) {
    const newName = (updates.name ?? '').trim();
    if (!newName) {
      return NextResponse.json(
        { error: 'updates.name cannot be empty' },
        { status: 400 },
      );
    }
    if (newName.length > 256) {
      return NextResponse.json(
        { error: 'updates.name too long (max 256 chars)' },
        { status: 400 },
      );
    }
  }

  if (wantsTypeChange) {
    const t = (updates.type ?? '').trim();
    if (!CANONICAL_TYPES.has(t)) {
      return NextResponse.json(
        {
          error: `updates.type must be one of the ${DATASET_TYPES.length} canonical dataset types`,
        },
        { status: 400 },
      );
    }
  }

  // Read current dataset state — workspace + sync gate.
  //
  // `sync_active` is NOT a real column on `datasets`; it's derived
  // at read time in /api/datasets (GET) from `sync_schedule.enabled
  // && sync_schedule.interval_minutes > 0`. We replicate that derivation
  // here so the gate matches what the UI sees in the dataset list.
  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, schema, sync_schedule')
    .eq('id', datasetId)
    .maybeSingle();

  if (dsErr) {
    return NextResponse.json(
      { error: `dataset fetch failed: ${dsErr.message}` },
      { status: 500 },
    );
  }
  if (!ds || ds.workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'dataset not found in this workspace' },
      { status: 404 },
    );
  }
  const sc = (ds.sync_schedule ?? null) as
    | { enabled?: boolean; interval_minutes?: number }
    | null;
  const isSyncActive =
    !!sc && sc.enabled === true && (sc.interval_minutes ?? 0) > 0;
  if (isSyncActive) {
    return NextResponse.json(
      {
        error:
          'dataset is connector-synced (read-only). Editing columns is not supported on synced datasets.',
      },
      { status: 409 },
    );
  }

  const current: SchemaColumn[] = Array.isArray(ds.schema)
    ? (ds.schema as SchemaColumn[])
    : [];
  const targetIdx = current.findIndex((c) => c.name === targetName);
  if (targetIdx < 0) {
    return NextResponse.json(
      { error: `column "${targetName}" not found in dataset schema` },
      { status: 404 },
    );
  }

  if (wantsRename) {
    const newName = (updates.name ?? '').trim();
    const collision = current.some(
      (c, i) => i !== targetIdx && c.name === newName,
    );
    if (collision) {
      return NextResponse.json(
        { error: `another column already uses the name "${newName}"` },
        { status: 409 },
      );
    }
  }

  // Build the merged schema. Keep sibling columns untouched, replace
  // the target column with the merged shape. Description is stored
  // as a string or omitted entirely when null/empty so the jsonb
  // stays minimal for columns that don't carry a description.
  const merged: SchemaColumn[] = current.map((c, i) => {
    if (i !== targetIdx) return c;
    const next: SchemaColumn = { ...c };
    if (wantsRename) next.name = (updates.name ?? '').trim();
    if (wantsTypeChange) next.type = (updates.type ?? '').trim();
    if (wantsDescription) {
      const d = updates.description;
      if (typeof d === 'string' && d.trim().length > 0) {
        next.description = d.trim();
      } else {
        delete next.description;
      }
    }
    return next;
  });

  // Persist datasets.schema first (the canonical flow per
  // recordSchemaVersion's contract). Includes `column_count` to
  // mirror the SDK commit path (app/api/sdk/v1/datasets/.../commit
  // also sets it post-write); rename/retype/description don't
  // change the count today but keeping the invariant maintained
  // means any future code that adds/drops columns through this
  // endpoint stays honest with downstream consumers (UI counts,
  // filter logic) without a follow-up patch.
  const { error: updErr } = await supabaseAdmin
    .from('datasets')
    .update({
      schema: merged,
      column_count: merged.length,
      updated_at: new Date().toISOString(),
    })
    .eq('id', datasetId);
  if (updErr) {
    return NextResponse.json(
      { error: `schema persist failed: ${updErr.message}` },
      { status: 500 },
    );
  }

  // Emit a schema version. Best-effort — a failure here costs us a
  // history entry, not data integrity. Origin 'edit' so the timeline
  // distinguishes UI edits from sync/parse/ingest sources.
  const versionResult = await recordSchemaVersion({
    datasetId,
    workspaceId,
    columns: merged as unknown as Array<Record<string, unknown>>,
    origin: 'edit',
    createdBy: userId ?? null,
  });

  return NextResponse.json(
    {
      dataset: {
        id: datasetId,
        schema: merged,
      },
      versionId: versionResult?.versionId ?? null,
      versionNumber: versionResult?.versionNumber ?? null,
      isNew: !!versionResult?.isNew,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
