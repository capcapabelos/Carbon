// app/api/sdk/v1/datasets/[nameOrId]/files/upload/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/files/upload  (multipart/form-data)
//   fields: file (single binary, ≤100 MB)
//           filename (optional override; defaults to file.name)
// Auth: Authorization: Bearer <kernel JWT>
// → 200 FileUploadResponse
//
// The kernel-side counterpart of the user-driven "From computer"
// upload. Backs `Dataset.upload_directory(path)` in the Python SDK,
// which iterates a local directory and POSTs each file here in turn.
//
// Three accepted dataset states:
//   a) content_type='file'   →  append/replace by filename. Storage
//                                upload uses upsert=true; the manifest
//                                row is UPSERTed on filename match.
//                                Idempotent on rerun.
//   b) content_type='table' + row_count=0  →  promote pristine
//                                tabular dataset to 'file': seed the
//                                manifest schema (filename, size_bytes,
//                                mime_type, storage_path, uploaded_at),
//                                flip storage_backend, emit
//                                origin='sdk' schema version. The
//                                response carries `converted: true` so
//                                the SDK can log a one-time notice.
//   c) content_type='table' + row_count>0  →  400 NOT_A_FILE_DATASET.
//                                Tabular rows would be discarded by
//                                the schema flip; refuse and tell the
//                                user to start a fresh dataset for
//                                files.
//
// Tenancy: kernel JWT's `ws` claim is the only workspace this
// endpoint can reach; resolveDatasetForKernel rejects cross-workspace
// UUIDs with WORKSPACE_MISMATCH (403).

import { NextRequest, NextResponse } from 'next/server';
import { listManifest, appendManifest, deleteManifestPositions } from '@/lib/datasets/file-manifest';

import { createHash } from 'node:crypto';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { resolveDatasetRowSink } from '@/lib/lakehouse/write-router';
import {
  HEADER_IDEMPOTENCY_KEY,
  isValidIdempotencyKey,
  lookupIdempotency,
  recordIdempotencyResponse,
  tagIdempotencyStatus,
} from '@/lib/sdk/idempotency';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import type { FileUploadResponse } from '@/lib/sdk/types';

const STORAGE_BUCKET = 'dataset-files';
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const MANIFEST_SCHEMA = [
  { name: 'filename',     type: 'String',    nullable: false },
  { name: 'size_bytes',   type: 'Long',      nullable: false },
  { name: 'mime_type',    type: 'String',    nullable: true  },
  { name: 'storage_path', type: 'String',    nullable: false },
  { name: 'uploaded_at',  type: 'Timestamp', nullable: false },
];

interface ManifestRow {
  id: string;
  row_index: number;
  data: {
    filename?: unknown;
    size_bytes?: unknown;
    [k: string]: unknown;
  } | null;
}

function safeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 240);
}

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/files/upload',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string }> },
  ) => {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;
  setSdkRequestScope({ workspaceId: auth.claims.ws });

  const { nameOrId } = await params;
  const ref = nameOrId.trim();
  if (!ref) return sdkError('INVALID_INPUT', 'nameOrId is required');

  const resolved = await resolveDatasetForKernel(ref, auth.claims.ws);
  if (resolved.kind === 'not_found') {
    return sdkError(
      'DATASET_NOT_FOUND',
      `No dataset matching "${ref}" in this workspace`,
    );
  }
  if (resolved.kind === 'workspace_mismatch') {
    return sdkError(
      'WORKSPACE_MISMATCH',
      "Dataset is not in the kernel's workspace",
    );
  }
  const ds = resolved.dataset;
  setSdkRequestScope({ datasetId: ds.id });

  // ── Decide whether this dataset can accept files.
  const isFileDataset = ds.contentType === 'file';
  const isPristine = (ds.rowCount ?? 0) === 0;

  if (!isFileDataset && !isPristine) {
    return sdkError(
      'NOT_A_FILE_DATASET',
      `Dataset "${ds.name}" holds ${ds.rowCount} tabular row(s). ` +
        `upload_directory would discard them; create a fresh dataset ` +
        `for files instead.`,
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return sdkError('INVALID_INPUT', 'invalid multipart body');
  }

  const fileEntry = formData.get('file');
  if (!(fileEntry instanceof File)) {
    return sdkError('INVALID_INPUT', 'No file received');
  }

  const explicit = formData.get('filename');
  const filename = safeFilename(
    typeof explicit === 'string' && explicit.trim()
      ? explicit.trim()
      : fileEntry.name,
  );

  if (fileEntry.size > MAX_FILE_BYTES) {
    return sdkError(
      'INVALID_INPUT',
      `File exceeds 100 MB cap (got ${(fileEntry.size / 1024 / 1024).toFixed(1)} MB).`,
    );
  }
  if (fileEntry.size === 0) {
    return sdkError('INVALID_INPUT', 'File is empty.');
  }

  const storagePath = `${ds.workspaceId}/${ds.id}/${filename}`;
  const uploadedAt = new Date().toISOString();
  const mimeType = fileEntry.type || null;

  // ── Storage upload. Upsert so re-running the same upload_directory
  //    overwrites the bytes cleanly instead of erroring.
  const buffer = await fileEntry.arrayBuffer();

  // ── Idempotency lookup (Phase 2.1) ───────────────────────────
  // Fingerprint covers everything that semantically defines the
  // upload: dataset target, filename, byte content, declared mime.
  // A retried upload with identical parameters returns the cached
  // response; storage and manifest don't double-write.
  const idempotencyKey = req.headers.get(HEADER_IDEMPOTENCY_KEY);
  let fingerprint: string | null = null;
  if (idempotencyKey) {
    if (!isValidIdempotencyKey(idempotencyKey)) {
      return sdkError(
        'INVALID_INPUT',
        'Idempotency-Key must be 8-128 chars of [A-Za-z0-9_.-]',
      );
    }
    fingerprint = createHash('sha256')
      .update(filename)
      .update('|')
      .update(String(fileEntry.size))
      .update('|')
      .update(mimeType ?? '')
      .update('|')
      .update(new Uint8Array(buffer))
      .digest('hex');

    const lookup = await lookupIdempotency({
      scope: 'upload',
      scopeId: ds.id,
      key: idempotencyKey,
      fingerprint,
      workspaceId: auth.claims.ws,
    });
    if (lookup.outcome === 'conflict') {
      return tagIdempotencyStatus(
        sdkError(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key reused with a different file payload. ' +
            'Use a fresh key for the new upload.',
        ),
        'conflict',
      );
    }
    if (lookup.outcome === 'hit' && lookup.cachedResponse) {
      return tagIdempotencyStatus(
        NextResponse.json(lookup.cachedResponse.body, {
          status: lookup.cachedResponse.statusCode,
          headers: { 'Cache-Control': 'no-store, max-age=0' },
        }),
        'replayed',
      );
    }
  }

  const { error: upErr } = await supabaseAdmin.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, buffer, {
      contentType: mimeType ?? 'application/octet-stream',
      upsert: true,
    });

  if (upErr) {
    return sdkError(
      'INTERNAL_ERROR',
      `storage upload failed: ${upErr.message}`,
    );
  }

  // ── Manifest UPSERT keyed by filename. We don't have a unique
  //    constraint on (dataset_id, data->>filename) so we look up
  //    explicitly and either UPDATE or INSERT.
  // D-2 - El manifiesto es INDEX. Se direcciona por `filename`, que es la identidad
  // real del fichero dentro del manifiesto.
  let manifest: Array<{ row_index: number; data: any }> = [];
  let lookupErr: { message: string } | null = null;
  try {
    manifest = await listManifest(ds.id);
  } catch (e: any) {
    lookupErr = { message: e?.message ?? 'manifest read failed' };
  }
  const existing = manifest.find((m) => m.data?.filename === filename) ?? null;

  if (lookupErr) {
    return sdkError(
      'INTERNAL_ERROR',
      `manifest lookup failed: ${lookupErr.message}`,
    );
  }

  const manifestPayload = {
    filename,
    size_bytes: fileEntry.size,
    mime_type: mimeType,
    storage_path: storagePath,
    uploaded_at: uploadedAt,
  };

  let replaced = false;

  if (existing) {
    let updErr: { message: string } | null = null;
    try {
      await deleteManifestPositions(ds.id, [existing.row_index]);
      await appendManifest(ds.id, auth.claims.ws, [
        { row_index: existing.row_index, data: manifestPayload },
      ]);
    } catch (e: any) {
      updErr = { message: e?.message ?? 'manifest update failed' };
    }
    if (updErr) {
      return sdkError(
        'INTERNAL_ERROR',
        `manifest update failed: ${updErr.message}`,
      );
    }
    replaced = true;
  } else {
    // Siguiente posicion del manifiesto.
    const maxRow = manifest.length ? manifest[manifest.length - 1] : null;
    const maxErr = null as { message: string } | null;
    if (maxErr) {
      return sdkError(
        'INTERNAL_ERROR',
        `manifest scan failed: ${maxErr.message}`,
      );
    }
    const nextIndex = (maxRow?.row_index ?? -1) + 1;

    // The legacy FK on dataset_rows.transaction_id was dropped in
    // 20260633; any UUID is accepted. We mint one per upload so each
    // file's append is traceable in audit queries (group by it).
    const txnId = crypto.randomUUID();

    // ── Stage 1 Fase 0 write seam — dataset.manifest surface ──
    const manifestSink = await resolveDatasetRowSink('dataset.manifest', ds.id, {
      workspaceId: ds.workspaceId,
    });
    const insErr = await manifestSink.run<{ message: string } | null>({
      postgres: async () => {
        try {
          await appendManifest(ds.id, auth.claims.ws, [
            { row_index: nextIndex, data: manifestPayload },
          ]);
          return null;
        } catch (e: any) {
          return { message: e?.message ?? 'manifest append failed' };
        }
      },
    });
    if (insErr) {
      // Roll back the storage upload so we don't leave bytes without
      // a manifest entry.
      await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([storagePath]);
      return sdkError(
        'INTERNAL_ERROR',
        `manifest insert failed: ${insErr.message}`,
      );
    }
  }

  // ── Recompute totals from the manifest (cheap; non-tabular
  //    datasets are typically O(N)<100 entries).
  const allRows = await listManifest(ds.id);
  const totalFiles = allRows.length;
  const totalBytes = (allRows ?? []).reduce((sum, r) => {
    const cell = (r as { data: ManifestRow['data'] }).data;
    const v = cell && typeof cell === 'object' ? cell.size_bytes : null;
    return sum + (typeof v === 'number' ? v : 0);
  }, 0);

  // ── Update datasets row. If we converted a pristine tabular dataset
  //    to file, also flip content_type, storage_backend and seed the
  //    manifest schema.
  const converted = !isFileDataset;

  const updates: Record<string, unknown> = {
    row_count:     totalFiles,
    size_bytes:    totalBytes,
    last_sync_at:  uploadedAt,
  };

  if (converted) {
    updates.content_type     = 'file';
    updates.storage_backend  = 'supabase_storage';
    updates.schema           = MANIFEST_SCHEMA;
    updates.column_count     = MANIFEST_SCHEMA.length;
  }

  const { error: dsUpdErr } = await supabaseAdmin
    .from('datasets')
    .update(updates)
    .eq('id', ds.id);
  if (dsUpdErr) {
    // Don't fail the whole upload — the bytes + manifest are durable;
    // only the dataset's denormalized counters drift. Warn server-side
    // so we notice if it's systemic.
    console.warn(
      '[sdk-upload] datasets row update failed for',
      ds.id,
      dsUpdErr.message,
    );
  }

  if (converted) {
    // Emit the schema-version event so downstream consumers see the
    // table→file conversion. Best-effort: the SDK call succeeded
    // even if the version registry write fails.
    try {
      await recordSchemaVersion({
        datasetId:   ds.id,
        workspaceId: ds.workspaceId,
        columns:     MANIFEST_SCHEMA,
        origin:      'sdk',
        createdBy:   auth.claims.sub,
      });
    } catch (err) {
      console.warn('[sdk-upload] recordSchemaVersion failed:', err);
    }
  }

  const res: FileUploadResponse = {
    file: {
      filename,
      sizeBytes:   fileEntry.size,
      mimeType,
      storagePath,
      uploadedAt,
    },
    totalFiles,
    totalSizeBytes: totalBytes,
    converted,
    replaced,
  };
  const response = NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });

  if (idempotencyKey && fingerprint) {
    void recordIdempotencyResponse({
      scope: 'upload',
      scopeId: ds.id,
      key: idempotencyKey,
      fingerprint,
      workspaceId: auth.claims.ws,
      statusCode: 200,
      body: res as unknown as Record<string, unknown>,
    });
    return tagIdempotencyStatus(response, 'stored');
  }
  return response;
  },
);
