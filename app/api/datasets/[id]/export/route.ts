// app/api/datasets/[id]/export/route.ts
//
// GET /api/datasets/{id}/export
//   → text/csv attachment of the dataset's latest-transaction rows.
//
// Auth: Clerk session via requirePermission('view'). The `datasets` row is
// read RLS-scoped (tenancy); the `dataset_rows` are then read via
// supabaseAdmin — tenancy is already enforced by the parent-dataset
// visibility check above, the same split /api/model/schema uses. Column
// order follows `datasets.schema` when present, else the union of row keys.
// Buffered via papaparse (RFC-4180 quoting) — fine for the dataset scale
// here; revisit with a ReadableStream if row counts explode.

import { NextRequest, NextResponse } from 'next/server';
import Papa from 'papaparse';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

export const runtime = 'nodejs';

function safeFileName(name: string): string {
  const base = (name || 'dataset').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'dataset';
  return `${base}.csv`;
}

// Flatten a cell for CSV: null/undefined → '', objects/arrays → JSON,
// everything else → String(). Papa handles quoting/escaping from there.
function normalizeCell(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id: datasetId } = await params;

  // Dataset metadata (RLS-scoped) — the filename + authoritative column order.
  const { data: dataset, error: dsErr } = await supabaseRLS
    .from('datasets')
    .select('id, name, display_name, schema')
    .eq('id', datasetId)
    .maybeSingle<{ id: string; name: string | null; display_name: string | null; schema: unknown }>();

  if (dsErr) {
    return NextResponse.json({ error: 'dataset_lookup_failed', message: dsErr.message }, { status: 500 });
  }
  if (!dataset) {
    return NextResponse.json({ error: 'dataset_not_found' }, { status: 404 });
  }

  // Latest transaction = current snapshot (mirrors /api/model/schema).
  const { data: latestTx } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id')
    .eq('dataset_id', datasetId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();

  let rowsQuery = supabaseAdmin
    .from('dataset_rows')
    .select('data')
    .eq('dataset_id', datasetId)
    .order('row_index', { ascending: true });
  if (latestTx) rowsQuery = rowsQuery.eq('transaction_id', latestTx.id);

  const __src = await resolveDatasetRowSource('datasets.export.legacy', datasetId, { workspaceId: null });
  const { data: rows, error: rowsErr } = await __src.run({ postgres: () => rowsQuery });
  if (rowsErr) {
    return NextResponse.json({ error: 'rows_read_failed', message: rowsErr.message }, { status: 500 });
  }

  const dataRows = (rows ?? []).map((r) => (r.data ?? {}) as Record<string, unknown>);

  // Column order: prefer datasets.schema; else the union of row keys in
  // first-seen order. Either way, append any data key the header missed so
  // no column is silently dropped.
  const schemaArr = Array.isArray(dataset.schema) ? (dataset.schema as Array<{ name?: unknown }>) : null;
  const columns: string[] = schemaArr
    ? schemaArr.map((c) => c?.name).filter((n): n is string => typeof n === 'string' && n.length > 0)
    : [];
  const known = new Set(columns);
  for (const row of dataRows) {
    for (const k of Object.keys(row)) {
      if (!known.has(k)) { known.add(k); columns.push(k); }
    }
  }

  const csv = Papa.unparse(
    { fields: columns, data: dataRows.map((row) => columns.map((c) => normalizeCell(row[c]))) },
    { quotes: true, newline: '\r\n' },
  );

  // Prepend a UTF-8 BOM (U+FEFF) so Excel opens non-ASCII content correctly.
  const body = String.fromCharCode(0xFEFF) + csv;
  const filename = safeFileName(dataset.display_name ?? dataset.name ?? 'dataset');

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
