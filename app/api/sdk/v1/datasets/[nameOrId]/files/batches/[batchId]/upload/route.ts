// app/api/sdk/v1/datasets/[nameOrId]/files/batches/[batchId]/upload/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/files/batches/{batchId}/upload
//   multipart/form-data: file (binary), filename (optional override)
// Auth: Authorization: Bearer <kernel JWT>
// Optional: Idempotency-Key header
// → 200 FileBatchUploadResponse
//
// Stages bytes + metadata under an open batch. The bytes are written
// to their canonical Storage path immediately (cheaper than copy-on-
// commit); only the manifest entry stays staged in
// sdk_file_staging until the batch commits.
//
// Re-uploading the same filename within the same batch overwrites
// the previous staged entry (UPSERT in sdk_stage_file_in_batch);
// the previous storage_path is deleted from Storage so we don't
// leak bytes. Same posture as the legacy single-file path.

import { createHash } from 'node:crypto';

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import {
  HEADER_IDEMPOTENCY_KEY,
  isValidIdempotencyKey,
  lookupIdempotency,
  recordIdempotencyResponse,
  tagIdempotencyStatus,
} from '@/lib/sdk/idempotency';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { FileBatchUploadResponse } from '@/lib/sdk/types';

const STORAGE_BUCKET = 'dataset-files';
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 240);
}

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/files/batches/:id/upload',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string; batchId: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    const { nameOrId, batchId } = await params;
    const ref = nameOrId.trim();
    if (!ref) return sdkError('INVALID_INPUT', 'nameOrId is required');
    if (!UUID_RE.test(batchId)) {
      return sdkError('INVALID_INPUT', 'batchId must be a UUID');
    }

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

    // Verify batch ↔ dataset binding before touching Storage. The RPC
    // re-checks under FOR UPDATE; rejecting here gives a cleaner
    // error and saves us a Storage round-trip on a malformed call.
    const { data: batch, error: batchErr } = await supabaseAdmin
      .from('sdk_file_batches')
      .select('id, dataset_id, workspace_id, status')
      .eq('id', batchId)
      .maybeSingle();
    if (batchErr) {
      return sdkError('INTERNAL_ERROR', `Lookup failed: ${batchErr.message}`);
    }
    if (!batch || batch.workspace_id !== auth.claims.ws) {
      return sdkError(
        'TRANSACTION_NOT_FOUND',
        `File batch ${batchId} not found in this workspace`,
      );
    }
    if (batch.dataset_id !== ds.id) {
      return sdkError(
        'TRANSACTION_NOT_FOUND',
        `File batch ${batchId} does not belong to dataset "${ref}"`,
      );
    }
    if (batch.status !== 'open') {
      return sdkError(
        'TRANSACTION_CLOSED',
        `File batch ${batchId} is ${batch.status}; cannot upload more files`,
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

    // Stage path lives under the canonical dataset prefix (not a
    // separate _staging area) so commit doesn't have to move bytes.
    // The manifest only points at this path AFTER the batch commits.
    const storagePath = `${ds.workspaceId}/${ds.id}/${filename}`;
    const mimeType = fileEntry.type || null;
    const buffer = await fileEntry.arrayBuffer();

    // ── Idempotency lookup ──────────────────────────────────────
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
        scope: 'batch-upload',
        scopeId: batchId,
        key: idempotencyKey,
        fingerprint,
        workspaceId: auth.claims.ws,
      });
      if (lookup.outcome === 'conflict') {
        return tagIdempotencyStatus(
          sdkError(
            'IDEMPOTENCY_CONFLICT',
            'Idempotency-Key reused with a different file payload.',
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

    // ── Storage upload ───────────────────────────────────────────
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

    // ── Stage metadata + bump batch counters atomically ─────────
    const { data: stageData, error: stageErr } = await supabaseAdmin.rpc(
      'sdk_stage_file_in_batch',
      {
        p_batch_id: batchId,
        p_workspace_id: auth.claims.ws,
        p_filename: filename,
        p_storage_path: storagePath,
        p_size_bytes: fileEntry.size,
        p_mime_type: mimeType,
      },
    );
    if (stageErr) {
      // Roll back the Storage upload so we don't leak orphan bytes.
      await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([storagePath]);
      return sdkRpcError(stageErr);
    }

    const stageRow = Array.isArray(stageData) ? stageData[0] : stageData;
    const isNewInBatch = !!stageRow?.is_new;
    const previousPath: string | null =
      typeof stageRow?.previous_path === 'string' ? stageRow.previous_path : null;

    // If we overwrote a previously-staged filename within this batch,
    // delete the orphan blob from Storage. Best-effort — a failure
    // here logs but doesn't fail the user's upload.
    if (!isNewInBatch && previousPath && previousPath !== storagePath) {
      try {
        await supabaseAdmin.storage.from(STORAGE_BUCKET).remove([previousPath]);
      } catch (err) {
        console.warn('[sdk-batch-upload] orphan cleanup failed:', err);
      }
    }

    const totalFiles = Number(stageRow?.total_files ?? 0);
    const totalBytes = Number(stageRow?.total_bytes ?? 0);
    const uploadedAt = new Date().toISOString();

    const res: FileBatchUploadResponse = {
      batchId,
      file: {
        filename,
        sizeBytes: fileEntry.size,
        mimeType,
        storagePath,
        uploadedAt,
      },
      isNewInBatch,
      totalFilesInBatch: totalFiles,
      totalBytesInBatch: totalBytes,
    };

    const response = NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });

    if (idempotencyKey && fingerprint) {
      void recordIdempotencyResponse({
        scope: 'batch-upload',
        scopeId: batchId,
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
