// app/api/cdc-syncs/route.ts
// ═══════════════════════════════════════════════════════════════════
// CDC syncs — Change Data Capture stream config for a Data Connection
// source. Source-scoped (keyed on credential_id), holds the rich config
// (stream schema, primary keys, throughput/partitions, output dataset +
// location). The streaming engine (replication slot → output stream →
// worker) is a later iteration — these endpoints persist the config and
// power the source's "CDC syncs" tab.
//
//   POST   create a CDC sync
//   GET    ?credentialId=…  list a source's CDC syncs (newest first)
//   DELETE ?id=…            soft-safe delete a CDC sync
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getCDCSyncQueue } from '@/lib/queues/definitions';
import { triggerCdcActivation } from '@/lib/cdc/trigger';
import { sourceHasCdcEngine } from '@/lib/cdc/source-profiles';

const VALID_THROUGHPUT = ['normal', 'very_high'];

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const credentialId = request.nextUrl.searchParams.get('credentialId');
  if (!credentialId) {
    return NextResponse.json({ error: 'credentialId is required' }, { status: 400 });
  }

  const { data, error } = await supabaseRLS
    .from('cdc_syncs')
    .select('id, credential_id, service, table_schema, table_name, sync_resource_id, schema_columns, primary_keys, throughput, partitions, output_dataset_name, output_dataset_file_id, output_folder_path, stream_state, last_error, snapshot_completed, created_at')
    .eq('credential_id', credentialId)
    .eq('state', 'active')
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ syncs: data ?? [] });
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
    credentialId, service,
    tableSchema, tableName, syncResourceId,
    schemaColumns, primaryKeys,
    throughput, partitions,
    outputDatasetName, outputProjectId, outputFolderId, outputFolderPath,
    config,
  } = body;

  if (!credentialId || !tableName?.trim()) {
    return NextResponse.json({ error: 'credentialId and tableName are required' }, { status: 400 });
  }

  const tier = VALID_THROUGHPUT.includes(throughput) ? throughput : 'normal';
  const parts = Number.isFinite(partitions) && partitions > 0 ? Math.floor(partitions) : 1;
  // Default the sync resource id to schema.table when the client doesn't send one.
  const resourceId = (syncResourceId && String(syncResourceId).trim())
    || [tableSchema, tableName].filter(Boolean).join('.');

  const { data: row, error } = await supabaseRLS
    .from('cdc_syncs')
    .insert({
      workspace_id: workspaceId,
      credential_id: credentialId,
      service: service || null,
      table_schema: tableSchema || null,
      table_name: tableName.trim(),
      sync_resource_id: resourceId || null,
      schema_columns: Array.isArray(schemaColumns) ? schemaColumns : [],
      primary_keys: Array.isArray(primaryKeys) ? primaryKeys : [],
      throughput: tier,
      partitions: parts,
      output_dataset_name: outputDatasetName || null,
      output_project_id: outputProjectId || null,
      output_folder_id: outputFolderId || null,
      output_folder_path: outputFolderPath || null,
      config: config && typeof config === 'object' ? config : {},
      created_by: userId,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Auto-activate the engine on save (slot/publication + snapshot → stream).
  // Only for sources with a wired engine (PostgreSQL). SQL Server is UI-first:
  // its config persists and the sync rests at stream_state 'inactive' until the
  // engine is built — activating it would enqueue a Postgres job and fail.
  // Best-effort: a failure here doesn't void the (already-persisted) config —
  // the user can retry from the CDC syncs tab.
  let runId: string | null = null;
  if (sourceHasCdcEngine(service)) {
    try {
      const activation = await triggerCdcActivation(row.id, workspaceId, userId);
      if (activation.ok) runId = activation.runId;
    } catch { /* config saved; activation can be retried */ }
  }

  return NextResponse.json({ sync: row, runId }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  return withRLSContext(() => handleDELETE(request));
}

async function handleDELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  // Soft-archive first (RLS-scoped): it leaves the list immediately and the CDC
  // manager releases the slot's consumer next tick. The teardown job then drops
  // the replication slot on the source (an orphaned slot pins the WAL) and
  // hard-deletes the row. If no worker is running, no slot was ever created, so
  // the archive alone is a complete delete.
  const { error } = await supabaseRLS
    .from('cdc_syncs')
    .update({ state: 'archived', stream_state: 'stopped' })
    .eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  try {
    const queue = getCDCSyncQueue();
    await queue.add('teardown', { op: 'teardown', syncId: id }, { jobId: `cdc-teardown-${id}` });
  } catch { /* slot cleanup deferred; the archived row is already out of the list */ }

  return NextResponse.json({ ok: true });
}
