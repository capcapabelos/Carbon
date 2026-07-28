// app/api/pipelines/route.ts
//
// Pipelines — list + create.
//
// GET  /api/pipelines?state=active|archived&limit=100
//   → { pipelines: PipelineDTO[] }
// POST /api/pipelines
//   body: { projectId, parentId?, name, kind, compute, description?, spec? }
//   → 201 { pipeline, file }
//
// Create flow (mirrors the notebooks paradigm):
//   1. INSERT project_files (Files-tab citizenship, type='pipeline')
//   2. INSERT pipelines (1:1 satellite, FK → project_files)
//   On failure at step 2, the project_files row is rolled back so we
//   never leave a dangling Files entry without its satellite.

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

type PipelineKind = 'batch' | 'streaming';
type PipelineCompute = 'standard' | 'faster' | 'external';
type PipelineState = 'active' | 'archived';

const KINDS: PipelineKind[] = ['batch', 'streaming'];
const COMPUTES: PipelineCompute[] = ['standard', 'faster', 'external'];

interface PipelineDTO {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  name: string;
  description: string | null;
  kind: PipelineKind;
  compute: PipelineCompute;
  state: PipelineState;
  spec: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Pipeline + its first-class artifacts (transform_paths) shipped in
 *  a single payload so the canvas can render them on first paint —
 *  same UX as dataset/source nodes which live in `spec.nodes` and
 *  therefore appear instantly. Adding new artifact types here keeps
 *  the canvas one-roundtrip wide. */
interface PipelineWithArtifactsDTO extends PipelineDTO {
  transformPaths: Record<string, unknown>[];
}

const PIPELINE_COLS = 'id, workspace_id, project_id, file_id, name, description, kind, compute, state, spec, created_by, created_at, updated_at';

// ============================================================================
// GET — list pipelines for the active workspace
// ============================================================================

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const sp = request.nextUrl.searchParams;
    const stateParam = sp.get('state');
    const limitParam = sp.get('limit');

    const state: PipelineState | null =
      stateParam === 'active' || stateParam === 'archived' ? stateParam : null;
    const limit = limitParam
      ? Math.min(Math.max(Number(limitParam), 1), 500)
      : 200;

    let q = supabaseRLS
      .from('pipelines')
      .select(PIPELINE_COLS)
      .eq('workspace_id', ctx.workspaceId);
    if (state) q = q.eq('state', state);

    const { data, error } = await q
      .order('updated_at', { ascending: false })
      .limit(limit)
      .returns<PipelineDTO[]>();

    if (error) {
      return NextResponse.json(
        { error: 'pipeline_list_failed', message: error.message },
        { status: 500 },
      );
    }

    const allPipelines = data ?? [];

    // Hide pipelines whose project_files row was moved to trash. The
    // satellite row survives a soft-trash (only the file row flips
    // trash_status), so the file row is the source of truth for "active".
    let pipelines = allPipelines;
    const fileIds = allPipelines.map((p) => p.file_id).filter(Boolean);
    if (fileIds.length > 0) {
      const { data: trashedRows } = await supabaseRLS
        .from('project_files')
        .select('id')
        .in('id', fileIds)
        .eq('trash_status', 'trashed');
      const trashed = new Set((trashedRows ?? []).map((r: { id: string }) => r.id));
      if (trashed.size > 0) pipelines = allPipelines.filter((p) => !trashed.has(p.file_id));
    }

    const pipelineIds = pipelines.map((p) => p.id);

    // Inline the first-class artifacts (transform_paths) so the
    // canvas can hydrate them on first paint instead of waiting for
    // a second round-trip. Single batched IN-query — same cost as
    // the per-pipeline endpoint already does, just amortised once.
    let transformPathsByPipeline: Record<string, Record<string, unknown>[]> = {};
    if (pipelineIds.length > 0) {
      const { data: tpRows, error: tpErr } = await supabaseRLS
        .from('transform_paths')
        .select('*')
        .in('pipeline_id', pipelineIds);
      if (tpErr) {
        console.warn('[pipelines.list] transform_paths hydrate failed:', tpErr.message);
      } else {
        for (const tp of (tpRows ?? [])) {
          const pid = (tp as { pipeline_id: string }).pipeline_id;
          const list = transformPathsByPipeline[pid] ?? (transformPathsByPipeline[pid] = []);
          list.push(tp as Record<string, unknown>);
        }
      }
    }

    const out: PipelineWithArtifactsDTO[] = pipelines.map((p) => ({
      ...p,
      transformPaths: transformPathsByPipeline[p.id] ?? [],
    }));

