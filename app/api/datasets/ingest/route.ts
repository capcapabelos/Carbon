// app/api/datasets/ingest/route.ts
/**
 * Dataset Ingest API — workers call this to write data into datasets
 *
 * This is the write path for the datasets system. Workers use it to:
 * 1. Open a transaction
 * 2. Write rows in batches
 * 3. Commit the transaction
 *
 * Can also do all three in one call for simple syncs.
 *
 * ENDPOINTS:
 *   POST /api/datasets/ingest
 *     action: 'upsert_rows'  → find-or-create dataset + write rows atomically
 *     action: 'open_txn'     → open a transaction (returns txnId)
 *     action: 'write_rows'   → write rows to an open transaction
 *     action: 'commit_txn'   → commit transaction + update dataset stats
 *     action: 'abort_txn'    → abort transaction
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { ensurePrimaryKey, carryOverPrimaryKey } from '@/lib/schema/detectPrimaryKey';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { writeIcebergNativeSnapshot } from '@/lib/lakehouse/iceberg-native-write';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const body = await request.json();
    const { action } = body;
    // Override any client-supplied userId/workspaceId with the verified
    // session identity. Sub-handlers receive a body whose ids we trust.
    body.userId = ctx.userId;
    body.workspaceId = ctx.workspaceId;

    switch (action) {
      case 'upsert_rows':
        return handleUpsertRows(body);
      case 'open_txn':
        return handleOpenTransaction(body);
      case 'write_rows':
        return handleWriteRows(body);
      case 'commit_txn':
        return handleCommitTransaction(body);
      case 'abort_txn':
        return handleAbortTransaction(body);
      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[Datasets Ingest] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// UPSERT ROWS — atomic find-or-create dataset + snapshot transaction + rows
// This is the main path for polling workers doing full/incremental syncs
// ============================================================================

async function handleUpsertRows(body: any): Promise<NextResponse> {
  const {
    userId, workspaceId, credentialId, service, datasetName, datasetId, projectId, folderId,
    schema, rows, displayName, metadata,
  } = body;

  if (!userId || !service || !datasetName || !rows?.length) {
    return NextResponse.json({
      error: 'userId, service, datasetName, rows[] required',
    }, { status: 400 });
  }

  // 1. Find or create dataset
  let dataset: any;

  // Direct lookup by datasetId (for importing into existing empty datasets)
  if (datasetId) {
    const { data: existing } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('id', datasetId)
      
      .single();

    dataset = existing;
  }

  if (!dataset && credentialId) {
    // Try to find existing dataset by credential + name
    const { data: existing } = await supabaseAdmin
      .from('datasets')
      .select('*')
      
      .eq('credential_id', credentialId)
      .eq('name', datasetName)
      .single();

    dataset = existing;
  }

  if (!dataset) {
    // Need projectId and folderId to create
    if (!projectId || !folderId) {
      return NextResponse.json({
        error: 'Dataset not found and projectId + folderId required to create',
      }, { status: 400 });
    }

    // I·2b · grupo A — satélite + fila de `datasets` POR LA PUERTA, en UNA
    // transacción. La compensación a mano que había (`delete project_files` si el
    // segundo INSERT fallaba) deja de hacer falta: sólo cubría el error del
    // INSERT, no una caída entre los dos.
    let createdId: string;
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const created = await createDatasetArtifact(client, {
          workspaceId,
          projectId,
          createdBy: userId,
          parentId: folderId,
          name: datasetName,
          displayName: displayName || datasetName,
          service,
          credentialId: credentialId || null,
          satelliteSourceId: credentialId || '',
          schema: (schema || []) as SchemaColumn[],
          metadata: { service, credential_id: credentialId },
        });
        await client.query('COMMIT');
        createdId = created.datasetId;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return NextResponse.json(
        { error: `Dataset creation failed: ${err instanceof Error ? err.message : String(err)}` },
        { status: 500 },
      );
    }

    const { data: newDs } = await supabaseAdmin
      .from('datasets').select().eq('id', createdId).single();
    dataset = newDs;
  }

  // ── Stage 0c write seam (doc 04 §3) — ingest.api surface ──
  // Resolve per-dataset whether this SNAPSHOT lands in Postgres (today) or as an
  // Iceberg snapshot. Defaults to `pg`, so this is a no-op until a dataset (or
  // ingest.api globally) is flipped via lakehouse_write_flags. iceberg_native is
  // wired in P2 (/lakehouse/ingest); until then it errors loudly rather than
  // silently writing dataset_rows.
  const sink = await resolveDatasetRowSink('ingest.api', dataset.id, {
    workspaceId: workspaceId ?? null,
  });
  if (sink.sink === 'iceberg') {
    const cols =
      Array.isArray(dataset.schema) && dataset.schema.length ? dataset.schema : schema || [];
    async function* rowIter(): AsyncIterable<Record<string, unknown>> {
      for (const r of rows) yield typeof r === 'string' ? JSON.parse(r) : r;
    }
    try {
      const res = await writeIcebergNativeSnapshot({
        datasetId: dataset.id,
        workspaceId: workspaceId ?? null,
        columns: cols,
        rows: rowIter(),
        metadata: { service, source: 'ingest_api' },
      });
      return NextResponse.json({
        success: true,
        datasetId: dataset.id,
        transactionId: res.transactionId,
        rowsWritten: res.rows,
        snapshot_id: res.snapshotId,
        sink: 'iceberg_native',
      });
    } catch (err: any) {
      return NextResponse.json(
        { error: `iceberg_native ingest failed: ${err.message}` },
        { status: 500 },
      );
    }
  }

  // 2. Delete old rows (SNAPSHOT replaces all data)
  await supabaseAdmin
    .from('dataset_rows')
    .delete()
    .eq('dataset_id', dataset.id);

  // 3. Open transaction
  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: dataset.id,
      type: 'SNAPSHOT',
      status: 'open',
      metadata: metadata || {},
    })
    .select()
    .single();

  if (txnErr) {
    return NextResponse.json({ error: `Transaction failed: ${txnErr.message}` }, { status: 500 });
  }

  // 4. Insert rows in batches of 500
  const BATCH_SIZE = 500;
  let totalInserted = 0;
  let totalBytes = 0;

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE).map((row: any, idx: number) => ({
      dataset_id: dataset.id,
      transaction_id: txn.id,
      row_index: i + idx,
      data: typeof row === 'string' ? JSON.parse(row) : row,
    }));

    const { error: insertErr } = await supabaseAdmin
      .from('dataset_rows')
      .insert(batch);

    if (insertErr) {
      // Abort transaction
      await supabaseAdmin
        .from('dataset_transactions')
        .update({ status: 'aborted' })
        .eq('id', txn.id);
      return NextResponse.json({
        error: `Row insert failed at batch ${i}: ${insertErr.message}`,
      }, { status: 500 });
    }

    totalInserted += batch.length;
    totalBytes += batch.reduce((sum: number, r: any) => sum + JSON.stringify(r.data).length, 0);
  }

  // 5. Commit transaction
  await supabaseAdmin
    .from('dataset_transactions')
    .update({
      status: 'committed',
      row_count: totalInserted,
      size_bytes: totalBytes,
      committed_at: new Date().toISOString(),
    })
    .eq('id', txn.id);

  // 6. Update dataset stats + schema
  const updatePayload: Record<string, any> = {
    row_count: totalInserted,
    size_bytes: totalBytes,
    last_sync_at: new Date().toISOString(),
    status: 'active',
    sync_error: null,
  };

  // Auto-detect schema from first row if not provided. Both paths
  // run through `ensurePrimaryKey` so the inferred / caller-supplied
  // schema picks up `isPrimaryKey: true` on the right column (id /
  // <x>_id / heuristic) before it lands in `datasets.schema`. Same
  // helper the polling-worker writer uses, so the source of truth is
  // identical between ingest-path and sync-path.
  if (schema && schema.length > 0) {
    const withPk = ensurePrimaryKey(schema as Array<{ name: string; isPrimaryKey?: boolean }>);
    updatePayload.schema = withPk;
    updatePayload.column_count = withPk.length;
  } else if (rows.length > 0) {
    const firstRow = typeof rows[0] === 'string' ? JSON.parse(rows[0]) : rows[0];
    const inferredSchema = Object.entries(firstRow).map(([key, val]) => ({
      name: key,
      type: inferType(val),
      nullable: val === null || val === undefined,
    }));
    const withPk = ensurePrimaryKey(inferredSchema);
    updatePayload.schema = withPk;
    updatePayload.column_count = withPk.length;
  }

  await supabaseAdmin
    .from('datasets')
    .update(updatePayload)
    .eq('id', dataset.id);

  // Phase 2: emit a schema version when columns shape changed.
  // RPC short-circuits to a no-op when columns equal the current
  // head, so a re-ingest with identical shape doesn't bloat history.
  const persistedSchema = updatePayload.schema as
    | Array<Record<string, unknown>>
    | undefined;
  const datasetWorkspaceId = (dataset.workspace_id ?? workspaceId) as
    | string
    | undefined;
  if (persistedSchema && datasetWorkspaceId) {
    await recordSchemaVersion({
      datasetId: dataset.id,
      workspaceId: datasetWorkspaceId,
      columns: persistedSchema,
      origin: 'ingest',
      createdBy: userId ?? null,
    });
  }

  return NextResponse.json({
    success: true,
    datasetId: dataset.id,
    transactionId: txn.id,
    rowsInserted: totalInserted,
    sizeBytes: totalBytes,
  });
}

// ============================================================================
// INDIVIDUAL TRANSACTION OPERATIONS (for streaming/large datasets)
// ============================================================================

async function handleOpenTransaction(body: any): Promise<NextResponse> {
  const { datasetId, type } = body;

  const { data: txn, error } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: datasetId,
      type: type || 'SNAPSHOT',
      status: 'open',
      metadata: body.metadata || {},
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ transaction: txn });
}

async function handleWriteRows(body: any): Promise<NextResponse> {
  const { datasetId, transactionId, rows, startIndex } = body;

  const batch = rows.map((row: any, idx: number) => ({
    dataset_id: datasetId,
    transaction_id: transactionId,
    row_index: (startIndex || 0) + idx,
    data: typeof row === 'string' ? JSON.parse(row) : row,
  }));

  // ⛔ D·2 · CERRADO. El protocolo transaccional open/write/commit sólo sabe escribir
  // el plano de datos de Postgres, que está en demolición: cada `write_rows` metía un
  // lote en `dataset_rows` dentro de una transacción abierta, y ni el `commit` ni el
  // `abort` tienen equivalente en Iceberg (un append por lote sería un snapshot por
  // lote). Necesita un diseño de staging-append —bufferizar lotes y publicar UN
  // snapshot al commit— que pertenece a la spec del plano Iceberg.
  //
  // Se cierra en voz alta en vez de seguir escribiendo un plano que va a desaparecer:
  // aceptar filas aquí es prometer una durabilidad que ya no existe.
  // Ver docs/architecture/legacy-plane-removal.md §7.
  void batch;
  return NextResponse.json(
    {
      error: 'ingest_stream_closed',
      message:
        'La ingesta transaccional por streaming (open/write/commit) está cerrada: ' +
        'escribía el plano de datos de Postgres, que está siendo retirado. Usa la ' +
        'ingesta directa (ingest.api) mientras aterriza el equivalente nativo.',
      inserted: 0,
    },
    { status: 410 },
  );
}

async function handleCommitTransaction(body: any): Promise<NextResponse> {
  const { transactionId, datasetId, rowCount, sizeBytes, schema } = body;

  await supabaseAdmin
    .from('dataset_transactions')
    .update({
      status: 'committed',
      row_count: rowCount || 0,
      size_bytes: sizeBytes || 0,
      committed_at: new Date().toISOString(),
    })
    .eq('id', transactionId);

  // Update dataset stats
  const updatePayload: Record<string, any> = {
    row_count: rowCount || 0,
    size_bytes: sizeBytes || 0,
    last_sync_at: new Date().toISOString(),
    status: 'active',
  };

  if (schema) {
    // Dataset already exists at commit time — reconcile the PK so a
    // re-sent (possibly PK-less) schema doesn't wipe the marker the
    // create step stamped: prefer the established PK, carry it over,
    // then fall back to the heuristic. Mirrors the DatasetWriter chokepoint.
    const { data: existingRow } = await supabaseAdmin
      .from('datasets')
      .select('schema')
      .eq('id', datasetId)
      .maybeSingle();
    const existing = Array.isArray(existingRow?.schema)
      ? (existingRow!.schema as Array<{ name: string; isPrimaryKey?: boolean }>)
      : null;
    const withPk = ensurePrimaryKey(
      carryOverPrimaryKey(schema as Array<{ name: string; isPrimaryKey?: boolean }>, existing),
    );
    updatePayload.schema = withPk;
    updatePayload.column_count = withPk.length;
  }

  await supabaseAdmin.from('datasets').update(updatePayload).eq('id', datasetId);

  return NextResponse.json({ committed: true });
}

async function handleAbortTransaction(body: any): Promise<NextResponse> {
  const { transactionId } = body;

  // Delete rows for this transaction
  await supabaseAdmin.from('dataset_rows').delete().eq('transaction_id', transactionId);

  await supabaseAdmin
    .from('dataset_transactions')
    .update({ status: 'aborted' })
    .eq('id', transactionId);

  return NextResponse.json({ aborted: true });
}

// ============================================================================
// UTILS
// ============================================================================

// Returns one of the 27 canonical types from lib/types/base-types.ts.
// Single-value heuristic: caller picks per-column from a sample. The
// global inferType in base-types takes an array and is richer (Email/
// URL/UUID/Phone detection); we keep this local single-value version
// for the upsert hot path where a per-row sample of one is sufficient.
function inferType(value: any): string {
  if (value === null || value === undefined) return 'String';
  if (typeof value === 'number') return Number.isInteger(value) ? 'Integer' : 'Double';
  if (typeof value === 'boolean') return 'Boolean';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'Timestamp';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Date';
    if (/^-?\d+$/.test(value)) return 'Integer';
    if (/^-?\d+\.\d+$/.test(value)) return 'Double';
  }
  if (Array.isArray(value)) return 'Array';
  if (typeof value === 'object') return 'Object';
  return 'String';
}
