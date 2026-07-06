// app/api/dataspace/catalogs/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — editar la descripción (comment) de un Catalog.
//   PATCH { comment: string | null } → 200 { id, name, comment }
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
  if (!Object.prototype.hasOwnProperty.call(body, 'comment')) {
    return NextResponse.json({ error: 'bad_request', message: 'comment is required (use null to clear)' }, { status: 400 });
  }
  const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;
  if (comment && comment.length > MAX_LEN) {
    return NextResponse.json({ error: 'bad_request', message: `comment too long (max ${MAX_LEN})` }, { status: 400 });
  }

  const { data, error } = await supabaseRLS
    .from('catalogs')
    .update({ comment })
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, name, comment')
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'catalog_update_failed', message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(data);
}
