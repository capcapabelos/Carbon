// app/api/datasets/parse/route.ts
/**
 * Dataset Parse API — Parse uploaded files into queryable datasets
 *
 * POST /api/datasets/parse
 *   Body: { userId, fileId, projectId }
 *   → Downloads file from Supabase Storage
 *   → Parses CSV/Excel with PapaParse/SheetJS
 *   → Detects column types from data
 *   → Creates dataset record + inserts rows into dataset_rows
 *   → Updates project_files.type to 'dataset'
 *   → Returns { dataset, rowCount, columnCount }
 *
 * Supports: .csv, .tsv, .xlsx, .xls
 *
 * Architecture note:
 *   Uses supabaseAdmin (PostgREST) for row inserts. For files under 50K rows
 *   this is fine (~2-3s). For larger files, consider offloading to a
 *   background worker that uses the PostgresBackend from dataset-writer.
 *
 *   ⚠️ Esta nota decía «API routes don't have access to the workerDb pool», y era
 *   FALSO — cerró la fase I·2b durante una iteración entera. `workerDb` no está,
 *   cierto, pero `getRuntimePool()` (`lib/pipelines/runtime.ts`) SÍ es alcanzable
 *   desde una ruta, y varias lo usan en producción. El NACIMIENTO del dataset va
 *   ahora por ahí (por la puerta de Index); lo que sigue en PostgREST son las
 *   FILAS, que es otra decisión y sí está justificada arriba.
 *
 * @module app/api/datasets/parse/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { ensurePrimaryKey } from '@/lib/schema/detectPrimaryKey';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { writeIcebergNativeSnapshot } from '@/lib/lakehouse/iceberg-native-write';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

// ============================================================================
// CONFIG
// ============================================================================

/** Max rows to parse and store (safety limit) */
const MAX_ROWS = 50_000;

/** Batch size for PostgREST inserts */
const INSERT_BATCH_SIZE = 500;

/** Max file size in bytes (50MB) */
const MAX_FILE_SIZE = 50 * 1024 * 1024;

/** Supported extensions */
const CSV_EXTENSIONS = new Set(['csv', 'tsv', 'txt']);
const EXCEL_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm']);

// ============================================================================
// TYPE DETECTION
// ============================================================================

// Subset of the 27 canonical types in lib/types/base-types.ts that
// CSV/Excel sample-based detection can produce. Anything more specific
// (Email/URL/UUID/etc.) needs richer sampling; covered by the global
// inferType helper if/when this function delegates to it.
type ColumnType = 'Integer' | 'Decimal' | 'Boolean' | 'Date' | 'Timestamp' | 'String';

interface DetectedColumn {
  name: string;
  type: ColumnType;
  nullable: boolean;
  // Stamped by `ensurePrimaryKey` after detection — flat files have no
  // introspectable key, so the heuristic picks one (id / <x>_id / …).
  isPrimaryKey?: boolean;
}

/**
 * Detect column type by sampling values.
 * Checks in order: boolean → integer → decimal → date → timestamp → string
 */
function detectColumnType(values: any[]): { type: ColumnType; nullable: boolean } {
  let hasNull = false;
  let couldBeBoolean = true;
  let couldBeInteger = true;
  let couldBeDecimal = true;
  let couldBeDate = true;       // strict YYYY-MM-DD only
  let couldBeTimestamp = true;  // any parseable date+time
  let sampledCount = 0;

  for (const val of values) {
    if (val === null || val === undefined || val === '') {
      hasNull = true;
      continue;
    }

    sampledCount++;
    const str = String(val).trim();

    // Boolean check
    if (couldBeBoolean && !['true', 'false', '1', '0', 'yes', 'no', 't', 'f'].includes(str.toLowerCase())) {
      couldBeBoolean = false;
    }

    // Integer check
    if (couldBeInteger && !/^-?\d+$/.test(str)) {
      couldBeInteger = false;
    }

    // Decimal check
    if (couldBeDecimal && !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(str)) {
      couldBeDecimal = false;
    }

    // Date-only check (YYYY-MM-DD)
    if (couldBeDate && !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      couldBeDate = false;
    }

    // Timestamp check — anything parseable by Date with at least 6 chars
    if (couldBeTimestamp) {
      const d = new Date(str);
      if (isNaN(d.getTime()) || str.length < 6) {
        couldBeTimestamp = false;
      }
    }
  }

  // If no non-null values sampled, default to string
  if (sampledCount === 0) return { type: 'String', nullable: true };

  // Priority: boolean > integer > decimal > date > timestamp > string.
  // Date wins over Timestamp when ALL samples match YYYY-MM-DD strictly,
  // because every Date string also parses as a Timestamp via `new Date()`.
  if (couldBeBoolean && sampledCount >= 1) return { type: 'Boolean', nullable: hasNull };
  if (couldBeInteger) return { type: 'Integer', nullable: hasNull };
  if (couldBeDecimal) return { type: 'Decimal', nullable: hasNull };
  if (couldBeDate) return { type: 'Date', nullable: hasNull };
  if (couldBeTimestamp && sampledCount >= 2) return { type: 'Timestamp', nullable: hasNull };

  return { type: 'String', nullable: hasNull };
}

