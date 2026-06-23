// app/api/map/layers/route.ts
// ═══════════════════════════════════════════════════════════════════
// Map layers persistence — the imported object-type layers of a
// workspace's globe (see supabase/migrations/20261122_map_layers.sql).
//
// Layers belong to a SAVED map artifact (`mapFileId` = its project_files id).
// The unsaved scratch canvas is in-memory only and never calls this route, so
// every request here is scoped to one saved map. A layer is a SELECTION
// DEFINITION (all-objects, or an explicit object_ids list) — the points
// themselves are resolved live from objects_resolved by the client, never
// snapshotted here.
//
//   GET    /api/map/layers?mapFileId              → that map's layers
//   POST   /api/map/layers                        → upsert one layer (body.mapFileId)
//   DELETE /api/map/layers?mapFileId&objectTypeId → remove one layer
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ── GET — load every layer for one saved map (oldest first) ──
export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // No map id → nothing to load (the scratch canvas never persists). Return
  // empty rather than leaking the workspace's other maps.
  const mapFileId = request.nextUrl.searchParams.get('mapFileId');
  if (!mapFileId) return NextResponse.json({ layers: [] }, { headers: { 'Cache-Control': 'no-store' } });

  const { data, error } = await supabaseRLS
    .from('map_layers')
    .select('*')
    .eq('map_file_id', mapFileId)
    .order('created_at', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // User-specific mutable state — never cache (a stale GET on remount could
  // clobber a fresh write).
  return NextResponse.json({ layers: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
}

// ── POST — upsert one layer (creates on first add, updates on re-import
//    or visibility toggle). Body:
//      { objectTypeId, allObjects, objectIds, visible,
//        typeName, typeColor, typeIcon, objectCount } ──
export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();
    const objectTypeId: string | undefined = body?.objectTypeId;
    if (!objectTypeId) {
      return NextResponse.json({ error: 'objectTypeId is required' }, { status: 400 });
    }
    const mapFileId: string | undefined = body?.mapFileId;
    if (!mapFileId) {
      return NextResponse.json({ error: 'mapFileId is required' }, { status: 400 });
    }

    // Defence in depth: the FK proves the type exists but not that it's in
    // the caller's workspace. RLS scopes this read, so a missing row means
    // the type isn't visible to this user.
    const { data: type, error: typeErr } = await supabaseRLS
      .from('object_types').select('id').eq('id', objectTypeId).maybeSingle();
    if (typeErr) return NextResponse.json({ error: typeErr.message }, { status: 500 });
    if (!type) return NextResponse.json({ error: 'Object type not found' }, { status: 404 });

    const objectIds = Array.isArray(body?.objectIds)
      ? body.objectIds.filter((x: any) => typeof x === 'string')
      : [];

    const payload = {
      workspace_id: workspaceId,
      map_file_id: mapFileId,
      object_type_id: objectTypeId,
      all_objects: body?.allObjects !== false,
      object_ids: objectIds,
      visible: body?.visible !== false,
      type_name: typeof body?.typeName === 'string' ? body.typeName : null,
      type_color: typeof body?.typeColor === 'string' ? body.typeColor : null,
      type_icon: typeof body?.typeIcon === 'string' ? body.typeIcon : null,
      object_count: Number.isFinite(body?.objectCount) ? Math.trunc(body.objectCount) : 0,
      created_by: userId,
    };

    const { data, error } = await supabaseRLS
      .from('map_layers')
      .upsert(payload, { onConflict: 'workspace_id,map_file_id,object_type_id' })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ layer: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Bad request' }, { status: 400 });
  }
}

// ── DELETE — remove one layer from one saved map, by object type ──
export async function DELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const mapFileId = request.nextUrl.searchParams.get('mapFileId');
  const objectTypeId = request.nextUrl.searchParams.get('objectTypeId');
  if (!mapFileId || !objectTypeId) {
    return NextResponse.json({ error: 'mapFileId and objectTypeId are required' }, { status: 400 });
  }

  // RLS scopes the delete to the caller's workspace; (map_file_id, object_type_id)
  // addresses exactly one row within it.
  const { error } = await supabaseRLS
    .from('map_layers').delete().eq('map_file_id', mapFileId).eq('object_type_id', objectTypeId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
