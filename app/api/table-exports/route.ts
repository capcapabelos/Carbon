// app/api/table-exports/route.ts
// ═══════════════════════════════════════════════════════════════════
// Table export artifact — create endpoint.
//
// Saving an export from the config view creates TWO rows atomically:
//   1. project_files (type='table_export') — Files-tab citizenship, so the
//      export shows up as a first-class artifact in Project & Files at the
//      user-chosen location.
//   2. table_exports (1:1 satellite via file_id) — the full export config
//      (destination, mode, column mappings, batching, …).
//
// If the satellite insert fails, the orphan project_files row is rolled
// back so we never leave a dangling artifact behind.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { buildArtifactRid } from '@/lib/projects/artifactRid';

const VALID_MODES = [
  'mirror',
  'full_no_truncate',
  'full_truncate',
  'incremental',
  'incremental_truncate',
  'incremental_fail_if_not_append',
  'merge',
];

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const fileId = sp.get('fileId');
  const id = sp.get('id');
  const credentialId = sp.get('credentialId');

  // ── List mode: every export for a source + each one's latest run (Build
  //    status) and whether it's on a schedule (Next run). Powers the source
  //    Overview "Table exports" table. ──
  if (credentialId && !fileId && !id) {
    const { data: exports, error: listErr } = await supabaseRLS
      .from('table_exports')
      .select('id, file_id, name, dataset_name, dataset_file_id, destination_schema, destination_table, export_mode, created_at')
      .eq('credential_id', credentialId)
      .order('created_at', { ascending: false });
    if (listErr) return NextResponse.json({ error: listErr.message }, { status: 500 });

    const rows = exports ?? [];
    const exportIds = rows.map((e) => e.id);
    const fileIds = rows.map((e) => e.file_id).filter(Boolean) as string[];

    // Latest run per export (rows newest-first → first seen wins).
    const lastRunByExport: Record<string, any> = {};
    if (exportIds.length) {
      const { data: runs } = await supabaseRLS
        .from('table_export_runs')
        .select('id, export_id, status, rows_exported, error_code, error_message, started_at, finished_at, created_at')
        .in('export_id', exportIds)
        .order('created_at', { ascending: false });
      for (const r of runs ?? []) if (!lastRunByExport[r.export_id]) lastRunByExport[r.export_id] = r;
    }

    // Exports targeted by ANY active schedule (time / update / manual trigger)
    // → "Custom" next run; an export with no schedule → "Manual".
    const scheduledFileIds = new Set<string>();
    if (fileIds.length) {
      const { data: scheds } = await supabaseRLS
        .from('schedules')
        .select('resource_ids')
        .eq('state', 'active');
      for (const s of scheds ?? []) {
        for (const rid of (s.resource_ids ?? [])) if (fileIds.includes(rid)) scheduledFileIds.add(rid);
      }
    }

    const list = rows.map((e) => ({
      ...e,
      lastRun: lastRunByExport[e.id] ?? null,
      nextRun: e.file_id && scheduledFileIds.has(e.file_id) ? 'Custom' : 'Manual',
    }));
    return NextResponse.json({ exports: list });
  }

  if (!fileId && !id) {
    return NextResponse.json({ error: 'fileId or id required' }, { status: 400 });
  }

  let query = supabaseRLS.from('table_exports').select('*');
  query = fileId ? query.eq('file_id', fileId) : query.eq('id', id!);
  const { data, error } = await query.maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Export not found' }, { status: 404 });
  return NextResponse.json({ export: data });
}

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const {
    projectId, folderId, name, description,
    service, credentialId,
    datasetFileId, datasetName,
    destinationSchema, destinationTable,
    exportMode, columnMappings,
    batchingEnabled, batchSize,
    config,
  } = body;

  if (!projectId || !name?.trim() || !destinationTable?.trim()) {
    return NextResponse.json({ error: 'projectId, name and destinationTable are required' }, { status: 400 });
  }

  const mode = VALID_MODES.includes(exportMode) ? exportMode : 'mirror';

  // 1. Project & Files artifact row.
  const { data: file, error: fileErr } = await supabaseRLS
    .from('project_files')
    .insert({
      project_id: projectId,
      workspace_id: workspaceId,
      created_by: userId,
      parent_id: folderId || null,
      name: name.trim(),
      type: 'table_export',
      metadata: {
        service: service || null,
        credentialId: credentialId || null,
        datasetName: datasetName || null,
        destinationSchema: destinationSchema || null,
        destinationTable: destinationTable || null,
        exportMode: mode,
      },
    })
    .select()
    .single();

  if (fileErr) {
    if ((fileErr as any).code === '23505') {
      return NextResponse.json(
        { error: 'name_in_use', message: 'An export with that name already exists at this location.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: fileErr.message }, { status: 500 });
  }

  // RID = the canonical artifact identifier, derived from the file id —
  // `ri.node.main.table-export.<file_id>` (Foundry's ri.<service>.<instance>.
  // <kind>.<locator> transmuted to the Node paradigm). Same shape Project & Files
  // shows for this artifact, so the RID is consistent everywhere.
  const exportRid = buildArtifactRid('table_export', file.id);

  // 2. Satellite config row.
  const { data: exportRow, error: expErr } = await supabaseRLS
    .from('table_exports')
    .insert({
      workspace_id: workspaceId,
      project_id: projectId,
      file_id: file.id,
      name: name.trim(),
      description: description || null,
      export_rid: exportRid,
      service: service || null,
      credential_id: credentialId || null,
      dataset_file_id: datasetFileId || null,
      dataset_name: datasetName || null,
      destination_schema: destinationSchema || null,
      destination_table: destinationTable || null,
      export_mode: mode,
      column_mappings: Array.isArray(columnMappings) ? columnMappings : [],
      batching_enabled: !!batchingEnabled,
      batch_size: batchingEnabled ? (batchSize ?? null) : null,
      config: config && typeof config === 'object' ? config : {},
    })
    .select()
    .single();

  if (expErr) {
    // Roll back the orphan artifact row so no dangling project_files survives.
    await supabaseRLS.from('project_files').delete().eq('id', file.id);
    return NextResponse.json({ error: expErr.message }, { status: 500 });
  }

  return NextResponse.json({ file, export: exportRow, rid: exportRid }, { status: 201 });
}

// ── PUT — update an existing export's CONFIG in place (not its name/location;
//    renames go through the artifact-rename flow). Lets the user change the mode
//    (e.g. switch to Merge), mappings, destination, batching, … and re-save. ──
export async function PUT(request: NextRequest) {
  return withRLSContext(() => handlePUT(request));
}

async function handlePUT(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const {
    id, service, credentialId, datasetFileId, datasetName,
    destinationSchema, destinationTable, exportMode, columnMappings,
    batchingEnabled, batchSize, config,
  } = body;

  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
  if (!destinationTable?.trim()) return NextResponse.json({ error: 'destinationTable is required' }, { status: 400 });

  const mode = VALID_MODES.includes(exportMode) ? exportMode : 'mirror';

  // RLS scopes the update to the caller's workspace — a missing row (null below)
  // means the export isn't visible to this user.
  const { data: exportRow, error: expErr } = await supabaseRLS
    .from('table_exports')
    .update({
      service: service || null,
      credential_id: credentialId || null,
      dataset_file_id: datasetFileId || null,
      dataset_name: datasetName || null,
      destination_schema: destinationSchema || null,
      destination_table: destinationTable.trim(),
      export_mode: mode,
      column_mappings: Array.isArray(columnMappings) ? columnMappings : [],
      batching_enabled: !!batchingEnabled,
      batch_size: batchingEnabled ? (batchSize ?? null) : null,
      config: config && typeof config === 'object' ? config : {},
    })
    .eq('id', id)
    .select()
    .maybeSingle();

  if (expErr) return NextResponse.json({ error: expErr.message }, { status: 500 });
  if (!exportRow) return NextResponse.json({ error: 'Export not found' }, { status: 404 });

  // Keep the project_files mirror's metadata in sync (icon / browse read it).
  if (exportRow.file_id) {
    await supabaseRLS.from('project_files').update({
      metadata: {
        service: service || null,
        credentialId: credentialId || null,
        datasetName: datasetName || null,
        destinationSchema: destinationSchema || null,
        destinationTable: destinationTable.trim(),
        exportMode: mode,
      },
    }).eq('id', exportRow.file_id);
  }

  return NextResponse.json({ export: exportRow });
}
