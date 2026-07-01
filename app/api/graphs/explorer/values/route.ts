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
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission, requireDataset } from '@/lib/graphs/auth';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { aggregateDistinctValues, type DistinctValue } from '@/lib/lakehouse/read-client';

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

  // Critical: validate dataset ownership — this endpoint reads
  // dataset_rows without any other guard.
  const owned = await requireDataset(ctx.userId, datasetId);
  if (!owned.ok) return owned.response;

  // Fetch a sample of rows and extract distinct values for this column
  let query = supabaseRLS
    .from('dataset_rows')
    .select('data')
    .eq('dataset_id', datasetId)
    .order('row_index', { ascending: true })
    .limit(500);

  // If user is typing a filter, narrow the scan
  if (q.trim()) {
    query = query.ilike(`data->>` + column, `%${q.trim()}%`);
  }

  const __src = await resolveDatasetRowSource('graph.explorer.values', datasetId, {
    workspaceId: ctx.workspaceId,
  });
  // run() returns the FINAL distinct-values array for both paths so the two sinks
  // stay shape-compatible: PG samples 500 rows + counts in JS; Iceberg counts
  // globally on ml-runner (Fase 4 executor, dormant at mode=off).
  const { values, error } = await __src.run<{
    values: DistinctValue[] | null;
    error: { message: string } | null;
  }>({
    postgres: async () => {
      const { data: rows, error: pgErr } = await query;
      if (pgErr || !rows) return { values: null, error: pgErr ?? null };

      const seen = new Set<string>();
      const out: DistinctValue[] = [];
      for (const row of rows) {
        const data = (row.data ?? {}) as Record<string, unknown>;
        const raw = data[column];
        if (raw == null) continue;
        const str = String(raw);
        if (seen.has(str)) {
          const existing = out.find((v) => v.value === str);
          if (existing) existing.count++;
          continue;
        }
        seen.add(str);
        out.push({ value: str, count: 1 });
        if (out.length >= limit) break;
      }
      out.sort((a, b) => b.count - a.count);
      return { values: out, error: null };
    },
    // Fase 4 Iceberg executor (dormant at mode=off). Global distinct-values +
    // counts for `column`, narrowed by the typed `q` (case-insensitive substring),
    // top `limit` by count desc.
    iceberg: async () => {
      const values = await aggregateDistinctValues(datasetId, {
        column,
        contains: q.trim() || undefined,
        limit,
      });
      return { values, error: null };
    },
  });

  if (error || !values) {
    return NextResponse.json({ values: [] }, { headers: NO_CACHE });
  }

  return NextResponse.json({ values }, { headers: NO_CACHE });
}
