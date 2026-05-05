import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';

const NO_CACHE = { 'Cache-Control': 'no-store' };

// GET /api/graphs/saved-views?graphId=<uuid>
export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const graphId = req.nextUrl.searchParams.get('graphId');
  if (!graphId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'graphId is required' },
      { status: 400, headers: NO_CACHE },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('graph_saved_views')
    .select('id, name, result_meta, created_at, updated_at')
    .eq('user_id', ctx.userId)
    .eq('graph_id', graphId)
    .order('updated_at', { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: 'db_error', message: error.message },
      { status: 500, headers: NO_CACHE },
    );
  }

  return NextResponse.json({ views: data ?? [] }, { headers: NO_CACHE });
}

// POST /api/graphs/saved-views
export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const body = await req.json();
  const { graphId, name, ir, resultMeta } = body;

  if (!graphId || !ir) {
    return NextResponse.json(
      { error: 'bad_request', message: 'graphId and ir are required' },
      { status: 400, headers: NO_CACHE },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('graph_saved_views')
    .insert({
      user_id: ctx.userId,
      graph_id: graphId,
      name: name || 'Untitled View',
      ir,
      result_meta: resultMeta || {},
    })
    .select('id, name, created_at')
    .single();

  if (error) {
    return NextResponse.json(
      { error: 'db_error', message: error.message },
      { status: 500, headers: NO_CACHE },
    );
  }

  return NextResponse.json({ view: data }, { status: 201, headers: NO_CACHE });
}
