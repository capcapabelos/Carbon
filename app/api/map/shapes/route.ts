// app/api/map/shapes/route.ts
// ═══════════════════════════════════════════════════════════════════
// Drawn-shape persistence — the polygons / lassos / rectangles / circles /
// lines / points a user draws on the workspace globe
// (see supabase/migrations/20261123_map_shapes.sql).
//
// A workspace has one implicit map; shapes are stored flat, one row per
// drawn shape, as a GeoJSON geometry + kind. Unlike map_layers there's no
// per-type uniqueness — every commit is its own row, so POST inserts and
// DELETE removes by id.
//
//   GET    /api/map/shapes        → every shape for the workspace
//   POST   /api/map/shapes        → insert one shape
//   DELETE /api/map/shapes?id=…   → remove one shape
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const KINDS = new Set(['polygon', 'lasso', 'rectangle', 'circle', 'line', 'point']);
const GEOM_TYPES = new Set(['Polygon', 'LineString', 'Point']);

// ── GET — load every shape for the workspace (oldest first) ──
export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { data, error } = await supabaseRLS
    .from('map_shapes')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // User-specific mutable state — never cache (a stale GET on remount could
  // clobber a fresh write).
  return NextResponse.json({ shapes: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
}

// ── POST — insert one shape. Body: { kind, geometry, meta?, name?, color? } ──
export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();

    const kind: string = body?.kind;
    if (!KINDS.has(kind)) {
      return NextResponse.json({ error: 'Invalid shape kind' }, { status: 400 });
    }

    const geometry = body?.geometry;
    if (!geometry || typeof geometry !== 'object' || !GEOM_TYPES.has(geometry.type) || !Array.isArray(geometry.coordinates)) {
      return NextResponse.json({ error: 'Invalid GeoJSON geometry' }, { status: 400 });
    }

    const payload = {
      workspace_id: workspaceId,
      kind,
      geometry,
      meta: body?.meta && typeof body.meta === 'object' ? body.meta : {},
      name: typeof body?.name === 'string' ? body.name : null,
      color: typeof body?.color === 'string' ? body.color : null,
      created_by: userId,
    };

    const { data, error } = await supabaseRLS
      .from('map_shapes')
      .insert(payload)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ shape: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Bad request' }, { status: 400 });
  }
}

// ── PATCH — update one shape's geometry / meta (e.g. after a Transform) ──
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const body = await request.json();
    const id: string | undefined = body?.id;
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

    const update: Record<string, any> = {};
    const geometry = body?.geometry;
    if (geometry && typeof geometry === 'object') {
      if (!GEOM_TYPES.has(geometry.type) || !Array.isArray(geometry.coordinates)) {
        return NextResponse.json({ error: 'Invalid GeoJSON geometry' }, { status: 400 });
      }
      update.geometry = geometry;
    }
    if (body?.meta && typeof body.meta === 'object') update.meta = body.meta;
    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const { data, error } = await supabaseRLS
      .from('map_shapes')
      .update(update)
      .eq('id', id)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ shape: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Bad request' }, { status: 400 });
  }
}

// ── DELETE — remove one shape by id ──
export async function DELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }

  // RLS scopes the delete to the caller's workspace; id addresses one row.
  const { error } = await supabaseRLS.from('map_shapes').delete().eq('id', id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
