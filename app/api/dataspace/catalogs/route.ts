// app/api/dataspace/catalogs/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — crear Catalog (contenedor top). W1.
//   POST { name, comment? } → 201 { id, name, comment }
// workspace_id + created_by salen del ctx (no del body). La RLS de W0
// (workspace_id IN user_workspace_ids()) hace cumplir la tenencia.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const comment = typeof body?.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;

  if (!name) return NextResponse.json({ error: 'bad_request', message: 'name is required' }, { status: 400 });
  if (name.length > 128) return NextResponse.json({ error: 'bad_request', message: 'name too long (max 128)' }, { status: 400 });

  const { data, error } = await supabaseRLS
    .from('catalogs')
    .insert({ workspace_id: workspaceId, name, comment, created_by: userId })
    .select('id, name, comment')
    .single();

  if (error) {
    const status = error.code === '23505' ? 409 : 500; // unique_violation → ya existe
    const message = status === 409 ? `Catalog "${name}" ya existe` : error.message;
    return NextResponse.json({ error: 'catalog_create_failed', message }, { status });
  }
  return NextResponse.json(data, { status: 201 });
}
