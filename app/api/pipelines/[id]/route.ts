// app/api/pipelines/[id]/route.ts
//
// Pipelines — read / partial update / delete a single pipeline.
//
// GET    /api/pipelines/<id>  → { pipeline }
// PATCH  /api/pipelines/<id>  → updates spec / state / name / description /
//                                kind / compute. Body fields are individually
//                                optional. Returns { pipeline }.
// DELETE /api/pipelines/<id>  → cascades through project_files (the file_id
//                                FK is ON DELETE CASCADE).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deleteDatasetCascade,
  DatasetNotFoundError,
} from '@/lib/datasets/delete-dataset';
import {
  deleteObjectTypeCascade,
  ObjectTypeNotFoundError,
} from '@/lib/model/delete-object-type';

const KINDS = ['batch', 'streaming'] as const;
const COMPUTES = ['standard', 'faster', 'external'] as const;
const STATES = ['active', 'archived'] as const;

const PIPELINE_COLS = 'id, workspace_id, project_id, file_id, name, description, kind, compute, state, spec, created_by, created_at, updated_at';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('pipelines')
      .select(PIPELINE_COLS)
      .eq('id', id)
      .maybeSingle();

    if (error) return NextResponse.json({ error: 'pipeline_lookup_failed', message: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });
    return NextResponse.json({ pipeline: data });
  });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};

    if (body?.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return NextResponse.json({ error: 'name_required' }, { status: 400 });
      if (name.length > 200) return NextResponse.json({ error: 'name_too_long' }, { status: 400 });
      patch.name = name;
    }
    if (body?.description !== undefined) {
      patch.description = body.description === null ? null : String(body.description);
    }
    if (body?.kind !== undefined) {
      if (!KINDS.includes(body.kind)) {
        return NextResponse.json({ error: 'invalid_kind' }, { status: 400 });
      }
      patch.kind = body.kind;
    }
    if (body?.compute !== undefined) {
      if (!COMPUTES.includes(body.compute)) {
        return NextResponse.json({ error: 'invalid_compute' }, { status: 400 });
      }
      patch.compute = body.compute;
    }
    if (body?.state !== undefined) {
      if (!STATES.includes(body.state)) {
        return NextResponse.json({ error: 'invalid_state' }, { status: 400 });
      }
      patch.state = body.state;
    }
    if (body?.spec !== undefined) {
      if (body.spec === null || typeof body.spec !== 'object' || Array.isArray(body.spec)) {
        return NextResponse.json({ error: 'invalid_spec' }, { status: 400 });
      }
      patch.spec = body.spec;
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'no_fields_to_update' }, { status: 400 });
    }

    // When the name changes, the per-folder uniqueness authority is the
    // project_files row (ux_project_files_artifact_path, migration
    // 20261117) — not the pipelines satellite. Update the file row FIRST
    // so a same-folder collision is rejected before we touch the
    // satellite, and so the Files tab name never drifts from the canvas.
    if (typeof patch.name === 'string') {
      const { data: existing, error: lookupErr } = await supabaseRLS
        .from('pipelines')
        .select('file_id')
        .eq('id', id)
        .maybeSingle<{ file_id: string }>();
      if (lookupErr) return NextResponse.json({ error: 'pipeline_update_failed', message: lookupErr.message }, { status: 500 });
      if (!existing) return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });

      const { error: fileErr } = await supabaseRLS
        .from('project_files')
        .update({ name: patch.name })
        .eq('id', existing.file_id);
      if (fileErr) {
        const status = (fileErr as { code?: string }).code === '23505' ? 409 : 500;
        const code = status === 409 ? 'pipeline_name_taken' : 'pipeline_update_failed';
        return NextResponse.json({ error: code, message: fileErr.message }, { status });
      }
    }

    const { data, error } = await supabaseRLS
      .from('pipelines')
      .update(patch)
      .eq('id', id)
      .select(PIPELINE_COLS)
      .maybeSingle();

    if (error) {
      const status = (error as { code?: string }).code === '23505' ? 409 : 500;
      const code = status === 409 ? 'pipeline_name_taken' : 'pipeline_update_failed';
      return NextResponse.json({ error: code, message: error.message }, { status });
    }
    if (!data) return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });

    return NextResponse.json({ pipeline: data });
  });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    // Pull file_id + spec BEFORE delete. The spec lets us cascade the
    // produced datasets / object_types so deleting a pipeline doesn't
    // leave orphan artifacts in the Files tab and the ontology — same
    // story the canvas-side single-node delete uses (see
    // lib/pipelines/cleanup-produced-artifact.ts).
    const { data: existing } = await supabaseRLS
      .from('pipelines')
      .select('file_id, spec')
      .eq('id', id)
      .maybeSingle<{ file_id: string; spec: any }>();

    if (!existing) return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });

    // Iterate pipeline_output nodes and capture every deployed artifact.
    // Iteration is order-insensitive — produced datasets and object_types
    // are independent. We swallow per-artifact NotFoundError because the
    // artifact may have been deleted manually from the Files tab between
    // pipeline deploy and pipeline delete; the goal is "no orphans", not
    // "every produced artifact existed at delete time".
    const cascade = await cascadeProducedArtifacts(existing.spec);

    // Now delete the project_file → pipelines row cascades via FK.
    const { error: fileErr } = await supabaseRLS
      .from('project_files')
      .delete()
      .eq('id', existing.file_id);

    if (fileErr) {
      return NextResponse.json({ error: 'pipeline_delete_failed', message: fileErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      cascadedDatasets: cascade.deletedDatasets,
      cascadedObjectTypes: cascade.deletedObjectTypes,
      cascadeErrors: cascade.errors.length > 0 ? cascade.errors : undefined,
    });
  });
}

