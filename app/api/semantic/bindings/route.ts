// app/api/semantic/bindings/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — LA ARISTA QUE IMPORTA: concepto → asset del Warehouse.
//   POST { termId, datasetId, columnName? } → 201 AssetBinding
//
// Sin bindings el glosario es un diccionario; con ellos es una capa semántica:
// es lo que le permite a un agente saber que `main.ventas.ord_hdr_v2.amt_net`
// ES «Importe neto», con su definición, sus sinónimos y su dueño.
//
// `columnName` null = el binding es a la tabla entera.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { PROJECTION_COLUMNS, toBinding } from '@/lib/semantic/rows';

const SELECT = `id, term_id, dataset_id, column_name, created_by, created_at, ${PROJECTION_COLUMNS}`;

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* validación abajo */ }

  const termId = typeof body?.termId === 'string' ? body.termId : '';
  const datasetId = typeof body?.datasetId === 'string' ? body.datasetId : '';
  if (!termId || !datasetId) {
    return NextResponse.json({ error: 'bad_request', message: 'termId y datasetId son obligatorios' }, { status: 400 });
  }

  const columnName = typeof body?.columnName === 'string' && body.columnName.trim() ? body.columnName.trim() : null;

  // Los dos extremos, visibles bajo RLS. El dataset se lee además para
  // devolver el binding ya denormalizado (nombre + posición de catálogo), que
  // es lo que pinta el panel de detalle.
  const [{ data: term, error: termError }, { data: dataset, error: datasetError }] = await Promise.all([
    supabaseRLS.from('semantic_terms').select('id').eq('id', termId).maybeSingle(),
    supabaseRLS.from('datasets')
      .select('id, name, schemas:schema_id ( name, catalogs:catalog_id ( name ) )')
      .eq('id', datasetId).maybeSingle(),
  ]);

  if (termError || datasetError) {
    return NextResponse.json(
      { error: 'binding_create_failed', message: (termError ?? datasetError)!.message },
      { status: 500 },
    );
  }
  if (!term) return NextResponse.json({ error: 'not_found', message: 'Término no encontrado' }, { status: 404 });
  if (!dataset) return NextResponse.json({ error: 'not_found', message: 'Asset del Warehouse no encontrado' }, { status: 404 });

  const { data, error } = await supabaseRLS
    .from('semantic_bindings')
    .insert({
      workspace_id: workspaceId,
      term_id: termId,
      dataset_id: datasetId,
      column_name: columnName,
      created_by: userId,
    })
    .select(SELECT)
    .single();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      {
        error: conflict ? 'binding_exists' : 'binding_create_failed',
        message: conflict ? 'Ese término ya está atado a ese asset' : error.message,
      },
      { status: conflict ? 409 : 500 },
    );
  }

  const sch: any = Array.isArray((dataset as any).schemas) ? (dataset as any).schemas[0] : (dataset as any).schemas;
  const cat: any = Array.isArray(sch?.catalogs) ? sch.catalogs[0] : sch?.catalogs;

  return NextResponse.json(
    toBinding(data, { name: (dataset as any).name, schema: sch?.name ?? null, catalog: cat?.name ?? null }),
    { status: 201 },
  );
}
