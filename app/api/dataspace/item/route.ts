// app/api/dataspace/item/route.ts
// ═══════════════════════════════════════════════════════════════════
// Data Space — descriptor de un item (vía la facade) + historial (ledger).
//   GET ?datasetId=X → { descriptor, history }
// PRIMER consumidor real de loadItemForConsumption: schemaOnly() da el
// descriptor auto-descrito (schema/PK, freshness, gobernanza, puntero).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const datasetId = new URL(request.url).searchParams.get('datasetId');
  if (!datasetId) return NextResponse.json({ error: 'datasetId requerido' }, { status: 400 });

  // Gate de acceso: RLS devuelve la fila solo si es visible para el workspace.
  const { data: exists } = await supabaseRLS
    .from('datasets')
    .select('id')
    .eq('id', datasetId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!exists) return NextResponse.json({ error: 'no encontrado' }, { status: 404 });

  let descriptor;
  try {
    const handle = await loadItemForConsumption(
      { datasetId },
      'read',
      { readerId: 'dataspace.preview', workspaceId },
      { workspaceId },
    );
    descriptor = handle.schemaOnly();
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'facade error' }, { status: 500 });
  }

  // Historial = ledger dataset_transactions (verificado ya el acceso al workspace).
  const { data: history } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, type, status, row_count, size_bytes, created_at, committed_at, metadata')
    .eq('dataset_id', datasetId)
    .order('created_at', { ascending: false })
    .limit(20);

  return NextResponse.json({ descriptor, history: history ?? [] });
}