/**
 * Detect schema from parsed rows.
 * Samples up to 200 rows for type detection.
 */
function detectSchema(rows: Record<string, any>[]): DetectedColumn[] {
  if (rows.length === 0) return [];

  // Collect all unique column names (preserving order from first row)
  const columnNames: string[] = [];
  const columnSet = new Set<string>();
  for (const row of rows.slice(0, 10)) {
    for (const key of Object.keys(row)) {
      if (!columnSet.has(key)) {
        columnSet.add(key);
        columnNames.push(key);
      }
    }
  }

  const sampleSize = Math.min(rows.length, 200);
  const sampleRows = rows.slice(0, sampleSize);

  return columnNames.map(name => {
    const values = sampleRows.map(r => r[name]);
    const { type, nullable } = detectColumnType(values);
    return { name, type, nullable };
  });
}

// ============================================================================
// FILE PARSING
// ============================================================================

/**
 * Parse CSV/TSV content using PapaParse.
 */
function parseCsv(content: string, extension: string): Record<string, any>[] {
  const result = Papa.parse(content, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false, // Keep as strings — we detect types ourselves
    delimiter: extension === 'tsv' ? '\t' : undefined, // Auto-detect for CSV
    transformHeader: (header: string) => header.trim(),
  });

  if (result.errors.length > 0) {
    // Log but don't fail — PapaParse is resilient
    console.warn('[Parse] CSV warnings:', result.errors.slice(0, 5));
  }

  return (result.data as Record<string, any>[]).slice(0, MAX_ROWS);
}

/**
 * Parse Excel file using SheetJS.
 * Reads the first sheet by default.
 */
