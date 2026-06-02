// app/api/transform-paths/[id]/repoint/route.ts
//
// POST /api/transform-paths/<id>/repoint
//   body: { newSourceDatasetId: string, side?: 'left' | 'right' }
//
//   Re-points a downstream artefact onto a NEW upstream dataset and
//   re-applies it against the new schema. Used when inserting a
//   transform mid-edge: the downstream B's source moves from A's output
//   to the inserted transform T's output (A->T->B). The PATCH route
//   intentionally rejects source_dataset_id mutations (status/counts/FK
//   only move through Apply), so this dedicated route owns the FK change
//   + the mandatory re-apply.
//
//   The same endpoint serves all three DB-backed downstream kinds; the
//   row shape discriminates which re-point + re-apply runs:
//     • transform_path (single source) → UPDATE source_dataset_id,
//       re-apply via applyTransformPath.
//     • join (source_dataset_right != null) → `side` selects which FK
//       moves (left = source_dataset_id, right = source_dataset_right);
//       re-apply via applyJoinPath (reads both FKs off the row).
//     • split (output_branch != null) → re-point BOTH sibling pair rows
//       (they share source_dataset_id), re-apply via applySplitPath.
//
//   Every re-apply re-uses the existing output_dataset_id(s), so B's OWN
//   downstream stays valid; a spec that no longer compiles against the
//   new upstream lands B in status='error' gracefully.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  applyTransformPath,
  applyJoinPath,
  applySplitPath,
} from '@/lib/pipelines/transformPaths';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';
import type { JoinSpec } from '@/lib/pipelines/joinSpec';
import type { SplitSpec } from '@/lib/pipelines/splitSpec';

