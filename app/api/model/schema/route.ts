// app/api/model/schema/route.ts
/**
 * Dataset Schema API
 *
 * GET /api/model/schema?datasetId=xxx&userId=yyy
 *
 * Returns column names and inferred types by reading sample rows
 * from dataset_rows. Used by the manual CreateObjectWizard (Step 3).
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const userId = searchParams.get('userId');

  if (!datasetId) {
    return NextResponse.json({ error: 'datasetId required' }, { status: 400 });
  }

  try {
    // 1. Verify dataset exists
    const { data: dataset } = await supabaseAdmin
      .from('datasets')
      .select('id, name, column_defs, source_service')
      .eq('id', datasetId)
      .single();

    if (!dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // 2. Get latest transaction
    const { data: latestTx } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id')
      .eq('dataset_id', datasetId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    // 3. Get sample rows (25) for type inference
    let query = supabaseAdmin
      .from('dataset_rows')
      .select('data')
      .eq('dataset_id', datasetId)
      .limit(25);

    if (latestTx) {
      query = query.eq('transaction_id', latestTx.id);
    }

    const { data: sampleRows } = await query;

    if (!sampleRows || sampleRows.length === 0) {
      // If dataset has column_defs from metadata, use those
      if (dataset.column_defs && Array.isArray(dataset.column_defs)) {
        const columns = dataset.column_defs.map((cd: any) => ({
          name: cd.name,
          type: cd.type || 'text',
        }));
        return NextResponse.json({ columns, rowCount: 0, source: 'column_defs' });
      }

      return NextResponse.json({ error: 'No data rows found in dataset' }, { status: 404 });
    }

    // 4. Infer columns from sample data
    const allKeys = new Set<string>();
    const keyValues: Record<string, any[]> = {};

    for (const row of sampleRows) {
      const data = row.data || {};
      for (const [key, value] of Object.entries(data)) {
        allKeys.add(key);
        if (!keyValues[key]) keyValues[key] = [];
        keyValues[key].push(value);
      }
    }

    const columns = Array.from(allKeys).map(key => {
      const values = keyValues[key] || [];
      const nonNull = values.filter(v => v != null);

      // Use column_defs type if available
      let type = inferType(nonNull);
      if (dataset.column_defs && Array.isArray(dataset.column_defs)) {
        const colDef = dataset.column_defs.find((cd: any) => cd.name === key);
        if (colDef?.type) type = colDef.type;
      }

      return {
        name: key,
        type,
        nullable: values.some(v => v == null),
        sampleValues: nonNull.slice(0, 3),
      };
    });

    // 5. Get total row count
    const { count } = await supabaseAdmin
      .from('dataset_rows')
      .select('id', { count: 'exact', head: true })
      .eq('dataset_id', datasetId);

    return NextResponse.json({
      columns,
      rowCount: count || sampleRows.length,
      datasetName: dataset.name,
      sourceService: dataset.source_service,
      source: 'dataset_rows',
    });

  } catch (err: any) {
    console.error('[Schema API] Error:', err);
    return NextResponse.json({ error: err.message || 'Failed to fetch schema' }, { status: 500 });
  }
}

// ── Type inference from sample values ──

function inferType(values: any[]): string {
  if (values.length === 0) return 'text';

  const types = values.map(v => {
    if (typeof v === 'number') return 'number';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}/.test(v)) return 'date';
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'email';
      if (/^https?:\/\//.test(v)) return 'url';
      if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 15) return 'number';
      return 'text';
    }
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'object') return 'object';
    return 'text';
  });

  // Most common type wins
  const freq: Record<string, number> = {};
  for (const t of types) freq[t] = (freq[t] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
}