// app/api/graphs/explorer/search/route.ts
/**
 * GET /api/graphs/explorer/search
 *   ?datasetId=...&column=...&value=...&label=...
 *   &idColumns=[...]&properties=[...]&limit=20
 *
 * Faceted search: queries dataset_rows for a specific column value
 * in a specific dataset. Returns nodes with display text.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission, requireDataset } from '@/lib/graphs/auth';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { readDatasetPage } from '@/lib/lakehouse/read-client';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID, RESERVED_CREATED_AT } from '@/lib/types/iceberg-types';

const NO_CACHE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const datasetId = sp.get('datasetId');
  const column = sp.get('column');
  const searchValue = sp.get('value');
  const label = sp.get('label');
  const limitParam = parseInt(sp.get('limit') ?? '', 10);
  const limit = Math.min(Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 20, 50);

  let idColumns: string[] = [];
  let properties: Array<{ name: string; column: string; dataType: string; isId: boolean }> = [];
  try { idColumns = JSON.parse(sp.get('idColumns') ?? '[]'); } catch {}
  try { properties = JSON.parse(sp.get('properties') ?? '[]'); } catch {}

  if (!datasetId || !label) {
    return NextResponse.json({ results: [] }, { headers: NO_CACHE });
  }

  // Critical: this route reads dataset_rows. Without validating dataset
  // ownership any authenticated user could read any other user's data
  // by guessing the datasetId.
  const owned = await requireDataset(ctx.userId, datasetId);
  if (!owned.ok) return owned.response;

  // Query dataset_rows — optionally filtered by column ILIKE
  let query = supabaseRLS
    .from('dataset_rows')
    .select('row_index, data')
    .eq('dataset_id', datasetId)
    .order('row_index', { ascending: true })
    .limit(limit);

  if (column && searchValue) {
    query = query.ilike(`data->>` + column, `%${searchValue}%`);
  }

  const __src = await resolveDatasetRowSource('graph.explorer.search', datasetId, {
    workspaceId: ctx.workspaceId,
  });
  const { data: rows, error } = await __src.run<{
    data: Array<{ row_index: number; data: Record<string, unknown> }> | null;
    error: { message: string } | null;
  }>({
    postgres: async () => {
      const { data, error: pgErr } = await query;
      return { data, error: pgErr };
    },
    // Fase 4 Iceberg executor (dormant at mode=off). Keyset scan ordered by
    // __row_index from the start, with the column substring pushed as a `contains`
    // filter (refined post-scan on ml-runner — no ILIKE pushdown). Graph
    // keys/properties are scalar, so no decode needed (schema: []).
    iceberg: async () => {
      const res = await readDatasetPage(datasetId, {
        schema: [],
        afterRowIndex: -1,
        limit,
        includeIdentity: true,
        filters:
          column && searchValue
            ? [{ column, op: 'contains', value: searchValue }]
            : undefined,
      });
      return {
        data: res.rows.map((r) => {
          const d: Record<string, unknown> = { ...r };
          const row_index = Number(d[RESERVED_ROW_INDEX]);
          delete d[RESERVED_ROW_INDEX];
          delete d[RESERVED_ROW_ID];
          delete d[RESERVED_CREATED_AT];
          return { row_index, data: d };
        }),
        error: null,
      };
    },
  });

  if (error || !rows) {
    return NextResponse.json({ results: [] }, { headers: NO_CACHE });
  }

  const results = rows.map((row) => {
    const data = (row.data ?? {}) as Record<string, unknown>;

    // Build node ID
    let nodeId: string;
    if (idColumns.length > 0) {
      const parts = idColumns.map((col: string) => String(data[col] ?? ''));
      nodeId = `${label}:${parts.join(':')}`;
    } else {
      nodeId = `${label}:row:${row.row_index}`;
    }

    // Map schema properties
    const props: Record<string, unknown> = {};
    for (const p of properties) {
      const col = p.column ?? p.name;
      if (col in data) props[p.name] = data[col];
    }

    const display = String(
      props.name ?? props.nombre ?? props.title ??
      props.display_name ?? (column ? data[column] : undefined) ?? Object.values(props)[0] ?? nodeId,
    );

    return {
      id: nodeId,
      label,
      datasetId,
      properties: props,
      display,
    };
  });

  return NextResponse.json({ results }, { headers: NO_CACHE });
}
