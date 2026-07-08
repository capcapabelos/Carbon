// app/api/dataspace/catalogs/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — editar un Catalog (rename y/o descripción).
//   PATCH { name?: string, comment?: string | null } → 200 { id, name, comment }
// Al menos uno de los dos debe venir en el body. name se valida contra
// UNIQUE (workspace_id, name) — 409 name_in_use en colisión (23505).
// La RLS de W0 (workspace_id IN user_workspace_ids()) hace cumplir la
// tenencia; el .eq('workspace_id', ...) explícito da 404 en vez de un
// update silencioso a 0 filas.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const MAX_LEN = 2000;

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
    .from('catalogs')
    .update(patch)
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, name, comment')
    .maybeSingle();

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'name_in_use', message: `Catalog "${(patch as any).name}" ya existe en este workspace` }, { status: 409 });
    }
    return NextResponse.json({ error: 'catalog_update_failed', message: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(data);
}
