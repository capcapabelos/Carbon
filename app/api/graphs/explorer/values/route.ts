// app/api/graphs/explorer/values/route.ts
/**
 * GET /api/graphs/explorer/values
 *   ?datasetId=...&column=...&limit=30&q=...
 *
 * Returns distinct values for a column in a dataset.
 * Used by the faceted search to show selectable value options
 * after the user picks a label + property.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission, requireDataset } from '@/lib/graphs/auth';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';

const NO_CACHE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const datasetId = sp.get('datasetId');
  const column = sp.get('column');
  const q = sp.get('q') ?? '';
  const limitParam = parseInt(sp.get('limit') ?? '', 10);
  const limit = Math.min(
    Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 30,
    100,
  );

  if (!datasetId || !column) {
    return NextResponse.json({ values: [] }, { headers: NO_CACHE });
  }

  // Critical: validate dataset ownership — the facade reads the dataset via
  // service-role, so this is the only access guard on a client-supplied id.
  const owned = await requireDataset(ctx.userId, datasetId);
  if (!owned.ok) return owned.response;

  // Distinct-values vía la facade (enchufe del Data Space): agregación faceted de
  // UNA columna, narrowed por el `q` tecleado (substring case-insensitive, empujado
  // a PG como `data->>col ILIKE` en el fallback y al aggregate de ml-runner en
  // Iceberg), top `limit` por count desc. Unifica PG↔Iceberg en una sola forma.
  try {
    const handle = await loadItemForConsumption(
      { datasetId },
      'read',
      { readerId: 'graph.explorer.values', workspaceId: ctx.workspaceId },
      { workspaceId: ctx.workspaceId },
    );
    const values = await handle.aggregate({ column, contains: q.trim() || undefined, limit });
    return NextResponse.json({ values }, { headers: NO_CACHE });
  } catch {
    return NextResponse.json({ values: [] }, { headers: NO_CACHE });
  }
}