interface CascadeSummary {
  deletedDatasets: number;
  deletedObjectTypes: number;
  errors: Array<{ kind: 'dataset' | 'object_type'; id: string; message: string }>;
}

async function cascadeProducedArtifacts(spec: any): Promise<CascadeSummary> {
  const summary: CascadeSummary = { deletedDatasets: 0, deletedObjectTypes: 0, errors: [] };
  const nodes = Array.isArray(spec?.nodes) ? spec.nodes : [];
  for (const node of nodes) {
    const data = node?.data ?? {};
    // Model nodes produce a predictions dataset (model-node-materialiser).
    // Clean it up like any other produced dataset so delete leaves no orphan.
    if (node?.type === 'model') {
      if (typeof data.producedDatasetId === 'string' && data.producedDatasetId) {
        try {
          await deleteDatasetCascade(supabaseRLS, data.producedDatasetId);
          summary.deletedDatasets += 1;
        } catch (err: any) {
          if (!(err instanceof DatasetNotFoundError)) {
            summary.errors.push({ kind: 'dataset', id: data.producedDatasetId, message: err?.message ?? 'unknown' });
          }
        }
      }
      continue;
    }
    if (node?.type !== 'pipeline_output') continue;
    if (data.kind === 'dataset' && typeof data.producedDatasetId === 'string' && data.producedDatasetId) {
      try {
        await deleteDatasetCascade(supabaseRLS, data.producedDatasetId);
        summary.deletedDatasets += 1;
      } catch (err: any) {
        if (err instanceof DatasetNotFoundError) continue;
        summary.errors.push({ kind: 'dataset', id: data.producedDatasetId, message: err?.message ?? 'unknown' });
      }
    } else if (data.kind === 'object_type' && typeof data.producedObjectTypeId === 'string' && data.producedObjectTypeId) {
      try {
        await deleteObjectTypeCascade(supabaseRLS, data.producedObjectTypeId);
        summary.deletedObjectTypes += 1;
      } catch (err: any) {
        if (err instanceof ObjectTypeNotFoundError) continue;
        summary.errors.push({ kind: 'object_type', id: data.producedObjectTypeId, message: err?.message ?? 'unknown' });
      }
    }
  }
  return summary;
}
