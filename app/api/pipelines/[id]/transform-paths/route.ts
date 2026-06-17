// app/api/pipelines/[id]/transform-paths/route.ts
//
// POST /api/pipelines/<id>/transform-paths
//   Body: { sourceDatasetId, rightDatasetId?, name? }
//   →     { transformPath }
//
//   Creates a new transform_path artifact in the given pipeline,
//   pointing at the supplied source dataset. When `rightDatasetId` is
//   present, the artifact is a JOIN (`source_dataset_right` set) and
//   the first PATCH should populate `widget_snapshot` with a JoinSpec.
//   `name` is optional — when omitted, an auto-numbered "Transform
//   path (N)" is generated from the existing transform_paths in the
//   pipeline. Self-joins (left == right) are permitted; the compiler
//   aliases the two sides distinctly.
//
// GET /api/pipelines/<id>/transform-paths
//   →     { transformPaths: [...] }
//
//   Lists every transform_path inside the pipeline, ordered by
//   `updated_at DESC` for canvas hydration.
//
// Auth: 'view' for GET, 'write' for POST. RLS on transform_paths
// enforces workspace tenancy independently.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { nextTransformPathName } from '@/lib/pipelines/transformPaths';

interface PipelineRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
}

interface DatasetRow {
  id: string;
  workspace_id: string;
}

