// lib/projects/fileBackedDatasetUpload.ts
//
// Shared creator for the two DELIBERATE, browse-visible "upload files"
// artifacts of Project & Files — `media_set` and `unstructured_dataset`. They
// are structurally identical (the inverse of the pipeline's intermediate/
// hidden/bytes-deferred upload node): bytes in Storage, a backing dataset, one
// manifest row per file. They differ only by kind (type + service + the icon/
// label the frontend paints) — so a single helper owns the whole create +
// rollback flow and each route is a one-liner.
//
// The shape (per artifact):
//   · ONE project_files row, type=<kind>, VISIBLE. We deliberately do NOT stamp
//     metadata.service (the browse filter KEEP_NON_INTERMEDIATE_FILES_OR keys
//     on metadata->>service) so the row stays in the Files tree. The artifact's
//     identity comes from type=<kind>.
//   · ONE backing datasets row, service=<kind> (already in INTERMEDIATE_SERVICES
//     → hidden from the tabular Datasets tab, which is what we want: neither a
//     media set nor an unstructured dataset is a table). content_type='file',
//     the fixed 4-column MEDIA_SET_SCHEMA. Resolvable by id/file_id (the gallery
//     opens it that way; by-id lookups are unfiltered).
//   · ONE dataset_rows manifest row per file (media_reference / media_item_rid
//     / timestamp / path), with the storage url + mime + bytes tucked into the
//     media_reference JSON so the gallery can render thumbnails + sizes.
//   · Bytes in Supabase Storage (project-files bucket).

import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { MEDIA_SET_SCHEMA } from '@/lib/pipelines/mediaSetSchema';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { allowedExtsFor, extOf } from '@/lib/media/mediaTypes';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

export type FileBackedKind = 'media_set' | 'unstructured_dataset';

const BUCKET = 'project-files';
const MAX_FILE_BYTES = 250 * 1024 * 1024; // 250 MB per item (videos). Matches the proxy body cap in next.config.ts.

const KIND_CFG: Record<FileBackedKind, { label: string; storagePrefix: string; autoName: boolean }> = {
  // A media set takes the file's name (single) or "Media set (N items)".
  media_set: { label: 'Media set', storagePrefix: 'media-sets', autoName: false },
  // An unstructured dataset is a dataset to all effects — auto-named
  // `dataset-<ISO>` regardless of which / how many files it holds (the files
  // keep their own names as items inside).
  unstructured_dataset: { label: 'Unstructured dataset', storagePrefix: 'unstructured-datasets', autoName: true },
};

function safeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 240);
}

// Best-effort cleanup: a Postgrest builder is a thenable, not a Promise, so
// wrap it before swallowing failures (a cleanup error must not mask the
// original one that triggered the rollback path).
function swallow(p: PromiseLike<unknown>): Promise<void> {
  return Promise.resolve(p).then(() => {}, () => {});
}

/** POST handler shared by /api/projects/media-set and /api/projects/unstructured-dataset.
 *  Fields (multipart/form-data): projectId, parentId?, name?, schemaLabel?,
 *  multimodal?, file (repeated). → 201 { file: <project_files row>, datasetId }. */
