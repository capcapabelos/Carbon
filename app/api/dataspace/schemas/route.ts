// app/api/dataspace/schemas/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — crear Schema dentro de un Catalog. W1.
//   POST { catalogId, name, comment? } → 201 { id, name, comment }
// workspace_id se deriva del catalog (validado contra el ctx). RLS de W0
// protege igualmente.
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
  const catalogId = typeof body?.catalogId === 'string' ? body.catalogId : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const comment = typeof body?.comment === 'string' && body.comment.trim() ? body.comment.trim() : null;

  if (!catalogId) return NextResponse.json({ error: 'bad_request', message: 'catalogId is required' }, { status: 400 });
  if (!name) return NextResponse.json({ error: 'bad_request', message: 'name is required' }, { status: 400 });
  if (name.length > 128) return NextResponse.json({ error: 'bad_request', message: 'name too long (max 128)' }, { status: 400 });

  // El catalog debe existir y ser de este workspace (RLS lo oculta si no;
  // validamos explícito para dar 404 en vez de un error de FK).
  const { data: cat, error: catErr } = await supabaseRLS
    .from('catalogs')
    .select('id, workspace_id')
    .eq('id', catalogId)
    .maybeSingle();
  if (catErr) return NextResponse.json({ error: 'catalog_lookup_failed', message: catErr.message }, { status: 500 });
  if (!cat || (cat as any).workspace_id !== workspaceId) {
    return NextResponse.json({ error: 'catalog_not_found' }, { status: 404 });
  }

  const { data, error } = await supabaseRLS
    .from('schemas')
    .insert({ catalog_id: catalogId, workspace_id: workspaceId, name, comment, created_by: userId })
    .select('id, name, comment')
    .single();

  if (error) {
    const status = error.code === '23505' ? 409 : 500;
    const message = status === 409 ? `Schema "${name}" ya existe en este catalog` : error.message;
    return NextResponse.json({ error: 'schema_create_failed', message }, { status });
  }
  return NextResponse.json(data, { status: 201 });
}
