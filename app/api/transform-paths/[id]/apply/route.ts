// app/api/transform-paths/[id]/apply/route.ts
//
// POST /api/transform-paths/<id>/apply
//   Body (regular transform):  { widgets: WidgetState[] }
//   Body (join transform):     { spec: JoinSpec }
//   →     { transformPathId, status, outputDatasetId, rowCount,
//             outputSchema, columnCount }
//
// The endpoint discriminates by the transform_path row itself, not
// the body — looks up `source_dataset_right` and routes:
//   - source_dataset_right IS NULL  ⇒ expects `widgets`  → applyTransformPath
//   - source_dataset_right IS NOT NULL ⇒ expects `spec`  → applyJoinPath
// A mismatch between row shape and body shape is a 400 (clear error
// for the client to fix, instead of a silent fall-through).
//
// Errors that originate from the runtime (compile, capability,
// materialisation) are surfaced as 422 with the human-readable
// message — same convention as the legacy `/transforms/run` route.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  applyTransformPath,
  applyJoinPath,
} from '@/lib/pipelines/transformPaths';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';
import { isJoinSpec, type JoinSpec } from '@/lib/pipelines/joinSpec';

interface TransformPathRow {
  id: string;
  workspace_id: string;
  source_dataset_right: string | null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: transformPathId } = await params;
    if (!transformPathId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    // Authorise + discriminate. Load the row first so we know whether
    // to expect `widgets` or `spec` and can reject a body that doesn't
    // match the row's shape.
    const { data: tp, error: fetchErr } = await supabaseRLS
      .from('transform_paths')
      .select('id, workspace_id, source_dataset_right')
      .eq('id', transformPathId)
      .maybeSingle<TransformPathRow>();
    if (fetchErr) {
      return NextResponse.json(
        { error: 'fetch_failed', message: fetchErr.message },
        { status: 500 },
      );
    }
    if (!tp)                                  return NextResponse.json({ error: 'not_found' },        { status: 404 });
    if (tp.workspace_id !== ctx.workspaceId)  return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });

    const isJoinRow = tp.source_dataset_right !== null;

    try {
      if (isJoinRow) {
        const spec = body?.spec as unknown;
        if (!isJoinSpec(spec)) {
          return NextResponse.json(
            { error: 'spec_required',
              message: 'This transform path is a join; expected { spec: JoinSpec } in the body.' },
            { status: 400 },
          );
        }
        const result = await applyJoinPath({
          workspaceId:     ctx.workspaceId,
          appliedBy:       ctx.userId,
          transformPathId,
          spec: spec as JoinSpec,
        });
        return NextResponse.json(result);
      }

      // Regular single-source transform path.
      const widgets = Array.isArray(body?.widgets) ? (body.widgets as WidgetState[]) : null;
      if (!widgets) {
        return NextResponse.json(
          { error: 'widgets_required',
            message: 'This transform path is single-source; expected { widgets: WidgetState[] } in the body.' },
          { status: 400 },
        );
      }
      if (widgets.length === 0) {
        return NextResponse.json({ error: 'widgets_empty' }, { status: 400 });
      }
      if (!widgets.some((w) => w?.applied)) {
        return NextResponse.json(
          { error: 'no_applied_widgets',
            message: 'At least one widget must be marked applied before running the transform path.' },
          { status: 400 },
        );
      }

      const result = await applyTransformPath({
        workspaceId:     ctx.workspaceId,
        appliedBy:       ctx.userId,
        transformPathId,
        widgets,
        // Propagated computation mode for this artifact (from the canvas).
        // Defaults to snapshot server-side when absent — the build gate
        // downgrades to snapshot anyway unless the source actually appended.
        readMode:        body?.readMode === 'incremental' ? 'incremental' : 'snapshot',
      });
      return NextResponse.json(result);
    } catch (err: any) {
      // Unified apply contract (mirrors /splits/apply): authoring
      // errors come back as 200 with { status: 'error', errorMessage }
      // inside the result body. The route's catch only fires on
      // catastrophic infra errors (tx couldn't even open, row not
      // found, RLS rejection) → 4xx. That keeps the canvas refresh
      // race-free for authoring failures.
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