export async function handleFileBackedDatasetUpload(
  request: NextRequest,
  kind: FileBackedKind,
): Promise<NextResponse> {
  const cfg = KIND_CFG[kind];
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'invalid_multipart' }, { status: 400 });
    }

    const projectId = (formData.get('projectId') as string) || '';
    const parentId = (formData.get('parentId') as string) || null;
    const schemaLabel = (formData.get('schemaLabel') as string) || 'Multimodal';
    const multimodal = formData.get('multimodal') === 'true';
    // Warehouse-native: created from the Warehouse Create menu (no Files
    // satellite). `schemaId` is the chosen catalog.schema coordinate; omit → the
    // `datasets_derive_schema` trigger fills main.default.
    const schemaId = (formData.get('schemaId') as string) || null;
    const warehouseNative = formData.get('warehouseNative') === 'true';
    const files = formData.getAll('file').filter((f): f is File => f instanceof File);

    // `datasets.project_id` is a NOT-NULL FK even for warehouse-native artifacts
    // (only the project_files SATELLITE goes away). Legacy Files callers send it;
    // a Warehouse caller may not → resolve the workspace's first project.
    let resolvedProjectId = projectId;
    if (!resolvedProjectId && warehouseNative) {
      const { data: firstProj } = await supabaseRLS
        .from('user_projects').select('id').order('created_at', { ascending: true }).limit(1).maybeSingle();
      resolvedProjectId = (firstProj?.id as string) || '';
    }
    if (!resolvedProjectId) {
      return NextResponse.json({ error: 'projectId_required' }, { status: 400 });
    }
    if (files.length === 0) {
      return NextResponse.json({ error: 'no_files', message: 'At least one file is required.' }, { status: 400 });
    }
    for (const f of files) {
      if (f.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: 'file_too_large', message: `"${f.name}" exceeds the 250 MB per-item cap.` },
          { status: 413 },
        );
      }
    }

    const name =
      ((formData.get('name') as string) || '').trim() ||
      (cfg.autoName
        ? `dataset-${new Date().toISOString()}`
        : (files.length === 1 ? safeFilename(files[0].name) : `${cfg.label} (${files.length} items)`));

    // ── Ensure the storage bucket exists (mirrors /api/projects/upload). ──
    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    if (!buckets?.some((b) => b.name === BUCKET)) {
      await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
    }

    // Mint the backing dataset id up front so the project_files metadata can
    // reference it and the storage paths can be namespaced under it.
    const datasetId = randomUUID();
    const uploadedAt = new Date().toISOString();

    // ── 1. project_files satellite (type=<kind>, VISIBLE) ──
    // SKIPPED for warehouse-native artifacts — they live in the Warehouse only
    // (addressed by datasets.schema_id), no Files presence. `fileRecord` stays
    // null and datasets.file_id becomes NULL.
    // I·2b · grupo C — satélite + fila de `datasets` POR LA PUERTA de Index, y en
    // UNA transacción: la compensación a mano de abajo (`delete project_files` si
    // el segundo INSERT fallaba) sólo cubría el error del INSERT, no una caída del
    // proceso entre los dos.
    //
    // El satélite lleva su `type` propio (`media_set` / `unstructured_dataset`) y
    // `source_id = datasetId` — por eso la puerta dejó de hardcodear los dos.
    //
    // Sin `service` en el carrier, A PROPÓSITO: mantiene la fila fuera del filtro
    // de browse de intermedios, así que el artefacto se ve en Files.
    const artifactCarrier: Record<string, unknown> = {
      [kind]: true,
      schema_label: schemaLabel,
      multimodal,
      item_count: files.length,
      dataset_id: datasetId,
    };

    let fileRecord: { id: string } | null = null;
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const created = await createDatasetArtifact(client, {
          id: datasetId,
          workspaceId,
          projectId: resolvedProjectId,
          createdBy: userId,
          parentId,
          // Warehouse-native → sin satélite: el artefacto se direcciona por
          // `schema_id`, no por una fila de Files.
          satellite: !warehouseNative,
          satelliteType: kind,
          satelliteSourceId: datasetId,
          name,
          service: kind,
          credentialId: null,
          contentType: 'file',
          storageBackend: 'supabase_storage',
          schema: MEDIA_SET_SCHEMA as unknown as SchemaColumn[],
          schemaId: schemaId ?? null,
          metadata: artifactCarrier,
        });
        await client.query('COMMIT');
        fileRecord = created.fileId ? { id: created.fileId } : null;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return NextResponse.json(
        { error: 'dataset_insert_failed', message: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }

    // La ESTADÍSTICA va aparte: es §4 de warehouse-index.md (andamio), y aquí
    // `row_count` significa «nº de FICHEROS», una de las ~13 semánticas que el
    // reconciliador de N·2c no toca. Visible y retirable en vez de escondida
    // dentro del nacimiento.
    await swallow(
      supabaseAdmin.from('datasets').update({
        row_count: files.length,
        size_bytes: files.reduce((sum, f) => sum + (f.size || 0), 0),
        last_sync_at: uploadedAt,
      }).eq('id', datasetId),
    );

    // ── 3. Upload bytes + build manifest rows ──
    const uploadedPaths: string[] = [];
    const manifestRows: Array<{ row_index: number; data: Record<string, any> }> = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const filename = safeFilename(f.name);
        const storagePath = `${cfg.storagePrefix}/${workspaceId}/${datasetId}/${Date.now()}-${i}-${filename}`;
        const buffer = Buffer.from(await f.arrayBuffer());
        const { error: upErr } = await supabaseAdmin.storage
          .from(BUCKET)
          .upload(storagePath, buffer, {
            contentType: f.type || 'application/octet-stream',
            upsert: false,
          });
        if (upErr) throw new Error(`Storage upload failed for "${filename}": ${upErr.message}`);
        uploadedPaths.push(storagePath);

        const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(storagePath);
        const url = urlData?.publicUrl || '';
        const mediaItemRid = `ri.mio.main.media-item.${randomUUID()}`;

        manifestRows.push({
          row_index: i,
          data: {
            // media_reference mirrors the pipeline convention, with the storage
            // url + mime + bytes tucked in so the gallery can render thumbnails.
            media_reference: JSON.stringify({
              mimeType: f.type || 'application/octet-stream',
              url,
              storagePath,
              bytes: f.size,
              reference: { type: 'mediaSetViewItem', mediaItemRid },
            }),
            media_item_rid: mediaItemRid,
            timestamp: uploadedAt,
            path: filename,
          },
        });
      }
    } catch (err: any) {
      // Clean up partial state — uploaded bytes + the dataset + the file row.
      if (uploadedPaths.length) await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      await swallow(supabaseAdmin.from('datasets').delete().eq('id', datasetId));
      if (fileRecord) await swallow(supabaseRLS.from('project_files').delete().eq('id', fileRecord.id));
      return NextResponse.json(
        { error: 'upload_failed', message: err?.message ?? 'Upload failed' },
        { status: 500 },
      );
    }

    // ── 4. One committed SNAPSHOT transaction carrying the manifest rows ──
    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({
        dataset_id: datasetId,
        type: 'SNAPSHOT',
        status: 'open',
        row_count: manifestRows.length,
        metadata: { source: `project_${kind}_upload`, item_count: files.length },
      })
      .select('id')
      .single<{ id: string }>();

    if (txnErr || !txn) {
      await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      await swallow(supabaseAdmin.from('datasets').delete().eq('id', datasetId));
      if (fileRecord) await swallow(supabaseRLS.from('project_files').delete().eq('id', fileRecord.id));
      return NextResponse.json(
        { error: 'transaction_open_failed', message: txnErr?.message },
        { status: 500 },
      );
    }

    // ── Stage 1 Fase 0 write seam — dataset.manifest surface ──
    const manifestSink = await resolveDatasetRowSink('dataset.manifest', datasetId, {
      workspaceId,
    });
    const rowsErr = await manifestSink.run<{ message: string } | null>({
      postgres: async () => {
        const { error } = await supabaseAdmin
          .from('dataset_rows')
          .insert(manifestRows.map((r) => ({
            dataset_id: datasetId,
            transaction_id: txn.id,
            row_index: r.row_index,
            data: r.data,
          })));
        return error;
      },
    });

    if (rowsErr) {
      await swallow(supabaseAdmin.from('dataset_transactions').delete().eq('id', txn.id));
      await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      await swallow(supabaseAdmin.from('datasets').delete().eq('id', datasetId));
      if (fileRecord) await swallow(supabaseRLS.from('project_files').delete().eq('id', fileRecord.id));
      return NextResponse.json(
        { error: 'manifest_rows_failed', message: rowsErr.message },
        { status: 500 },
      );
    }

    await supabaseAdmin
      .from('dataset_transactions')
      .update({ status: 'committed', committed_at: new Date().toISOString() })
      .eq('id', txn.id);

    // ── 5. Schema version v1 (best-effort) ──
    try {
      await recordSchemaVersion({
        datasetId,
        workspaceId,
        columns: MEDIA_SET_SCHEMA as unknown as Array<Record<string, unknown>>,
        origin: 'parse',
        createdBy: userId ?? null,
      });
    } catch (err) {
      console.warn(`[${kind}] recordSchemaVersion failed:`, err);
    }

    return NextResponse.json({ file: fileRecord, datasetId }, { status: 201 });
  });
}

