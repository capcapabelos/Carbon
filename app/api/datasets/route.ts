// app/api/datasets/route.ts
/**
 * Datasets API — Foundry-style dataset management
 *
 * REPLACES: /api/raw_data (which read from data_signals)
 * READS FROM: datasets, dataset_transactions, dataset_rows
 *
 * ENDPOINTS:
 *   GET  /api/datasets?userId=X                          → list all datasets
 *   GET  /api/datasets?userId=X&projectId=Y              → datasets in project
 *   GET  /api/datasets?userId=X&datasetId=Z              → single dataset + metadata
 *   GET  /api/datasets?userId=X&datasetId=Z&rows=true    → dataset + rows (paginated)
 *   GET  /api/datasets?userId=X&credentialId=C           → datasets for a credential
 *   GET  /api/datasets?userId=X&fileId=F                 → dataset by file_id
 *   POST /api/datasets                                   → create dataset + file entry
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  const datasetId = sp.get('datasetId');
  const projectId = sp.get('projectId');
  const credentialId = sp.get('credentialId');
  const service = sp.get('service');
  const fileId = sp.get('fileId');
  const includeRows = sp.get('rows') === 'true';
  const page = parseInt(sp.get('page') || '0', 10);
  const pageSize = Math.min(parseInt(sp.get('pageSize') || '100', 10), 500);

  // ── Single dataset by ID ──
  if (datasetId) {
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('id', datasetId)
      .eq('user_id', userId)
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // Optionally include rows
    let rows: any[] = [];
    let totalRows = 0;
    if (includeRows) {
      const { data: rowData, error: rowErr } = await supabaseAdmin
        .from('dataset_rows')
        .select('row_index, data, created_at')
        .eq('dataset_id', datasetId)
        .order('row_index', { ascending: true })
        .range(page * pageSize, (page + 1) * pageSize - 1);

      if (!rowErr) rows = rowData || [];
      totalRows = dataset.row_count || 0;
    }

    // Latest transaction
    const { data: txns } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id, type, status, row_count, created_at, committed_at')
      .eq('dataset_id', datasetId)
      .order('created_at', { ascending: false })
      .limit(5);

    return NextResponse.json({
      dataset,
      rows: includeRows ? rows : undefined,
      totalRows: includeRows ? totalRows : undefined,
      page: includeRows ? page : undefined,
      pageSize: includeRows ? pageSize : undefined,
      transactions: txns || [],
    });
  }

  // ── Dataset by file_id ──
  if (fileId) {
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('file_id', fileId)
      .eq('user_id', userId)
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found for file' }, { status: 404 });
    }

    return NextResponse.json({ dataset });
  }

  // ── List datasets (with filters) ──
  let query = supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, service, status, row_count, column_count, size_bytes, last_sync_at, schema, created_at, updated_at, file_id, project_id, credential_id')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (projectId) query = query.eq('project_id', projectId);
  if (credentialId) query = query.eq('credential_id', credentialId);
  if (service) query = query.eq('service', service);

  const { data, error } = await query.limit(100);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    datasets: data || [],
    count: data?.length || 0,
  });
}

// ============================================================================
// POST — Create a new dataset (called by sync workers)
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userId, projectId, folderId, credentialId, service, name, displayName, schema,
    } = body;

    if (!userId || !projectId || !folderId || !service || !name) {
      return NextResponse.json({
        error: 'userId, projectId, folderId, service, name required',
      }, { status: 400 });
    }

    // 1. Create project_file entry (type='dataset')
    const { data: file, error: fileErr } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: projectId,
        user_id: userId,
        parent_id: folderId,
        name,
        type: 'dataset',
        source_id: credentialId || '',
        metadata: { service, credential_id: credentialId },
      })
      .select()
      .single();

    if (fileErr) {
      return NextResponse.json({ error: fileErr.message }, { status: 500 });
    }

    // 2. Create dataset row
    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .insert({
        user_id: userId,
        project_id: projectId,
        file_id: file.id,
        credential_id: credentialId || null,
        service,
        name,
        display_name: displayName || name,
        schema: schema || [],
        column_count: schema?.length || 0,
      })
      .select()
      .single();

    if (dsErr) {
      // Rollback file creation
      await supabaseAdmin.from('project_files').delete().eq('id', file.id);
      return NextResponse.json({ error: dsErr.message }, { status: 500 });
    }

    return NextResponse.json({ dataset, file }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}