function parseExcel(buffer: ArrayBuffer): Record<string, any>[] {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });

  // Use first sheet
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, {
    defval: null,
    raw: false, // Get formatted strings for type detection
  });

  return rows.slice(0, MAX_ROWS);
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();
    const { fileId, projectId } = body;

    if (!fileId) {
      return NextResponse.json(
        { error: 'fileId is required' },
        { status: 400 },
      );
    }

    // ── 1. Fetch the project_files record ──
    const { data: fileRecord, error: fileErr } = await supabaseAdmin
      .from('project_files')
      .select('*')
      .eq('id', fileId)
      
      .single();

    if (fileErr || !fileRecord) {
      return NextResponse.json(
        { error: 'File not found' },
        { status: 404 },
      );
    }

    // Check if already parsed (has a dataset linked)
    const { data: existingDs } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('file_id', fileId)
      
      .maybeSingle();

    if (existingDs) {
      return NextResponse.json({
        dataset: existingDs,
        message: 'Dataset already exists for this file',
        alreadyParsed: true,
      });
    }

    // ── 2. Determine file type ──
    const fileName = fileRecord.name || '';
    const extension = (fileRecord.metadata?.extension || fileName.split('.').pop() || '')
      .toLowerCase();

    const isCsv = CSV_EXTENSIONS.has(extension);
    const isExcel = EXCEL_EXTENSIONS.has(extension);

    if (!isCsv && !isExcel) {
      return NextResponse.json(
        { error: `Unsupported file type: .${extension}. Supported: CSV, TSV, XLSX, XLS` },
        { status: 400 },
      );
    }

    // ── 3. Download file from Supabase Storage ──
    const storagePath = fileRecord.metadata?.storage_path;
    if (!storagePath) {
      return NextResponse.json(
        { error: 'File has no storage_path — cannot download' },
        { status: 400 },
      );
    }

    const { data: fileData, error: dlErr } = await supabaseAdmin.storage
      .from('project-files')
      .download(storagePath);

    if (dlErr || !fileData) {
      return NextResponse.json(
        { error: `Failed to download file: ${dlErr?.message || 'Unknown error'}` },
        { status: 500 },
      );
    }

    // Size check
    if (fileData.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `File too large (${(fileData.size / 1024 / 1024).toFixed(1)}MB). Max: ${MAX_FILE_SIZE / 1024 / 1024}MB` },
        { status: 400 },
      );
    }

    // ── 4. Parse the file ──
    let rows: Record<string, any>[];

    if (isCsv) {
      const text = await fileData.text();
      rows = parseCsv(text, extension);
    } else {
      const buffer = await fileData.arrayBuffer();
      rows = parseExcel(buffer);
    }

    if (rows.length === 0) {
      return NextResponse.json(
        { error: 'File is empty or could not be parsed' },
        { status: 400 },
      );
    }

    // ── 5. Detect schema ──
    // Flat files carry no introspectable key, so stamp the heuristic PK
    // (id / <x>_id / synonyms) so an uploaded CSV/Excel dataset lands
    // with a primary key marked, consistent with every connector source.
    const schema = ensurePrimaryKey(detectSchema(rows));
    const sizeBytes = JSON.stringify(rows).length;

    // ── 6. Create dataset_transactions record ──
    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({
        dataset_id: '00000000-0000-0000-0000-000000000000', // Placeholder — updated below
        type: 'SNAPSHOT',
        status: 'open',
        row_count: rows.length,
        size_bytes: sizeBytes,
        metadata: {
          source: 'file_upload',
          file_name: fileName,
          extension,
          parse_method: isCsv ? 'papaparse' : 'sheetjs',
        },
      })
      .select('id')
      .single();

    if (txnErr || !txn) {
      return NextResponse.json(
        { error: `Failed to create transaction: ${txnErr?.message}` },
        { status: 500 },
      );
    }

    // ── 7. Create datasets record ──
    const resolvedProjectId = projectId || fileRecord.project_id;
    const displayName = fileName.replace(/\.(csv|tsv|xlsx|xls|xlsm|txt)$/i, '');

    // I·2b · grupo A — POR LA PUERTA, en el modo ADOPTAR: aquí el satélite YA
    // existe (es el fichero que el usuario subió) y el dataset llega después, al
    // parsearlo. Ése fue el tercer modo que este sitio destapó — no es «con
    // satélite» ni «sin satélite».
    //
    // Las estadísticas (`row_count`, `size_bytes`, `last_sync_at`) NO entran por
    // la puerta: son §4 de warehouse-index.md, el andamio cuya autoridad reclama
    // el reconciliador de N·2c. Van en el UPDATE de abajo, visibles y retirables.
    let dataset: { id: string };
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        const created = await createDatasetArtifact(client, {
          workspaceId,
          projectId: resolvedProjectId,
          createdBy: userId,
          parentId: null,
          fileId,
          name: displayName,
          service: 'file_upload',
          credentialId: null,
          contentType: 'table',
          storageBackend: 'postgres',
          schema: schema as unknown as SchemaColumn[],
          metadata: { service: 'file_upload', origin: 'file_parse' },
        });
        dataset = { id: created.datasetId };
      } finally {
        client.release();
      }
    } catch (err) {
      // Cleanup transaction
      await supabaseAdmin.from('dataset_transactions').delete().eq('id', txn.id);
      return NextResponse.json(
        { error: `Failed to create dataset: ${err instanceof Error ? err.message : String(err)}` },
        { status: 500 },
      );
    }

    await supabaseAdmin
      .from('datasets')
      .update({ row_count: rows.length, size_bytes: sizeBytes, last_sync_at: new Date().toISOString() })
      .eq('id', dataset.id);

    // ── 8. Update transaction with real dataset_id ──
    await supabaseAdmin
      .from('dataset_transactions')
      .update({ dataset_id: dataset.id })
      .eq('id', txn.id);

    // ── 8b. Phase 2 — emit v1 of the schema (file uploads always
    //        seed a fresh version since the dataset is new). The RPC
    //        is idempotent if the row already exists, so no race.
    await recordSchemaVersion({
      datasetId: dataset.id,
      workspaceId,
      columns: schema as unknown as Array<Record<string, unknown>>,
      origin: 'parse',
      createdBy: userId,
    });

    // ── Stage 0c write seam (doc 04 §3) — ingest.api surface ──
    // Resolve whether these rows land in Postgres (today) or as an Iceberg
    // snapshot. Defaults to `pg`, so this is a no-op until ingest.api (or this
    // freshly-created dataset) is flipped via lakehouse_write_flags. The iceberg
    // body lands in P2 (/lakehouse/ingest); until then abort the open txn and
    // error loudly rather than silently writing dataset_rows.
    const sink = await resolveDatasetRowSink('ingest.api', dataset.id, {
      workspaceId: workspaceId ?? null,
    });
    if (sink.sink === 'iceberg') {
      // The pre-created txn (step 6) is unused on the native path — the
      // orchestrator opens its own committed txn. Abort it for a clean ledger.
      await supabaseAdmin
        .from('dataset_transactions')
        .update({ status: 'aborted' })
        .eq('id', txn.id);
      async function* rowIter(): AsyncIterable<Record<string, unknown>> {
        for (const r of rows) yield r as Record<string, unknown>;
      }
      try {
        const res = await writeIcebergNativeSnapshot({
          datasetId: dataset.id,
          workspaceId: workspaceId ?? null,
          columns: schema,
          rows: rowIter(),
          metadata: { source: 'file_upload', file_name: fileName },
        });
        return NextResponse.json({
          dataset,
          rowCount: res.rows,
          columnCount: schema.length,
          transactionId: res.transactionId,
          sink: 'iceberg_native',
        });
      } catch (err: any) {
        return NextResponse.json(
          { error: `iceberg_native parse failed: ${err.message}` },
          { status: 500 },
        );
      }
    }

    // ── 9. Insert rows in batches ──
    let insertedRows = 0;
    const totalBatches = Math.ceil(rows.length / INSERT_BATCH_SIZE);

    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
      const start = batchIdx * INSERT_BATCH_SIZE;
      const end = Math.min(start + INSERT_BATCH_SIZE, rows.length);
      const batch = rows.slice(start, end);

      const rowRecords = batch.map((row, i) => ({
        dataset_id: dataset.id,
        transaction_id: txn.id,
        row_index: start + i,
        data: row,
      }));

      const { error: insertErr } = await supabaseAdmin
        .from('dataset_rows')
        .insert(rowRecords);

      if (insertErr) {
        console.error(`[Parse] Batch ${batchIdx + 1}/${totalBatches} insert error:`, insertErr);
        // Continue with remaining batches — partial data is better than none
      } else {
        insertedRows += batch.length;
      }
    }

    // ── 10. Commit transaction ──
    await supabaseAdmin
      .from('dataset_transactions')
      .update({
        status: 'committed',
        committed_at: new Date().toISOString(),
        row_count: insertedRows,
      })
      .eq('id', txn.id);

    // ── 11. Update project_files: type → 'dataset', link metadata ──
    await supabaseAdmin
      .from('project_files')
      .update({
        type: 'dataset',
        metadata: {
          ...fileRecord.metadata,
          dataset_id: dataset.id,
          parsed: true,
          parsed_at: new Date().toISOString(),
          row_count: insertedRows,
          column_count: schema.length,
        },
      })
      .eq('id', fileId);

    // ── 12. Update dataset row_count with actual inserted count ──
    if (insertedRows !== rows.length) {
      await supabaseAdmin
        .from('datasets')
        .update({ row_count: insertedRows })
        .eq('id', dataset.id);
    }

    return NextResponse.json({
      dataset,
      rowCount: insertedRows,
      columnCount: schema.length,
      schema,
      transactionId: txn.id,
      alreadyParsed: false,
    }, { status: 201 });

  } catch (err: any) {
    console.error('[Parse] Unexpected error:', err);
    return NextResponse.json(
      { error: err.message || 'Parse failed' },
      { status: 500 },
    );
  }
}
