// app/api/pipelines/[id]/transforms/run/route.ts
//
// POST /api/pipelines/<id>/transforms/run
//   Body: { inputDatasetId, widgets, outputName }
//   →     { newDatasetId, newFileId, rowCount, outputSchema }
//
// Runs the Transform path stack against the input dataset, materializes
// the result as a brand-new dataset under the same project, and returns
// references the canvas can render. Phase D — see lib/pipelines/runtime.ts
// for the DB-side details.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { runTransformStack } from '@/lib/pipelines/runtime';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';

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

    const inputDatasetId = String(body?.inputDatasetId ?? '').trim();
    const outputName = String(body?.outputName ?? '').trim();
    const widgets = Array.isArray(body?.widgets) ? (body.widgets as WidgetState[]) : null;

    if (!inputDatasetId) {
      return NextResponse.json({ error: 'inputDatasetId_required' }, { status: 400 });
    }
    if (!outputName) {
      return NextResponse.json({ error: 'outputName_required' }, { status: 400 });
    }
    if (!widgets || widgets.length === 0) {
      return NextResponse.json({ error: 'widgets_required' }, { status: 400 });
    }

    // Verify the pipeline belongs to this workspace before doing any
    // DB work — the runtime will check the input dataset too, but
    // failing fast here avoids opening a transaction for a request
    // we know is unauthorized.
    const { data: pipeline, error: pipelineErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id')
      .eq('id', pipelineId)
      .maybeSingle<{ id: string; workspace_id: string }>();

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

    try {
      const result = await runTransformStack({
        workspaceId: ctx.workspaceId,
        createdBy: ctx.userId,
        inputDatasetId,
        widgets,
        outputName,
        // Phase 7 — pipelineId attribution for the persisted
        // ProblemReports (lives in pipeline_run_problems).
        pipelineId,
      });
      return NextResponse.json(result);
    } catch (err: any) {
      // The runtime throws human-readable errors; surface them as 400
      // unless we get a Postgres error code, which usually means an
      // authoring problem (bad expression, missing column at runtime).
      const message = err?.message ?? 'Transform run failed';
      const pgCode = err?.code as string | undefined;
      const status = pgCode ? 422 : 400;
      return NextResponse.json(
        { error: 'transform_run_failed', message, pgCode },
        { status },
      );
    }
  });
}
