// app/api/dataspace/favorites/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — favoritos oficiales (catalog/schema/dataset). Persistidos en
// warehouse_favorites (20261244), per-user-per-workspace bajo RLS compuesta
// — reemplaza el localStorage de Project & Files/Object Explorer.
//   GET    → lista los favoritos del caller en este workspace
//   POST   { resourceType, resourceId } → toggle (inserta si no existe,
//            borra si ya existía) → { favorited: boolean }
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const RESOURCE_TYPES = new Set(['catalog', 'schema', 'dataset']);

export async function GET(req: Request) {
  return withRLSContext(() => handleGET(req));
}

async function handleGET(_req: Request) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  const { data, error } = await supabaseRLS
    .from('warehouse_favorites')
    .select('id, resource_type, resource_id, created_at')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: 'favorites_list_failed', message: error.message }, { status: 500 });
  return NextResponse.json({ favorites: data ?? [] });
}

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }
  const resourceType = typeof body?.resourceType === 'string' ? body.resourceType : '';
  const resourceId = typeof body?.resourceId === 'string' ? body.resourceId : '';

  if (!RESOURCE_TYPES.has(resourceType)) {
    return NextResponse.json({ error: 'bad_request', message: 'resourceType must be catalog | schema | dataset' }, { status: 400 });
  }
  if (!resourceId) return NextResponse.json({ error: 'bad_request', message: 'resourceId is required' }, { status: 400 });

  const { data: existing, error: lookupErr } = await supabaseRLS
    .from('warehouse_favorites')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .eq('resource_type', resourceType)
    .eq('resource_id', resourceId)
    .maybeSingle();
  if (lookupErr) return NextResponse.json({ error: 'favorite_lookup_failed', message: lookupErr.message }, { status: 500 });

  if (existing) {
    const { error } = await supabaseRLS.from('warehouse_favorites').delete().eq('id', (existing as any).id);
    if (error) return NextResponse.json({ error: 'favorite_remove_failed', message: error.message }, { status: 500 });
    return NextResponse.json({ favorited: false });
  }

  const { error } = await supabaseRLS
    .from('warehouse_favorites')
    .insert({ workspace_id: workspaceId, user_id: userId, resource_type: resourceType, resource_id: resourceId });
  if (error) return NextResponse.json({ error: 'favorite_add_failed', message: error.message }, { status: 500 });
  return NextResponse.json({ favorited: true });
}