/** POST handler for creating an EMPTY, fully-configured media set from the
 *  "Create media set" wizard (JSON body, no files). It stands up the exact same
 *  artifact shape as the upload flow — a VISIBLE project_files row (type=
 *  media_set) + a file-backed datasets row (service=media_set) + an empty
 *  committed SNAPSHOT — minus any items, so it is a media set of full standing
 *  ready to receive uploads via append. The wizard config (schema primary +
 *  additional input formats, transaction policy, retention policy) is persisted
 *  into project_files.metadata.
 *  Body (application/json): { projectId, parentId?, name?, schemaType?,
 *  schemaLabel?, primaryFormat?, additionalFormats?, transactionPolicy?,
 *  retention?: { enabled, window } }. → 201 { file, datasetId }. */
export async function handleMediaSetCreate(request: NextRequest): Promise<NextResponse> {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const projectId = (body.projectId as string) || '';
    const parentId = (body.parentId as string) || null;
    // Warehouse-native (created from the Warehouse Create menu): no Files
    // satellite; schemaId is the chosen catalog.schema (omit → main.default trigger).
    const schemaId = (body.schemaId as string) || null;
    const warehouseNative = body.warehouseNative === true;
    let resolvedProjectId = projectId;
    if (!resolvedProjectId && warehouseNative) {
      const { data: firstProj } = await supabaseRLS
        .from('user_projects').select('id').order('created_at', { ascending: true }).limit(1).maybeSingle();
      resolvedProjectId = (firstProj?.id as string) || '';
    }
    if (!resolvedProjectId) return NextResponse.json({ error: 'projectId_required' }, { status: 400 });

    const name = ((body.name as string) || '').trim() || `Media set - ${new Date().toISOString()}`;
    const schemaType = (body.schemaType as string) || null;
    const primaryFormat = (body.primaryFormat as string) || null;
    const additionalFormats = Array.isArray(body.additionalFormats)
      ? body.additionalFormats.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const schemaLabel = (body.schemaLabel as string) || schemaType || 'Media set';
    const transactionPolicy = body.transactionPolicy === 'transactional' ? 'transactional' : 'transactionless';
    const retentionEnabled = !!body.retention?.enabled;
    const retentionWindow = (body.retention?.window as string) || 'never';
    // Optional: a source→media-set sync config (S3 / Azure Blob / …). When
    // present, this media set is the OUTPUT of a media sync — the config (source,
    // credential, filters, schedule, build policy, sync RID) rides on the media
    // set's metadata so the sync engine can resolve it later.
    const mediaSync = body.mediaSync && typeof body.mediaSync === 'object' ? body.mediaSync : null;

    const datasetId = randomUUID();
    const now = new Date().toISOString();

    // Shared wizard config — lives on the project_files satellite (legacy) OR on
    // datasets.metadata (warehouse-native), read back by the append flow.
    const artifactConfig: Record<string, unknown> = {
      media_set: true,
      schema_label: schemaLabel,
      multimodal: false,
      media_schema_type: schemaType,
      primary_format: primaryFormat,
      additional_formats: additionalFormats,
      transaction_policy: transactionPolicy,
      retention: { enabled: retentionEnabled, window: retentionWindow },
      item_count: 0,
      ...(mediaSync ? { media_sync: mediaSync } : {}),
    };

    // ── 1. project_files satellite (type=media_set, VISIBLE) — SKIPPED for
    //       warehouse-native (the config rides datasets.metadata instead). ──
    // I·2b · grupo C — satélite + fila de `datasets` POR LA PUERTA, en UNA
    // transacción. Mismo caso que la subida: `type='media_set'` y
    // `source_id = datasetId`, que la puerta ya no hardcodea.
    let fileRecord: { id: string } | null = null;
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const created = await createDatasetArtifact(client, {
          id: datasetId,
          workspaceId,
          projectId: resolvedProjectId,
          createdBy: userId,
          parentId,
          satellite: !warehouseNative,
          satelliteType: 'media_set',
          satelliteSourceId: datasetId,
          name,
          service: 'media_set',
          credentialId: null,
          contentType: 'file',
          storageBackend: 'supabase_storage',
          schema: MEDIA_SET_SCHEMA as unknown as SchemaColumn[],
          schemaId: schemaId ?? null,
          metadata: { ...artifactConfig, dataset_id: datasetId },
        });
        await client.query('COMMIT');
        fileRecord = created.fileId ? { id: created.fileId } : null;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return NextResponse.json(
        { error: 'dataset_insert_failed', message: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }

    // Un media set nace VACÍO: `row_count`/`size_bytes` son 0, que es el default
    // de la columna. No hace falta UPDATE de estadística — y que no haga falta es
    // la señal de que esas columnas no pintaban nada en el nacimiento.
    await swallow(
      supabaseAdmin.from('datasets').update({ last_sync_at: now }).eq('id', datasetId),
    );

    // ── 3. Empty committed SNAPSHOT (establishes v1; items arrive via append) ──
    await swallow(
      supabaseAdmin.from('dataset_transactions').insert({
        dataset_id: datasetId,
        type: 'SNAPSHOT',
        status: 'committed',
        committed_at: now,
        row_count: 0,
        metadata: { source: 'media_set_create', empty: true, transaction_policy: transactionPolicy },
      }),
    );

    // ── 4. Schema version v1 (best-effort) ──
    try {
      await recordSchemaVersion({
        datasetId,
        workspaceId,
        columns: MEDIA_SET_SCHEMA as unknown as Array<Record<string, unknown>>,
        origin: 'parse',
        createdBy: userId ?? null,
      });
    } catch (err) {
      console.warn('[media_set create] recordSchemaVersion failed:', err);
    }

    return NextResponse.json({ file: fileRecord, datasetId }, { status: 201 });
  });
}

