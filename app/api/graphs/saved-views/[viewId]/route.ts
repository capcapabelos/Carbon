import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';

const NO_CACHE = { 'Cache-Control': 'no-store' };

interface RouteParams { params: Promise<{ viewId: string }> }

// GET /api/graphs/saved-views/[viewId]
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { viewId } = await params;

  const { data, error } = await supabaseAdmin
    .from('graph_saved_views')
    .select('id, name, ir, result_meta, created_at, updated_at')
    .eq('id', viewId)
    .eq('user_id', ctx.userId)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'db_error', message: error.message },
      { status: 500, headers: NO_CACHE },
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: 'not_found', message: 'View not found' },
      { status: 404, headers: NO_CACHE },
    );
  }

  return NextResponse.json({ view: data }, { headers: NO_CACHE });
}

// PATCH /api/graphs/saved-views/[viewId]
export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { viewId } = await params;
  const body = await req.json();

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) updates.name = body.name;
  if (body.ir !== undefined) updates.ir = body.ir;
  if (body.resultMeta !== undefined) updates.result_meta = body.resultMeta;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: 'bad_request', message: 'No fields to update' },
      { status: 400, headers: NO_CACHE },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('graph_saved_views')
    .update(updates)
    .eq('id', viewId)
    .eq('user_id', ctx.userId)
    .select('id, name, updated_at')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'db_error', message: error.message },
      { status: 500, headers: NO_CACHE },
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: 'not_found', message: 'View not found' },
      { status: 404, headers: NO_CACHE },
    );
  }

  return NextResponse.json({ view: data }, { headers: NO_CACHE });
}

// DELETE /api/graphs/saved-views/[viewId]
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { viewId } = await params;

  const { error, count } = await supabaseAdmin
    .from('graph_saved_views')
    .delete()
    .eq('id', viewId)
    .eq('user_id', ctx.userId);

  if (error) {
    return NextResponse.json(
      { error: 'db_error', message: error.message },
      { status: 500, headers: NO_CACHE },
    );
  }

  if (count === 0) {
    return NextResponse.json(
      { error: 'not_found', message: 'View not found' },
      { status: 404, headers: NO_CACHE },
    );
  }

  return NextResponse.json({ deleted: true }, { headers: NO_CACHE });
}
