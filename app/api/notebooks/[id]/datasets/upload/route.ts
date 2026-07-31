// app/api/notebooks/[id]/datasets/upload/route.ts
//
// POST /api/notebooks/:id/datasets/upload  (multipart/form-data)
//   fields: file (single binary, ≤100 MB),
//           alias (string, the dataset's workspace-unique name)
//   → 200 { item: NotebookDataset }
//
// Pivots the "From computer" entry of DatasetsPanel into a real
// non-tabular dataset. The flow:
//
//   1. Validate the alias (non-empty, slug-shaped, unique in workspace).
//   2. Validate the file (extension whitelist, ≤100 MB).
//   3. Insert a `datasets` row with `content_type='file'`, schema =
//      fixed manifest (filename / size_bytes / mime_type / storage_path
//      / uploaded_at), service='upload', storage_backend='supabase_storage'.
//   4. Upload bytes to `dataset-files/<workspace_id>/<dataset_id>/<filename>`.
//   5. Open + commit a `dataset_transactions` row carrying a single
//      manifest row in `dataset_rows`. Same pattern as /api/datasets/parse.
//   6. recordSchemaVersion → v1 of the manifest schema.
//   7. Bind the dataset into the notebook via pullNotebookDataset.
//
// Failure handling: any error after the dataset insert (3) cleans up
// the storage upload (4) and the dataset row (3) so partial state
// doesn't leak. dataset_transactions / notebook_datasets / schema
// version emission are best-effort tail steps.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { appendManifest } from '@/lib/datasets/file-manifest';
import {
  getNotebookById,
  notebookErrorResponse,
  pullNotebookDataset,
} from '@/lib/notebooks';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

// Permissive whitelist — every common text-document container the
// kernel can plausibly process via pandas / pdfplumber / python-docx.
// Keep symmetric with the UI-side whitelist in DatasetsPanel.tsx.
const ALLOWED_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'jsonl', 'pdf', 'docx', 'doc', 'rtf',
  'html', 'htm', 'log', 'xml', 'yaml', 'yml', 'tsv',
]);

const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
const STORAGE_BUCKET = 'dataset-files';

const MANIFEST_SCHEMA: Array<{ name: string; type: string; nullable: boolean }> = [
  { name: 'filename',     type: 'String',    nullable: false },
  { name: 'size_bytes',   type: 'Long',      nullable: false },
  { name: 'mime_type',    type: 'String',    nullable: true  },
  { name: 'storage_path', type: 'String',    nullable: false },
  { name: 'uploaded_at',  type: 'Timestamp', nullable: false },
];

function aliasIsValid(alias: string): boolean {
  return /^[A-Za-z0-9_.\-]{1,80}$/.test(alias);
}

