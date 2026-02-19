// app/api/model/schema/route.ts
/**
 * Dataset Schema API — v2
 *
 * GET /api/model/schema?datasetId=xxx&userId=yyy
 *
 * Returns column names and inferred types by reading sample rows.
 * v2: Falls back to project_files lookup when dataset not found directly.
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
    // 1. Try to find dataset — multiple strategies
    let dataset: { id: string; name: string; schema: any; service: string } | null = null;
    let resolvedDatasetId = datasetId;

    // Strategy A: Direct lookup in datasets table
    const { data: ds } = await supabaseAdmin
      .from('datasets')
      .select('id, name, schema, service')
      .eq('id', datasetId)
      .single();

    if (ds) {
      dataset = ds;
    }

    // Strategy B: datasetId might be a source_id (e.g., Google Drive file ID)
    if (!dataset) {
      const { data: dsBySrc } = await supabaseAdmin
        .from('datasets')
        .select('id, name, schema, service')
        .eq('source_id', datasetId)
        .limit(1)
        .maybeSingle();

      if (dsBySrc) {
        dataset = dsBySrc;
        resolvedDatasetId = dsBySrc.id;
      }
    }

    // Strategy C: Look up project_files and find the linked dataset
    if (!dataset) {
      const { data: pf } = await supabaseAdmin
        .from('project_files')
        .select('id, name, source_id, metadata, url')
        .eq('id', datasetId)
        .maybeSingle();

      if (pf?.source_id) {
        // Try datasets by source_id from the project_file
        const { data: ds3 } = await supabaseAdmin
          .from('datasets')
          .select('id, name, schema, service')
          .eq('source_id', pf.source_id)
          .limit(1)
          .maybeSingle();

        if (ds3) {
          dataset = ds3;
          resolvedDatasetId = ds3.id;
        }
      }

      // If still no dataset found, use the project_file as a pseudo-dataset
      if (!dataset && pf) {
        dataset = {
          id: pf.id,
          name: pf.name,
          schema: null,
          service: (pf.metadata as any)?.sourceService || (pf.metadata as any)?.service || 'file',
        };
      }
    }

    if (!dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // 2. Get latest transaction
    const { data: latestTx } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id')
      .eq('dataset_id', resolvedDatasetId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // 3. Get sample rows (25) for type inference
    let query = supabaseAdmin
      .from('dataset_rows')
      .select('data')
      .eq('dataset_id', resolvedDatasetId)
      .limit(25);

    if (latestTx) {
      query = query.eq('transaction_id', latestTx.id);
    }

    const { data: sampleRows } = await query;

    if (!sampleRows || sampleRows.length === 0) {
      // Try with the original datasetId (might be stored differently)
      if (resolvedDatasetId !== datasetId) {
        const { data: altRows } = await supabaseAdmin
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', datasetId)
          .limit(25);

        if (altRows && altRows.length > 0) {
          return processRows(altRows, dataset);
        }
      }

      // If dataset has schema metadata, use those
      if (dataset.schema && Array.isArray(dataset.schema)) {
        const columns = dataset.schema.map((cd: any) => ({
          name: cd.name,
          type: cd.type || 'text',
        }));
        return NextResponse.json({ columns, rowCount: 0, source: 'schema' });
      }

      return NextResponse.json({
        error: 'No data rows found in dataset',
        datasetName: dataset.name,
      }, { status: 404 });
    }

    return processRows(sampleRows, dataset, resolvedDatasetId);

  } catch (err: any) {
    console.error('[Schema API] Error:', err);
    return NextResponse.json({ error: err.message || 'Failed to fetch schema' }, { status: 500 });
  }
}

async function processRows(
  sampleRows: { data: any }[],
  dataset: { id: string; name: string; schema: any; service: string },
  datasetId?: string,
) {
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

    let type = inferType(nonNull);
    if (dataset.schema && Array.isArray(dataset.schema)) {
      const colDef = dataset.schema.find((cd: any) => cd.name === key);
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
  let count = sampleRows.length;
  if (datasetId) {
    const res = await supabaseAdmin
      .from('dataset_rows')
      .select('id', { count: 'exact', head: true })
      .eq('dataset_id', datasetId);
    if (res.count) count = res.count;
  }

  return NextResponse.json({
    columns,
    rowCount: count,
    datasetName: dataset.name,
    sourceService: dataset.service,
    source: 'dataset_rows',
  });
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

  const freq: Record<string, number> = {};
  for (const t of types) freq[t] = (freq[t] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
}