/** POST handler for /api/projects/media-set/append — imports files INTO an
 *  EXISTING file-backed dataset (media set OR unstructured dataset; the manifest
 *  shape is shared). Fields (multipart/form-data): datasetId, importType
 *  ('update' | 'snapshot'), file (repeated).
 *    · update   → same-name files overridden, new names added (UPDATE txn)
 *    · snapshot → dataset content entirely replaced (SNAPSHOT txn)
 *  Stale storage blobs are removed and row_count / size_bytes recomputed from
 *  the final manifest. → 200 { datasetId, added, importType }. */
export async function handleFileBackedDatasetAppend(request: NextRequest): Promise<NextResponse> {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { workspaceId } = ctx;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'invalid_multipart' }, { status: 400 });
    }

    const datasetId = (formData.get('datasetId') as string) || '';
    let importType: 'update' | 'snapshot' =
      (formData.get('importType') as string) === 'snapshot' ? 'snapshot' : 'update';
    const files = formData.getAll('file').filter((f): f is File => f instanceof File);
    if (!datasetId) return NextResponse.json({ error: 'datasetId_required' }, { status: 400 });
    if (files.length === 0) {
      return NextResponse.json({ error: 'no_files', message: 'At least one file is required.' }, { status: 400 });
    }
    for (const f of files) {
      if (f.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: 'file_too_large', message: `"${f.name}" exceeds the 250 MB per-item cap.` },
          { status: 413 },
        );
      }
    }

    // RLS-scoped read verifies the dataset is in the caller's workspace before
    // we touch it with the service-role client.
    const { data: ds, error: dsErr } = await supabaseRLS
      .from('datasets')
      .select('id, service, file_id, metadata')
      .eq('id', datasetId)
      .single();
    if (dsErr || !ds) return NextResponse.json({ error: 'dataset_not_found' }, { status: 404 });

    // ── Transaction policy (media sets) ──
    // Stamped by the create wizard on project_files.metadata; absent on
    // upload-created sets → atomic default. It governs the write semantics:
    //   · transactional   → one atomic batch (all-or-nothing), ≤10,000 files.
    //   · transactionless → items committed independently; a failed item is
    //                        skipped, never aborting the batch; no snapshot.
    let policy: 'transactional' | 'transactionless' | null = null;
    // Schema gate: a configured (non-multimodal) media set only accepts files
    // whose format matches its primary + additional input formats. null → no
    // constraint (multimodal media set / unstructured dataset / legacy set).
    let allowedExts: Set<string> | null = null;
    // Config home: the project_files satellite (legacy) or datasets.metadata
    // (warehouse-native, file_id NULL).
    let meta: any = {};
    if (ds.file_id) {
      const { data: pf } = await supabaseAdmin
        .from('project_files').select('metadata').eq('id', ds.file_id).single();
      meta = (pf?.metadata as any) || {};
    } else {
      meta = (ds.metadata as any) || {};
    }
    const tp = meta.transaction_policy;
    policy = tp === 'transactional' ? 'transactional' : tp === 'transactionless' ? 'transactionless' : null;
    if (meta.primary_format && !meta.multimodal) {
      allowedExts = allowedExtsFor(meta.primary_format, meta.additional_formats);
    }

    // Per-file outcomes for the "Upload file" summary. Files that don't match the
    // schema are rejected up front and never uploaded.
    type FileResult = { name: string; status: 'uploaded' | 'failed'; reason?: string; bytes: number };
    const results: FileResult[] = [];
    const accepted: File[] = [];
    for (const f of files) {
      if (allowedExts && !allowedExts.has(extOf(f.name))) {
        results.push({ name: f.name, status: 'failed', reason: 'File does not match the given schema', bytes: f.size });
      } else {
        accepted.push(f);
      }
    }

    if (policy === 'transactional' && accepted.length > 10000) {
      return NextResponse.json(
        { error: 'transaction_limit', message: 'Transactional media sets allow at most 10,000 files per transaction.' },
        { status: 400 },
      );
    }
    // Transactionless has no snapshot concept — a full replace isn't allowed.
    if (policy === 'transactionless') importType = 'update';

    // All submitted files were rejected by the schema gate — nothing to upload.
    if (!accepted.length) {
      return NextResponse.json(
        { datasetId, importType, results, submitted: files.length, uploaded: 0, failed: results.length },
        { status: 200 },
      );
    }

    const prefix = ds.service === 'unstructured_dataset'
      ? KIND_CFG.unstructured_dataset.storagePrefix
      : KIND_CFG.media_set.storagePrefix;
    const uploadedAt = new Date().toISOString();

    const parseRef = (data: any): { storagePath: string | null; bytes: number } => {
      try {
        const ref = typeof data?.media_reference === 'string' ? JSON.parse(data.media_reference) : data?.media_reference;
        return { storagePath: ref?.storagePath ?? null, bytes: Number(ref?.bytes) || 0 };
      } catch { return { storagePath: null, bytes: 0 }; }
    };

    // Existing manifest — drives which rows/blobs the import supersedes and the
    // row_index the new rows continue from.
    const { data: existing } = await supabaseAdmin
      .from('dataset_rows')
      .select('row_index, data')
      .eq('dataset_id', datasetId)
      .order('row_index', { ascending: true });
    const existingRows = (existing || []) as Array<{ row_index: number; data: any }>;

    const maxIndex = existingRows.length ? existingRows[existingRows.length - 1].row_index : -1;
    const startIndex = importType === 'snapshot' ? 0 : maxIndex + 1;

    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    if (!buckets?.some((b) => b.name === BUCKET)) {
      await supabaseAdmin.storage.createBucket(BUCKET, { public: false });
    }

    // Upload bytes + build the new manifest rows. Per-item failure handling is
    // policy-driven: transactionless skips a bad item and keeps going ("failures
    // are limited to an item"); transactional / upload-created is all-or-nothing.
    const uploadedPaths: string[] = [];
    const manifestRows: Array<{ row_index: number; data: Record<string, any> }> = [];
    for (let i = 0; i < accepted.length; i++) {
      const f = accepted[i];
      const filename = safeFilename(f.name);
      const storagePath = `${prefix}/${workspaceId}/${datasetId}/${Date.now()}-${i}-${filename}`;
      try {
        const buffer = Buffer.from(await f.arrayBuffer());
        const { error: upErr } = await supabaseAdmin.storage
          .from(BUCKET)
          .upload(storagePath, buffer, { contentType: f.type || 'application/octet-stream', upsert: false });
        if (upErr) throw new Error(`Storage upload failed for "${filename}": ${upErr.message}`);
        uploadedPaths.push(storagePath);

        const { data: urlData } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(storagePath);
        const url = urlData?.publicUrl || '';
        const mediaItemRid = `ri.mio.main.media-item.${randomUUID()}`;
        manifestRows.push({
          row_index: startIndex + i,
          data: {
            media_reference: JSON.stringify({
              mimeType: f.type || 'application/octet-stream',
              url,
              storagePath,
              bytes: f.size,
              reference: { type: 'mediaSetViewItem', mediaItemRid },
            }),
            media_item_rid: mediaItemRid,
            timestamp: uploadedAt,
            path: filename,
          },
        });
        results.push({ name: f.name, status: 'uploaded', bytes: f.size });
      } catch (err: any) {
        if (policy !== 'transactionless') {
          if (uploadedPaths.length) await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
          return NextResponse.json({ error: 'upload_failed', message: err?.message ?? 'Upload failed' }, { status: 500 });
        }
        results.push({ name: f.name, status: 'failed', reason: 'Upload failed', bytes: f.size });
      }
    }
    if (!manifestRows.length) {
      if (uploadedPaths.length) await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      return NextResponse.json(
        { datasetId, importType, results, submitted: files.length, uploaded: 0, failed: results.length },
        { status: 200 },
      );
    }

    // Which existing rows this import supersedes — keyed on what ACTUALLY landed
    // (a skipped transactionless item must not drop its same-name predecessor).
    const succeededNames = new Set(manifestRows.map((r) => String(r.data.path)));
    const supersededRows = importType === 'snapshot'
      ? existingRows
      : existingRows.filter((r) => succeededNames.has(String(r.data?.path ?? '')));
    const pathsToRemove = supersededRows
      .map((r) => parseRef(r.data).storagePath)
      .filter((p): p is string => !!p);

    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({
        dataset_id: datasetId,
        type: importType === 'snapshot' ? 'SNAPSHOT' : 'UPDATE',
        status: 'open',
        row_count: manifestRows.length,
        metadata: { source: 'file_set_import', importType, item_count: files.length },
      })
      .select('id')
      .single<{ id: string }>();
    if (txnErr || !txn) {
      await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      return NextResponse.json({ error: 'transaction_open_failed', message: txnErr?.message }, { status: 500 });
    }

    // ── Stage 1 Fase 0 write seam — dataset.manifest surface (import) ──
    const importSink = await resolveDatasetRowSink('dataset.manifest', datasetId, {
      workspaceId,
    });

    // A full replace clears the old rows first (the new ones start at index 0).
    if (importType === 'snapshot' && supersededRows.length) {
      await importSink.run({
        postgres: () =>
          swallow(supabaseAdmin.from('dataset_rows').delete().eq('dataset_id', datasetId)),
      });
    }

    const rowsErr = await importSink.run<{ message: string } | null>({
      postgres: async () => {
        const { error } = await supabaseAdmin
          .from('dataset_rows')
          .insert(manifestRows.map((r) => ({ dataset_id: datasetId, transaction_id: txn.id, row_index: r.row_index, data: r.data })));
        return error;
      },
    });
    if (rowsErr) {
      await swallow(supabaseAdmin.from('dataset_transactions').delete().eq('id', txn.id));
      await supabaseAdmin.storage.from(BUCKET).remove(uploadedPaths).catch(() => {});
      return NextResponse.json({ error: 'manifest_rows_failed', message: rowsErr.message }, { status: 500 });
    }

    // An update drops the overridden rows now that their replacements are in
    // (the new rows sit past the old max index, so there is no collision).
    if (importType === 'update' && supersededRows.length) {
      await importSink.run({
        postgres: () =>
          swallow(
            supabaseAdmin.from('dataset_rows').delete().eq('dataset_id', datasetId)
              .in('row_index', supersededRows.map((r) => r.row_index)),
          ),
      });
    }

    // Drop the storage blobs the import superseded.
    if (pathsToRemove.length) await supabaseAdmin.storage.from(BUCKET).remove(pathsToRemove).catch(() => {});

    await supabaseAdmin
      .from('dataset_transactions')
      .update({ status: 'committed', committed_at: new Date().toISOString() })
      .eq('id', txn.id);

    // Recompute row_count + size_bytes from the final manifest (robust to both
    // additions and removals).
    const { data: finalRows } = await supabaseAdmin
      .from('dataset_rows')
      .select('data')
      .eq('dataset_id', datasetId);
    const total = (finalRows || []).reduce((s, r) => s + parseRef(r.data).bytes, 0);
    await supabaseAdmin
      .from('datasets')
      .update({ row_count: (finalRows || []).length, size_bytes: total, last_sync_at: uploadedAt })
      .eq('id', datasetId);

    const uploaded = results.filter((r) => r.status === 'uploaded').length;
    return NextResponse.json(
      { datasetId, importType, results, submitted: files.length, uploaded, failed: results.length - uploaded },
      { status: 200 },
    );
  });
}