// ──────────────────────────────────────────────────────────── POST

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
    const rightDatasetId = typeof body?.rightDatasetId === 'string'
      ? body.rightDatasetId.trim()
      : '';
    const userName = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!sourceDatasetId) {
      return NextResponse.json({ error: 'sourceDatasetId_required' }, { status: 400 });
    }

    // 1. Authorise pipeline ownership.
    const { data: pipeline, error: pipelineErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id, project_id, file_id')
      .eq('id', pipelineId)
      .maybeSingle<PipelineRow>();
    if (pipelineErr) {
      return NextResponse.json(
        { error: 'pipeline_lookup_failed', message: pipelineErr.message },
        { status: 500 },
      );
    }
    if (!pipeline)                              return NextResponse.json({ error: 'pipeline_not_found' },        { status: 404 });
    if (pipeline.workspace_id !== ctx.workspaceId) return NextResponse.json({ error: 'pipeline_not_in_workspace' }, { status: 403 });

    // 2. Authorise source dataset ownership. Loads both sides in a
    //    single query when a join is being created — keeps the
    //    round-trip count the same.
    const datasetIds = rightDatasetId && rightDatasetId !== sourceDatasetId
      ? [sourceDatasetId, rightDatasetId]
      : [sourceDatasetId];
    const { data: datasetRows, error: srcErr } = await supabaseRLS
      .from('datasets')
      .select('id, workspace_id')
      .in('id', datasetIds);
    if (srcErr) {
      return NextResponse.json(
        { error: 'dataset_lookup_failed', message: srcErr.message },
        { status: 500 },
      );
    }
    const datasets = (datasetRows ?? []) as DatasetRow[];
    const src = datasets.find((d) => d.id === sourceDatasetId);
    if (!src)                              return NextResponse.json({ error: 'dataset_not_found' },        { status: 404 });
    if (src.workspace_id !== ctx.workspaceId) return NextResponse.json({ error: 'dataset_not_in_workspace' }, { status: 403 });

    if (rightDatasetId) {
      const rightSrc = rightDatasetId === sourceDatasetId
        ? src
        : datasets.find((d) => d.id === rightDatasetId);
      if (!rightSrc) {
        return NextResponse.json({ error: 'right_dataset_not_found' }, { status: 404 });
      }
      if (rightSrc.workspace_id !== ctx.workspaceId) {
        return NextResponse.json({ error: 'right_dataset_not_in_workspace' }, { status: 403 });
      }

      // Idempotency for joins: a join is uniquely identified by the
      // tuple (pipeline_id, source_dataset_id, source_dataset_right).
      // If one already exists, return it instead of creating a new
      // row — that way `Join → Start` from the canvas prompt doesn't
      // pile up duplicate artifacts when the user comes back to the
      // same dataset pair, and Apply iterates on the same row no
      // matter how the editor was opened.
      // Single-source transforms intentionally skip this dedup —
      // a user can stack multiple distinct transforms from the
      // same dataset, but joins have a single canonical entry
      // per pair.
      const { data: existingJoin, error: existingJoinErr } = await supabaseRLS
        .from('transform_paths')
        .select('*')
        .eq('pipeline_id', pipelineId)
        .eq('source_dataset_id', sourceDatasetId)
        .eq('source_dataset_right', rightDatasetId)
        .maybeSingle();
      if (existingJoinErr) {
        return NextResponse.json(
          { error: 'existing_join_lookup_failed', message: existingJoinErr.message },
          { status: 500 },
        );
      }
      if (existingJoin) {
        return NextResponse.json({ transformPath: existingJoin }, { status: 200 });
      }
    }

    // 3. Resolve the auto-numbered name when the caller didn't pass one.
    let name = userName;
    if (!name) {
      const { data: existing, error: existingErr } = await supabaseRLS
        .from('transform_paths')
        .select('name')
        .eq('pipeline_id', pipelineId);
      if (existingErr) {
        return NextResponse.json(
          { error: 'name_lookup_failed', message: existingErr.message },
          { status: 500 },
        );
      }
      name = nextTransformPathName((existing ?? []).map((r) => r.name as string));
    }

    // 4. Files-tab citizenship — project_files row first, then the
    //    transform_paths satellite. Two inserts; if the satellite
    //    fails we leak a project_files row, which is the same risk
    //    the existing pipelines/datasets create flow runs (acceptable
    //    for v1; can be tightened with an RPC if needed).
    const { data: file, error: fileErr } = await supabaseRLS
      .from('project_files')
      .insert({
        project_id:  pipeline.project_id,
        workspace_id: pipeline.workspace_id,
        created_by:  ctx.userId,
        parent_id:   pipeline.file_id, // nest under the pipeline file
        name,
        type:        'transform_path',
        source_id:   '',
        metadata: {
          intermediate: true,
          service: 'transform_path',
          pipeline_id: pipelineId,
          source_dataset_id: sourceDatasetId,
          ...(rightDatasetId ? { source_dataset_right: rightDatasetId } : {}),
        },
      })
      .select('id')
      .single<{ id: string }>();
    if (fileErr || !file) {
      return NextResponse.json(
        { error: 'file_insert_failed', message: fileErr?.message ?? 'unknown' },
        { status: 500 },
      );
    }

    const { data: tp, error: tpErr } = await supabaseRLS
      .from('transform_paths')
      .insert({
        workspace_id:         pipeline.workspace_id,
        project_id:           pipeline.project_id,
        file_id:              file.id,
        pipeline_id:          pipelineId,
        source_dataset_id:    sourceDatasetId,
        source_dataset_right: rightDatasetId || null,
        name,
        widget_snapshot:      [],
        status:               'pending',
        created_by:           ctx.userId,
      })
      .select('*')
      .single();
    if (tpErr || !tp) {
      // Best-effort cleanup of the orphan project_files row.
      await supabaseRLS.from('project_files').delete().eq('id', file.id);

      // Concurrent race: another POST won the create between our
      // lookup (above) and our insert. The UNIQUE partial index on
      // (pipeline_id, source_dataset_id, source_dataset_right) WHERE
      // source_dataset_right IS NOT NULL hands the loser Postgres
      // error 23505. To keep the endpoint idempotent we re-fetch the
      // winning row and return it — same shape the user would have
      // seen if their request had arrived first.
      const pgCode = (tpErr as { code?: string } | null)?.code;
      if (rightDatasetId && pgCode === '23505') {
        const { data: winner, error: winnerErr } = await supabaseRLS
          .from('transform_paths')
          .select('*')
          .eq('pipeline_id', pipelineId)
          .eq('source_dataset_id', sourceDatasetId)
          .eq('source_dataset_right', rightDatasetId)
          .maybeSingle();
        if (winner) {
          return NextResponse.json({ transformPath: winner }, { status: 200 });
        }
        // Should never happen — the constraint guarantees a winner —
        // but fall through to a clear 500 so an operator can dig in
        // if the constraint somehow regressed.
        return NextResponse.json(
          { error: 'race_resolution_failed', message: winnerErr?.message ?? 'unique violation but no winning row' },
          { status: 500 },
        );
      }

      return NextResponse.json(
        { error: 'transform_path_insert_failed', message: tpErr?.message ?? 'unknown' },
        { status: 500 },
      );
    }

    return NextResponse.json({ transformPath: tp }, { status: 201 });
  });
}

// ──────────────────────────────────────────────────────────── GET

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'pipeline_id_required' }, { status: 400 });
    }

    const { data, error } = await supabaseRLS
      .from('transform_paths')
      .select('*')
      .eq('pipeline_id', pipelineId)
      .order('updated_at', { ascending: false });

    if (error) {
      return NextResponse.json(
        { error: 'list_failed', message: error.message },
        { status: 500 },
      );
    }
    return NextResponse.json({ transformPaths: data ?? [] });
  });
}
