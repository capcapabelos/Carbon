// app/api/pipelines/[id]/output-schemas/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/pipelines/<id>/output-schemas
//   body: { sourceDatasetIds: string[] }
//   → { schemas: Record<datasetId, SchemaColumn[]> }
//
// Batch resolver of the effective input schema for a set of dataset
// ids the canvas has in memory. One round-trip, two SQL queries —
// feeds the canvas-wide `upstreamSchemas` cache at mount so the
// bottom-panel error collector + node red-border + detail views all
// see the same data without each surface re-fetching individually.
//
// Why client-supplied ids instead of reading the pipeline spec
// server-side: the canvas's `nodes` state lives 400ms ahead of the
// persisted `pipelines.spec` JSONB (debounced auto-save). A
// just-dragged output isn't in the DB spec yet, so reading from
// there would silently miss it and the cache would stay empty until
// the next debounce tick. Sending the ids explicitly decouples the
// fetch from the persistence delay.
//
// Pipeline id in the URL still serves as the auth guard — we
// require the caller can view that pipeline, then RLS prunes
// datasets/transform_paths they can't see.
//
// Resolution rule per id (mirrors `/api/datasets/<id>/effective-schema`):
//   - If a `transform_paths` row has `output_dataset_id = id` →
//     use that row's `output_schema` (artifact output).
//   - Falls back to the dataset row's `schema` (raw dataset, or
//     artifact whose output_schema is still null pre-apply).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

interface PipelineRow {
  id: string;
  workspace_id: string;
}

interface DatasetRow {
  id: string;
  schema: SchemaColumn[] | null;
}

interface TransformPathRow {
  output_dataset_id: string | null;
  output_schema: SchemaColumn[] | null;
}

// Reasonable upper bound — a pipeline with > 200 distinct upstream
// datasets is an edge case worth rejecting rather than DOSing the
// DB with a single oversized IN clause.
const MAX_IDS = 200;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    // Auth gate: the caller must own the pipeline. The endpoint
    // doesn't need spec contents, just the workspace check.
    const { data: pipeline, error: pErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id')
      .eq('id', id)
      .maybeSingle<PipelineRow>();

    if (pErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: pErr.message },
        { status: 500 },
      );
    }
    if (!pipeline) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (pipeline.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    const raw = (body as { sourceDatasetIds?: unknown })?.sourceDatasetIds;
    if (!Array.isArray(raw)) {
      return NextResponse.json({ error: 'sourceDatasetIds_required' }, { status: 400 });
    }
    const ids = Array.from(new Set(
      raw.filter((v): v is string => typeof v === 'string' && v.length > 0),
    ));
    if (ids.length === 0) {
      return NextResponse.json({ schemas: {} });
    }
    if (ids.length > MAX_IDS) {
      return NextResponse.json(
        { error: 'too_many_ids', max: MAX_IDS },
        { status: 400 },
      );
    }

    // Two parallel batches: dataset.schema as fallback, then
    // transform_paths.output_schema as the preferred override. RLS
    // silently drops rows the caller can't see — the response
    // simply omits those datasetIds rather than failing the call.
    const [datasetsRes, ownersRes] = await Promise.all([
      supabaseRLS
        .from('datasets')
        .select('id, schema')
        .in('id', ids),
      supabaseRLS
        .from('transform_paths')
        .select('output_dataset_id, output_schema')
        .in('output_dataset_id', ids),
    ]);

    const datasetById = new Map<string, SchemaColumn[]>();
    for (const r of (datasetsRes.data ?? []) as DatasetRow[]) {
      datasetById.set(r.id, r.schema ?? []);
    }
    const ownerSchemaById = new Map<string, SchemaColumn[]>();
    for (const r of (ownersRes.data ?? []) as TransformPathRow[]) {
      if (!r.output_dataset_id) continue;
      if (ownerSchemaById.has(r.output_dataset_id)) continue;
      if (r.output_schema) ownerSchemaById.set(r.output_dataset_id, r.output_schema);
    }

    const schemas: Record<string, SchemaColumn[]> = {};
    for (const sid of ids) {
      const fromOwner = ownerSchemaById.get(sid);
      const fromDataset = datasetById.get(sid);
      const resolved = fromOwner ?? fromDataset;
      if (resolved) schemas[sid] = resolved;
    }

    return NextResponse.json({ schemas });
  });
}