    // ETL pipelines aren't `pipelines` rows — they're folders in Project &
    // Files stamped `metadata.etl` (see the ETL-folder paradigm). Surface them
    // alongside so the Pipelines home can list them too. Only when state is
    // 'active' or unfiltered (archived view is pipeline-rows only).
    let etlPipelines: { id: string; projectId: string; name: string; createdAt: string; updatedAt: string }[] = [];
    if (state !== 'archived') {
      const { data: etlRows, error: etlErr } = await supabaseRLS
        .from('project_files')
        .select('id, project_id, name, created_at, updated_at, trash_status')
        .eq('workspace_id', ctx.workspaceId)
        .eq('type', 'folder')
        .eq('metadata->>etl', 'true')
        .order('updated_at', { ascending: false });
      if (etlErr) {
        console.warn('[pipelines.list] etl-folder hydrate failed:', etlErr.message);
      } else {
        // trash_status is NULL for live rows, so filter in JS (a `.neq` would
        // also drop the NULLs).
        etlPipelines = (etlRows ?? [])
          .filter((r: { trash_status: string | null }) => r.trash_status !== 'trashed')
          .map((r: { id: string; project_id: string; name: string; created_at: string; updated_at: string }) => ({
            id: r.id,
            projectId: r.project_id,
            name: r.name,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }));
      }
    }

    return NextResponse.json({ pipelines: out, etlPipelines });
  });
}

// ============================================================================
// POST — create a pipeline (project_files row + pipelines satellite)
// ============================================================================

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
    if (!projectId) {
      return NextResponse.json({ error: 'projectId_required' }, { status: 400 });
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'name_required' }, { status: 400 });
    }
    if (name.length > 200) {
      return NextResponse.json({ error: 'name_too_long' }, { status: 400 });
    }

    const kind = body?.kind;
    if (!KINDS.includes(kind)) {
      return NextResponse.json(
        { error: 'invalid_kind', message: `kind must be one of ${KINDS.join(', ')}` },
        { status: 400 },
      );
    }

    const compute = body?.compute;
    if (!COMPUTES.includes(compute)) {
      return NextResponse.json(
        { error: 'invalid_compute', message: `compute must be one of ${COMPUTES.join(', ')}` },
        { status: 400 },
      );
    }

    const parentId = typeof body?.parentId === 'string' && body.parentId.trim() !== ''
      ? body.parentId.trim()
      : null;
    const description = typeof body?.description === 'string' ? body.description : null;
    const spec = body?.spec && typeof body.spec === 'object' && !Array.isArray(body.spec)
      ? (body.spec as Record<string, unknown>)
      : {};

    const pipelineId = randomUUID();

    const { data: file, error: fileErr } = await supabaseRLS
      .from('project_files')
      .insert({
        project_id: projectId,
        workspace_id: ctx.workspaceId,
        created_by: ctx.userId,
        parent_id: parentId,
        name,
        type: 'pipeline',
        source_id: pipelineId,
        metadata: { pipeline_id: pipelineId, kind, compute },
      })
      .select()
      .single();

    if (fileErr) {
      // Per-folder name uniqueness now lives on project_files
      // (ux_project_files_artifact_path) — a duplicate surfaces here as
      // 23505 rather than on the satellite insert below.
      const status = (fileErr as { code?: string }).code === '23505' ? 409 : 500;
      const code = status === 409 ? 'pipeline_name_taken' : 'project_file_insert_failed';
      return NextResponse.json(
        { error: code, message: fileErr.message },
        { status },
      );
    }

    const { data: pipeline, error: pipelineErr } = await supabaseRLS
      .from('pipelines')
      .insert({
        id: pipelineId,
        workspace_id: ctx.workspaceId,
        project_id: projectId,
        file_id: file.id,
        name,
        description,
        kind,
        compute,
        spec,
        created_by: ctx.userId,
      })
      .select(PIPELINE_COLS)
      .single<PipelineDTO>();

    if (pipelineErr || !pipeline) {
      await supabaseRLS.from('project_files').delete().eq('id', file.id);
      const status = (pipelineErr as { code?: string } | null)?.code === '23505' ? 409 : 500;
      const code = status === 409 ? 'pipeline_name_taken' : 'pipeline_insert_failed';
      return NextResponse.json(
        { error: code, message: pipelineErr?.message ?? 'no row returned' },
        { status },
      );
    }

    return NextResponse.json({ pipeline, file }, { status: 201 });
  });
}
