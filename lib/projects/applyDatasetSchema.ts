// lib/projects/applyDatasetSchema.ts
// ═══════════════════════════════════════════════════════════════════
// "Apply a schema" for a file-backed (unstructured) dataset — Foundry's
// raw-dataset → tabular step. Reads the dataset's file manifest, parses the
// tabularizable files (CSV/TSV/Excel/JSON via lib/datasets/fileParse),
// infers a schema, and materialises the parsed rows in place as a SNAPSHOT
// (content_type flips 'file' → 'table'). Non-tabularizable collections
// (images, PDFs, binaries…) are rejected with a 422 the UI surfaces as a
// toast — you can't infer a table from a PNG.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { listManifest } from '@/lib/datasets/file-manifest';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { detectSchema, parseBlobToRows, TABULARIZABLE_EXTENSIONS } from '@/lib/datasets/fileParse';
import { ensurePrimaryKey } from '@/lib/schema/detectPrimaryKey';

const BUCKET = 'project-files';
const INSERT_BATCH_SIZE = 500;

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function storagePathOf(data: any): string | null {
  try {
    const ref = typeof data?.media_reference === 'string' ? JSON.parse(data.media_reference) : data?.media_reference;
    return ref?.storagePath ?? null;
  } catch { return null; }
}

/** POST /api/projects/media-set/apply-schema  Body: { datasetId }.
 *  → 200 { columnCount, rowCount, skipped } on success.
 *  → 422 { error:'unsupported', message } when no file can be tabularized. */
export async function handleApplyDatasetSchema(request: NextRequest): Promise<NextResponse> {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let body: any;
    try { body = await request.json(); } catch { return NextResponse.json({ error: 'invalid_body' }, { status: 400 }); }
    const datasetId = (body?.datasetId as string) || '';
    if (!datasetId) return NextResponse.json({ error: 'datasetId_required' }, { status: 400 });

    // RLS-scoped read verifies workspace ownership before service-role work.
    const { data: ds, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('id, file_id')
      .eq('id', datasetId)
      .single();
    if (dsErr || !ds) return NextResponse.json({ error: 'dataset_not_found' }, { status: 404 });

    // D-2 - El manifiesto vive en Index (`dataset_file_manifest`), no en el plano de
    // datos: son punteros a bytes en Storage, no filas de una tabla.
    const rows = (await listManifest(datasetId)) as Array<{ row_index: number; data: any }>;

    // Split the collection into files we can tabularize and those we can't.
    const tabularizable: Array<{ path: string; ext: string; storagePath: string }> = [];
    const unsupportedExts = new Set<string>();
    for (const r of rows) {
      const path = String(r.data?.path ?? '');
      const ext = extOf(path);
      const sp = storagePathOf(r.data);
      if (ext && TABULARIZABLE_EXTENSIONS.has(ext) && sp) {
        tabularizable.push({ path, ext, storagePath: sp });
      } else {
        unsupportedExts.add(ext ? ext.toUpperCase() : 'unknown');
      }
    }

    if (tabularizable.length === 0) {
      const list = [...unsupportedExts].filter((e) => e !== 'unknown');
      const subject = list.length ? `${list.join(', ')} file${list.length === 1 ? '' : 's'}` : 'these files';
      return NextResponse.json(
        {
          error: 'unsupported',
          message: `Can't apply a schema to ${subject} — only CSV, TSV, Excel or JSON files can be turned into a table.`,
          unsupported: list,
        },
        { status: 422 },
      );
    }

    // Download + parse each tabularizable file, concatenating the rows.
    const dataRows: Record<string, any>[] = [];
    for (const t of tabularizable) {
      const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(BUCKET).download(t.storagePath);
      if (dlErr || !blob) continue;
      try {
        const parsed = await parseBlobToRows(blob as unknown as Blob, t.ext);
        dataRows.push(...parsed);
      } catch (err) {
        console.warn(`[apply-schema] parse failed for ${t.path}:`, err);
      }
    }

    if (dataRows.length === 0) {
      return NextResponse.json(
        { error: 'no_rows', message: 'No tabular rows could be parsed from the file(s).' },
        { status: 422 },
      );
    }

    // Turning an unstructured file into a table — stamp the heuristic PK
    // (flat files have no introspectable key) so the resulting dataset
    // lands with a primary key, consistent with every other source.
    const schema = ensurePrimaryKey(detectSchema(dataRows));
    const sizeBytes = JSON.stringify(dataRows).length;
    const now = new Date().toISOString();

    // D-1 - CERRADO. Aqui se materializaba el resultado como un SNAPSHOT del plano
    // legacy: abrir txn, cambiar las filas del manifiesto por las filas parseadas,
    // commitear, y actualizar `datasets` con el schema/row_count resultante. Es una
    // INGESTA, y su sitio es la puerta (`ingest.api`, que ya escribe Iceberg) — pero
    // cablearla es implementar el plano nuevo, no demoler el viejo.
    //
    // Se cierra entero, incluido el update de `datasets`: dejarlo escribir `schema` y
    // `row_count` sin haber escrito las filas seria anunciar una tabla que no existe.
    // Ver seccion 7 de docs/architecture/legacy-plane-removal.md.
    void schema; void sizeBytes; void now;
    return NextResponse.json(
      {
        error: 'apply_schema_closed',
        message:
          'Aplicar un esquema a un dataset file-backed esta cerrado: materializaba las ' +
          'filas en el plano de datos de Postgres, que ha sido retirado.',
        parsedRows: dataRows.length,
        skipped: unsupportedExts.size,
      },
      { status: 410 },
    );

  });
}
