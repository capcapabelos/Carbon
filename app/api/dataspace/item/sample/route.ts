// app/api/dataspace/item/sample/route.ts
// ═══════════════════════════════════════════════════════════════════
// Data Space — sample data de un item (bytes de R2/Iceberg vía la facade).
//   GET ?datasetId=X&limit=N → { rows, source, schema, nextCursor }
// handle.read() enruta a Iceberg (o PG fallback) según la frescura.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const url = new URL(request.url);
  const datasetId = url.searchParams.get('datasetId');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50), 1), 200);
  if (!datasetId) return NextResponse.json({ error: 'datasetId requerido' }, { status: 400 });

  const { data: exists } = await supabaseRLS
    .from('datasets')
    .select('id')
    .eq('id', datasetId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (!exists) return NextResponse.json({ error: 'no encontrado' }, { status: 404 });

  try {
    const handle = await loadItemForConsumption(
      { datasetId },
      'read',
      { readerId: 'dataspace.preview', workspaceId },
      { workspaceId },
    );
    const page = await handle.read({ limit });
    return NextResponse.json({
      rows: page.rows,
      nextCursor: page.nextCursor,
      source: handle.freshness.source,
      schema: handle.schema,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'facade error', rows: [] }, { status: 500 });
  }
}
