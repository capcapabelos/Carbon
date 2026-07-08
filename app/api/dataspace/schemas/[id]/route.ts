// app/api/dataspace/schemas/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — leer / editar un Schema.
//   GET   → 200 { id, name, catalog: { id, name } | null }
//   PATCH { comment: string | null } → 200 { id, name, comment }
// Igual que catalogs/[id]: RLS + .eq('workspace_id', ...) explícito.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const MAX_LEN = 2000;

// ── GET: resolve a schema_id → its Warehouse coordinate (catalog.schema).
// Used by breadcrumbs/detail panels that hold a datasets.schema_id and need
// the human `catalog.schema` label without pulling the whole catalog tree.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return withRLSContext(() => handleGET(ctx));
}

async function handleGET({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;
  const { id } = await params;

  const { data, error } = await supabaseRLS
    .from('schemas')
    .select('id, name, catalog_id, catalogs(id, name)')
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'schema_fetch_failed', message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const catRel: any = (data as any).catalogs;
  const cat = Array.isArray(catRel) ? catRel[0] : catRel;
  return NextResponse.json({
    id: (data as any).id,
    name: (data as any).name,
    catalog_id: (data as any).catalog_id,
    catalog: cat ? { id: cat.id, name: cat.name } : null,
  });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return withRLSContext(() => handlePATCH(req, ctx));
}

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;
  const { id } = await params;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }
  const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
  const hasComment = Object.prototype.hasOwnProperty.call(body, 'comment');
  if (!hasName && !hasComment) {
    return NextResponse.json({ error: 'bad_request', message: 'name or comment is required' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  if (hasComment) {
    const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;
    if (comment && comment.length > MAX_LEN) {
      return NextResponse.json({ error: 'bad_request', message: `comment too long (max ${MAX_LEN})` }, { status: 400 });
    }
    patch.comment = comment;
  }
  if (hasName) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'bad_request', message: 'name cannot be empty' }, { status: 400 });
    if (name.length > 128) return NextResponse.json({ error: 'bad_request', message: 'name too long (max 128)' }, { status: 400 });
    patch.name = name;
  }

  const { data, error } = await supabaseRLS
    .from('schemas')
    .update(patch)
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, name, comment')
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'name_in_use', message: `Schema "${(patch as any).name}" ya existe en este catalog` }, { status: 409 });
    }
    return NextResponse.json({ error: 'schema_update_failed', message: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(data);
}
