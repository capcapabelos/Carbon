// app/api/datasets/[id]/effective-schema/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET /api/datasets/<id>/effective-schema
//   → { schema, source: 'dataset' | 'artifact',
//       upstreamArtifactId?, upstreamArtifactKind?,
//       upstreamArtifactName?, upstreamAppliedAt? }
//
// Resolves the canonical input-schema that downstream artifact
// EDITORS should display when the user opens a chained transform /
// split / join, AND the upstream metadata they need to render a
// "consuming output of X" indicator.
//
// Resolution algorithm:
//
//   1. If the dataset is NOT an artifact output → raw dataset.
//      Return its `datasets.schema` verbatim. source='dataset'.
//
//   2. If the dataset IS an artifact output, prefer the artifact's
//      `transform_paths.output_schema` column — set atomically with
//      the compile that produced the row's contents. Falls back to
//      `datasets.schema` when null (artifact never applied).
//      source='artifact', plus upstream metadata so chained editors
//      can render "← Output of <Name> · applied 2m ago".
//
// Upstream kind is discriminated on the same row:
//   • `output_branch IS NOT NULL` → 'split' (strip branch suffix
//     from name; both sibling rows share the base name)
//   • `source_dataset_right IS NOT NULL` → 'join'
//   • else → 'transform'
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { isIntermediateService } from '@/lib/datasets/intermediate';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

interface DatasetRow {
  id: string;
  workspace_id: string;
  schema: SchemaColumn[] | null;
  service: string | null;
}

interface TransformPathOwnerRow {
  id: string;
  output_schema: SchemaColumn[] | null;
  name: string;
  output_branch: 'matched' | 'unmatched' | null;
  source_dataset_right: string | null;
  applied_at: string | null;
}

export type UpstreamArtifactKind = 'transform' | 'split' | 'join';

function discriminateKind(row: TransformPathOwnerRow): UpstreamArtifactKind {
  if (row.output_branch !== null) return 'split';
  if (row.source_dataset_right !== null) return 'join';
  return 'transform';
}

function cleanArtifactName(row: TransformPathOwnerRow, kind: UpstreamArtifactKind): string {
  // Split sibling rows carry suffixed names (`Foo — matched` /
  // `Foo — unmatched`) to satisfy the (pipeline_id, name) UNIQUE
  // constraint. The chip shows the bare base name.
  if (kind === 'split') return row.name.replace(/ — (matched|unmatched)$/, '');
  return row.name;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: datasetId } = await params;
    if (!datasetId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    // 1. Load the dataset row first — gives us workspace check and
    //    the fallback schema in one round-trip.
    const { data: dataset, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('id, workspace_id, schema, service')
      .eq('id', datasetId)
      .maybeSingle<DatasetRow>();

    if (dsErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: dsErr.message },
        { status: 500 },
      );
    }
    if (!dataset)                              return NextResponse.json({ error: 'not_found' },        { status: 404 });
    if (dataset.workspace_id !== ctx.workspaceId) return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });

    const fallbackSchema = dataset.schema ?? [];
    // Surfaced (never filtered here — this route always resolves by id) so
    // consumers can render the intermediate treatment without a second call.
    const isIntermediate = isIntermediateService(dataset.service);

    // 2. See if any transform_paths row produces THIS dataset as its
    //    output. A dataset is an artifact output IFF a row has
    //    output_dataset_id = datasetId. There can be at most one
    //    transform produced this dataset (Phase A creates 1:1); for
    //    Split pairs both rows share the same source so an output
    //    dataset still maps to exactly one row.
    const { data: owners, error: ownErr } = await supabaseRLS
      .from('transform_paths')
      .select('id, output_schema, name, output_branch, source_dataset_right, applied_at')
      .eq('output_dataset_id', datasetId)
      .limit(1);

    if (ownErr) {
      // Soft-fail: we can still serve the dataset's own schema.
      return NextResponse.json({
        schema: fallbackSchema,
        source: 'dataset' as const,
        is_intermediate: isIntermediate,
      });
    }

    const owner = (owners ?? [])[0] as TransformPathOwnerRow | undefined;
    if (!owner) {
      // Raw dataset — its `schema` IS the effective input schema.
      return NextResponse.json({
        schema: fallbackSchema,
        source: 'dataset' as const,
        is_intermediate: isIntermediate,
      });
    }

    // Artifact output. Prefer `output_schema` which is written
    // atomically with the compile in Phase B. Falls back to the
    // dataset row when null (artifact never applied successfully).
    const schema = owner.output_schema ?? fallbackSchema;
    const kind = discriminateKind(owner);
    return NextResponse.json({
      schema,
      source: 'artifact' as const,
      is_intermediate: isIntermediate,
      upstreamArtifactId: owner.id,
      upstreamArtifactKind: kind,
      upstreamArtifactName: cleanArtifactName(owner, kind),
      upstreamAppliedAt: owner.applied_at,
    });
  });
}