interface RepointRow {
  id: string;
  workspace_id: string;
  pipeline_id: string;
  source_dataset_id: string;
  source_dataset_right: string | null;
  output_branch: 'matched' | 'unmatched' | null;
  widget_snapshot: WidgetState[] | JoinSpec | SplitSpec | null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: transformPathId } = await params;
    if (!transformPathId) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    const newSourceDatasetId =
      typeof body?.newSourceDatasetId === 'string' ? body.newSourceDatasetId : null;
    if (!newSourceDatasetId) {
      return NextResponse.json({ error: 'newSourceDatasetId_required' }, { status: 400 });
    }
    const side: 'left' | 'right' | null =
      body?.side === 'left' || body?.side === 'right' ? body.side : null;

    const { data: tp, error: fetchErr } = await supabaseRLS
      .from('transform_paths')
      .select('id, workspace_id, pipeline_id, source_dataset_id, source_dataset_right, output_branch, widget_snapshot')
      .eq('id', transformPathId)
      .maybeSingle<RepointRow>();
    if (fetchErr) {
      return NextResponse.json({ error: 'fetch_failed', message: fetchErr.message }, { status: 500 });
    }
    if (!tp) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (tp.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    // The new upstream must be a dataset in this workspace.
    const { data: ds, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('id')
      .eq('id', newSourceDatasetId)
      .eq('workspace_id', ctx.workspaceId)
      .maybeSingle<{ id: string }>();
    if (dsErr) {
      return NextResponse.json({ error: 'fetch_failed', message: dsErr.message }, { status: 500 });
    }
    if (!ds) return NextResponse.json({ error: 'dataset_not_found' }, { status: 404 });

    const isSplit = tp.output_branch !== null;
    const isJoin = !isSplit && tp.source_dataset_right !== null;

    // ── SPLIT ────────────────────────────────────────────────────────
    // A split is a PAIR of rows sharing source_dataset_id. Re-point both
    // siblings' FK, then re-apply via applySplitPath (which locks the
    // pair by the NEW source — so the FK update must land first).
    if (isSplit) {
      if (newSourceDatasetId === tp.source_dataset_id) {
        return NextResponse.json({ transformPathId, status: 'noop' });
      }
      const spec = tp.widget_snapshot as SplitSpec | null;
      if (!spec || (spec as { kind?: string }).kind !== 'split') {
        return NextResponse.json({ error: 'missing_split_spec' }, { status: 422 });
      }
      const { error: updErr } = await supabaseRLS
        .from('transform_paths')
        .update({ source_dataset_id: newSourceDatasetId })
        .eq('pipeline_id', tp.pipeline_id)
        .eq('source_dataset_id', tp.source_dataset_id)
        .not('output_branch', 'is', null);
      if (updErr) {
        return NextResponse.json({ error: 'repoint_failed', message: updErr.message }, { status: 500 });
      }
      try {
        const result = await applySplitPath({
          workspaceId: ctx.workspaceId,
          appliedBy: ctx.userId,
          pipelineId: tp.pipeline_id,
          sourceDatasetId: newSourceDatasetId,
          spec,
        });
        return NextResponse.json(result);
      } catch (err: any) {
        const message = err?.message ?? 'Re-apply failed';
        const pgCode = err?.code as string | undefined;
        return NextResponse.json({ error: 'reapply_failed', message, pgCode }, { status: pgCode ? 422 : 400 });
      }
    }

    // ── JOIN ─────────────────────────────────────────────────────────
    // Two-sided: `side` selects which FK moves. applyJoinPath reads both
    // FKs off the (just-updated) row, so we only patch the chosen side.
    if (isJoin) {
      if (!side) {
        return NextResponse.json(
          { error: 'side_required', message: 'Re-pointing a join input requires side: "left" | "right".' },
          { status: 400 },
        );
      }
      const currentFk = side === 'right' ? tp.source_dataset_right : tp.source_dataset_id;
      if (newSourceDatasetId === currentFk) {
        return NextResponse.json({ transformPathId, status: 'noop' });
      }
      const spec = tp.widget_snapshot as JoinSpec | null;
      if (!spec || (spec as { kind?: string }).kind !== 'join') {
        return NextResponse.json({ error: 'missing_join_spec' }, { status: 422 });
      }
      const patch = side === 'right'
        ? { source_dataset_right: newSourceDatasetId }
        : { source_dataset_id: newSourceDatasetId };
      const { error: updErr } = await supabaseRLS
        .from('transform_paths')
        .update(patch)
        .eq('id', transformPathId);
      if (updErr) {
        return NextResponse.json({ error: 'repoint_failed', message: updErr.message }, { status: 500 });
      }
      try {
        const result = await applyJoinPath({
          workspaceId: ctx.workspaceId,
          appliedBy: ctx.userId,
          transformPathId,
          spec,
        });
        return NextResponse.json(result);
      } catch (err: any) {
        const message = err?.message ?? 'Re-apply failed';
        const pgCode = err?.code as string | undefined;
        return NextResponse.json({ error: 'reapply_failed', message, pgCode }, { status: pgCode ? 422 : 400 });
      }
    }

    // ── TRANSFORM_PATH (single source) ───────────────────────────────
    if (newSourceDatasetId === tp.source_dataset_id) {
      return NextResponse.json({ transformPathId, status: 'noop' });
    }
    const { error: updErr } = await supabaseRLS
      .from('transform_paths')
      .update({ source_dataset_id: newSourceDatasetId })
      .eq('id', transformPathId);
    if (updErr) {
      return NextResponse.json({ error: 'repoint_failed', message: updErr.message }, { status: 500 });
    }

    const widgets = Array.isArray(tp.widget_snapshot) ? tp.widget_snapshot : [];
    try {
      const result = await applyTransformPath({
        workspaceId: ctx.workspaceId,
        appliedBy: ctx.userId,
        transformPathId,
        widgets,
      });
      return NextResponse.json(result);
    } catch (err: any) {
      const message = err?.message ?? 'Re-apply failed';
      const pgCode = err?.code as string | undefined;
      return NextResponse.json({ error: 'reapply_failed', message, pgCode }, { status: pgCode ? 422 : 400 });
    }
  });
}
