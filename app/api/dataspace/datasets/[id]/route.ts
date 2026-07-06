// app/api/dataspace/datasets/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — editar la descripción de un item (dataset / volume /
// unstructured dataset; los 3 viven en `datasets`, distinguidos por
// `service`).
//   PATCH { description: string | null } → 200 { id, description }
// supabaseAdmin + .eq('workspace_id', ...) explícito como gate de
// tenencia (mismo patrón que /api/datasets/[id]/columns).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';

const MAX_LEN = 2000;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;
  const { id } = await params;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }
  if (!Object.prototype.hasOwnProperty.call(body, 'description')) {
    return NextResponse.json({ error: 'bad_request', message: 'description is required (use null to clear)' }, { status: 400 });
  }
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
  if (description && description.length > MAX_LEN) {
    return NextResponse.json({ error: 'bad_request', message: `description too long (max ${MAX_LEN})` }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .update({ description })
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, description')
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'dataset_update_failed', message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(data);
}
