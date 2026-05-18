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

    // Look up file_id BEFORE delete so we can cascade through project_files.
    const { data: existing } = await supabaseRLS
      .from('pipelines')
      .select('file_id')
      .eq('id', id)
      .maybeSingle<{ file_id: string }>();

    if (!existing) return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });

    // Deleting the file_id row cascades to pipelines via the FK ON DELETE
    // CASCADE — keeps audit invariants consistent with the satellite shape.
    const { error: fileErr } = await supabaseRLS
      .from('project_files')
      .delete()
      .eq('id', existing.file_id);

    if (fileErr) {
      return NextResponse.json({ error: 'pipeline_delete_failed', message: fileErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  });
}
