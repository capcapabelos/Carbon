// app/api/pipelines/[id]/splits/apply/route.ts
//
// POST /api/pipelines/<id>/splits/apply
//   Body: { sourceDatasetId, spec: SplitSpec, baseName? }
//   →     { status: 'success',
//             matched:   { branch, transformPathId, outputDatasetId, rowCount },
//             unmatched: { branch, transformPathId, outputDatasetId, rowCount },
//             outputSchema }
//
// A Split is a 1-input → 2-outputs partition. Unlike the regular
// transform / join endpoints which separate create (POST .../transform-
// paths) from materialise (POST .../transform-paths/<id>/apply), a
// Split creates-OR-updates its pair of transform_paths in a single
// idempotent operation:
//
//   - First call: insert two transform_paths rows (output_branch
//     'matched' / 'unmatched'), create both output datasets,
//     materialise both branches in one tx.
//   - Subsequent calls (same pipeline + source): look up the pair via
//     the UNIQUE partial index `(pipeline_id, source_dataset_id,
//     output_branch) WHERE output_branch IS NOT NULL`, truncate both
//     output datasets, re-materialise with the new spec.
//
// Errors that originate from the runtime (compile, capability,
// materialisation) come back as 422 with the human-readable message;
// validation issues with the request body / auth land in 400/403/404.
//
// Auth: 'write' on the pipeline. RLS on transform_paths + datasets
// independently enforces workspace tenancy.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { applySplitPath } from '@/lib/pipelines/transformPaths';
import { isSplitSpec, type SplitSpec } from '@/lib/pipelines/splitSpec';

interface PipelineRow {
  id: string;
  workspace_id: string;
}

interface DatasetRow {
  id: string;
  workspace_id: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'pipeline_id_required' }, { status: 400 });
    }

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const sourceDatasetId = String(body?.sourceDatasetId ?? '').trim();
    const baseNameRaw = typeof body?.baseName === 'string' ? body.baseName.trim() : '';
    const spec = body?.spec as unknown;

    if (!sourceDatasetId) {
      return NextResponse.json({ error: 'sourceDatasetId_required' }, { status: 400 });
    }
    if (!isSplitSpec(spec)) {
      return NextResponse.json(
        {
          error: 'invalid_spec',
          message: 'Expected { spec: SplitSpec } with kind=\'split\', matchMode, and conditions[] in the body.',
        },
        { status: 400 },
      );
    }

    // 1. Authorise pipeline ownership.
    const { data: pipeline, error: pipelineErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id')
      .eq('id', pipelineId)
      .maybeSingle<PipelineRow>();
    if (pipelineErr) {
      return NextResponse.json(
        { error: 'pipeline_lookup_failed', message: pipelineErr.message },
        { status: 500 },
      );
    }
    if (!pipeline) {
      return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });
    }
    if (pipeline.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'pipeline_not_in_workspace' }, { status: 403 });
    }

    // 2. Authorise source dataset ownership.
    const { data: ds, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('id, workspace_id')
      .eq('id', sourceDatasetId)
      .maybeSingle<DatasetRow>();
    if (dsErr) {
      return NextResponse.json(
        { error: 'dataset_lookup_failed', message: dsErr.message },
        { status: 500 },
      );
    }
    if (!ds) {
      return NextResponse.json({ error: 'source_dataset_not_found' }, { status: 404 });
    }
    if (ds.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'source_dataset_not_in_workspace' }, { status: 403 });
    }

    // 3. Run the apply. `applySplitPath` is idempotent on the unique
    //    partial index (pipeline, source, branch) — first call creates
    //    the pair, subsequent calls update in-place.
    //
    //    Unified apply contract: authoring errors (missing params,
    //    invalid expression, materialise failure) no longer throw.
    //    They return `{ status: 'error', errorMessage }` with the pair
    //    + empty output datasets persisted, so the canvas always has
    //    an artefact to render. This route returns 200 in both cases.
    //    Only catastrophic infra errors (pair-create failure, source
    //    dataset missing) escape as throws → 4xx.
    try {
      const result = await applySplitPath({
        workspaceId:     ctx.workspaceId,
        appliedBy:       ctx.userId,
        pipelineId,
        sourceDatasetId,
        spec:            spec as SplitSpec,
        baseName:        baseNameRaw || undefined,
      });
      return NextResponse.json(result);
    } catch (err: any) {
      const message = err?.message ?? 'Apply failed';
      const pgCode = err?.code as string | undefined;
      const status = pgCode ? 422 : 400;
      return NextResponse.json(
        { error: 'apply_failed', message, pgCode },
        { status },
      );
    }
  });
}