function safeFilename(raw: string): string {
  // Strip path traversal and weird control chars; preserve extension.
  const base = raw.split(/[\\/]/).pop() ?? raw;
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 240);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: notebookId } = await params;
    if (!notebookId) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'invalid_multipart' }, { status: 400 });
    }

    const aliasRaw = formData.get('alias');
    const fileEntry = formData.get('file');
    const alias =
      typeof aliasRaw === 'string' ? aliasRaw.trim() : '';
    // Warehouse destination (catalog.schema coordinate). Omit → the
    // `datasets_derive_schema` trigger drops it in main.default.
    const schemaId =
      typeof formData.get('schemaId') === 'string' && (formData.get('schemaId') as string).trim()
        ? (formData.get('schemaId') as string).trim()
        : null;

    if (!alias) {
      return NextResponse.json(
        { error: 'alias_required', message: 'Dataset alias is required.' },
        { status: 400 },
      );
    }
    if (!aliasIsValid(alias)) {
      return NextResponse.json(
        {
          error: 'alias_invalid',
          message: 'Alias must be 1–80 chars: letters, digits, _ - .',
        },
        { status: 400 },
      );
    }
    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: 'file_required', message: 'No file received.' },
        { status: 400 },
      );
    }

    const filename = safeFilename(fileEntry.name);
    const ext = extensionOf(filename);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return NextResponse.json(
        {
          error: 'unsupported_extension',
          message: `Extension ".${ext}" is not allowed.`,
        },
        { status: 400 },
      );
    }
    if (fileEntry.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        {
          error: 'file_too_large',
          message: `File exceeds 100 MB cap (got ${(fileEntry.size / 1024 / 1024).toFixed(1)} MB).`,
        },
        { status: 413 },
      );
    }
    if (fileEntry.size === 0) {
      return NextResponse.json(
        { error: 'file_empty', message: 'File is empty.' },
        { status: 400 },
      );
    }

    // Access gate — RLS-checked notebook lookup. If the user can't
    // see this notebook (wrong workspace, missing membership), this
    // throws NotebookNotFoundError before we touch any other table.
    let notebook;
    try {
      notebook = await getNotebookById(supabaseRLS, notebookId);
    } catch (err) {
      return notebookErrorResponse(err);
    }

    // Alias must be unique within the workspace — `Dataset.get(alias)`
    // resolves by (workspace_id, name) and a duplicate would shadow.
    const { data: clash, error: clashErr } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('workspace_id', notebook.workspaceId)
      .eq('name', alias)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (clashErr) {
      return NextResponse.json(
        { error: 'alias_check_failed', message: clashErr.message },
        { status: 500 },
      );
    }
    if (clash) {
      return NextResponse.json(
        {
          error: 'alias_taken',
          message: `Alias "${alias}" already exists in this workspace.`,
        },
        { status: 409 },
      );
    }

    // ── Insert the dataset row first so we have an id for the
    //    storage path. We can roll it back if the upload fails.
    const sizeBytes = fileEntry.size;
    const mimeType = fileEntry.type || null;
    const uploadedAt = new Date().toISOString();

    // I·2b — el nacimiento va POR LA PUERTA de Index. Antes era un
    // `supabase.insert()` directo, así que este objeto nacía sin carrier de
    // gobernanza ninguno (`file_id NULL` y nadie escribiendo `datasets.metadata`).
    let dataset: { id: string };
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        const created = await createDatasetArtifact(client, {
          workspaceId: notebook.workspaceId,
          projectId: notebook.projectId,
          createdBy: ctx.userId ?? null as unknown as string,
          parentId: null,
          satellite: false,
          name: alias,
          service: 'upload',
          contentType: 'file',
          storageBackend: 'supabase_storage',
          schema: MANIFEST_SCHEMA as unknown as SchemaColumn[],
          // Coordenada elegida; null → el trigger `datasets_derive_schema`.
          schemaId: schemaId ?? null,
          metadata: { service: 'upload', origin: 'notebook_upload' },
        });
        dataset = { id: created.datasetId };
      } finally {
        client.release();
      }
    } catch (err) {
      return NextResponse.json(
        { error: 'dataset_insert_failed', message: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }

    // La ESTADÍSTICA va aparte, y a propósito: la puerta no la acepta porque es
    // andamio (§4 de warehouse-index.md — lo que el catálogo ya sabe). Aquí
    // `row_count` significa «nº de ficheros del manifiesto», que es una de las
    // ~13 semánticas que el reconciliador de N·2c NO toca. Queda visible y
    // greppable en vez de escondida dentro del nacimiento.
    await supabaseAdmin
      .from('datasets')
      .update({ row_count: 1, size_bytes: sizeBytes, last_sync_at: uploadedAt })
      .eq('id', dataset.id);

    const storagePath = `${notebook.workspaceId}/${dataset.id}/${filename}`;

    // ── Upload bytes. The bucket has a 100 MB cap server-side so the
    //    extra check above just gives a friendlier error than Storage's.
    const uploadBuffer = await fileEntry.arrayBuffer();
    const { error: upErr } = await supabaseAdmin.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, uploadBuffer, {
        contentType: mimeType ?? 'application/octet-stream',
        upsert: false,
      });

    if (upErr) {
      // Roll back the dataset insert — no orphan row.
      await supabaseAdmin.from('datasets').delete().eq('id', dataset.id);
      return NextResponse.json(
        { error: 'storage_upload_failed', message: upErr.message },
        { status: 500 },
      );
    }

    // ── Open + commit a dataset_transactions row carrying the single
    //    manifest entry. Mirrors the parse route's pattern so polling
    //    and notebook uploads land structurally identical rows.
    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({
        dataset_id: dataset.id,
        type: 'SNAPSHOT',
        status: 'open',
        row_count: 1,
        size_bytes: sizeBytes,
        metadata: {
          source: 'notebook_upload',
          notebook_id: notebookId,
          filename,
          mime_type: mimeType,
        },
      })
      .select('id')
      .single<{ id: string }>();

    if (txnErr || !txn) {
      await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([storagePath]);
      await supabaseAdmin.from('datasets').delete().eq('id', dataset.id);
      return NextResponse.json(
        { error: 'transaction_open_failed', message: txnErr?.message },
        { status: 500 },
      );
    }

    const manifestRow = {
      filename,
      size_bytes: sizeBytes,
      mime_type: mimeType,
      storage_path: storagePath,
      uploaded_at: uploadedAt,
    };

    // ── Stage 1 Fase 0 write seam — dataset.manifest surface ──
    // One manifest row per file; routed through the seam (flippable). maxMode='pg'
    // keeps it on Postgres, so sink.run() always takes the postgres() branch.
    const manifestSink = await resolveDatasetRowSink('dataset.manifest', dataset.id, {
      workspaceId: notebook.workspaceId,
    });
    const rowErr = await manifestSink.run<{ message: string } | null>({
      postgres: async () => {
        try {
          // D-2 - el manifiesto es Index, no plano de datos.
          await appendManifest(dataset.id, notebook.workspaceId, [
            { row_index: 0, data: manifestRow as any },
          ]);
          return null;
        } catch (e: any) {
          return { message: e?.message ?? 'manifest append failed' };
        }
      },
    });

    if (rowErr) {
      await supabaseAdmin.from('dataset_transactions').delete().eq('id', txn.id);
      await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([storagePath]);
      await supabaseAdmin.from('datasets').delete().eq('id', dataset.id);
      return NextResponse.json(
        { error: 'manifest_row_insert_failed', message: rowErr.message },
        { status: 500 },
      );
    }

    await supabaseAdmin
      .from('dataset_transactions')
      .update({
        status: 'committed',
        committed_at: new Date().toISOString(),
      })
      .eq('id', txn.id);

    // ── Phase 2 schema versioning. Best-effort: a failure here does
    //    not invalidate the upload, the user can still use the dataset.
    try {
      await recordSchemaVersion({
        datasetId: dataset.id,
        workspaceId: notebook.workspaceId,
        columns: MANIFEST_SCHEMA as unknown as Array<Record<string, unknown>>,
        origin: 'parse',
        createdBy: ctx.userId ?? null,
      });
    } catch (err) {
      console.warn('[notebook-upload] recordSchemaVersion failed:', err);
    }

    // ── Bind into the notebook so the side-panel sees it on next refresh.
    let item;
    try {
      item = await pullNotebookDataset(supabaseAdmin, {
        workspaceId: notebook.workspaceId,
        notebookId,
        datasetId: dataset.id,
        sourceName: alias,
        createdBy: ctx.userId ?? null,
        metadata: { source: 'upload' },
      });
    } catch (err) {
      return notebookErrorResponse(err);
    }

    return NextResponse.json({ item });
  });
}
