// app/api/sdk/v1/datasets/[nameOrId]/files/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/files
// Auth: Authorization: Bearer <kernel JWT>
// → 200 DatasetFilesResponse
//
// Returns the manifest of a non-tabular (`content_type='file'`)
// dataset together with short-lived signed URLs the kernel uses to
// download the bytes via `Dataset.files().download()`. URLs expire
// after 600 s — long enough for a multi-part HTTP fetch from the
// JupyterHub kernel, short enough that a leaked URL has limited
// lifetime.
//
// Tabular datasets (content_type ∈ {'table','page'}) return
// NOT_A_FILE_DATASET so the SDK can raise a clean error instead of
// pretending an empty manifest.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { DatasetFileEntry, DatasetFilesResponse } from '@/lib/sdk/types';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

const STORAGE_BUCKET = 'dataset-files';
const SIGNED_URL_TTL_SEC = 600; // 10 minutes

interface ManifestRowData {
  filename?: unknown;
  size_bytes?: unknown;
  mime_type?: unknown;
  storage_path?: unknown;
  uploaded_at?: unknown;
}

export const GET = withSdkInstrumentation(
  'GET /datasets/:ref/files',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string }> },
  ) => {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;
  setSdkRequestScope({ workspaceId: auth.claims.ws });

  const { nameOrId } = await params;
  const ref = nameOrId.trim();
  if (!ref) {
    return sdkError('INVALID_INPUT', 'nameOrId is required');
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

  if (ds.contentType !== 'file') {
    return sdkError(
      'NOT_A_FILE_DATASET',
      `Dataset "${ds.name}" is content_type=${ds.contentType ?? 'unknown'}; ` +
        `Dataset.files() is only available for non-tabular (file) datasets.`,
    );
  }

  const __src = await resolveDatasetRowSource('sdk.files.list', ds.id, { workspaceId: auth.claims.ws });
  const { data: rows, error: rowsErr } = await __src.run({
    postgres: () =>
      supabaseAdmin
        .from('dataset_rows')
        .select('row_index, data')
        .eq('dataset_id', ds.id)
        .order('row_index', { ascending: true }),
  });

  if (rowsErr) {
    return sdkError(
      'INTERNAL_ERROR',
      `manifest read failed: ${rowsErr.message}`,
    );
  }

  const files: DatasetFileEntry[] = [];
  for (const r of rows ?? []) {
    const cell = (r as { data: unknown }).data as ManifestRowData | null;
    if (!cell || typeof cell !== 'object') continue;

    const filename = typeof cell.filename === 'string' ? cell.filename : null;
    const storagePath =
      typeof cell.storage_path === 'string' ? cell.storage_path : null;
    if (!filename || !storagePath) continue;

    // Mint a fresh signed URL per request — never persist them.
    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SEC);

    if (signErr || !signed?.signedUrl) {
      return sdkError(
        'INTERNAL_ERROR',
        `signed URL mint failed for ${filename}: ${signErr?.message ?? 'unknown'}`,
      );
    }

    files.push({
      filename,
      sizeBytes:
        typeof cell.size_bytes === 'number' ? cell.size_bytes : 0,
      mimeType:
        typeof cell.mime_type === 'string' ? cell.mime_type : null,
      downloadUrl: signed.signedUrl,
      expiresIn: SIGNED_URL_TTL_SEC,
      uploadedAt:
        typeof cell.uploaded_at === 'string' ? cell.uploaded_at : '',
    });
  }

  const res: DatasetFilesResponse = {
    id: ds.id,
    name: ds.name,
    files,
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
  },
);
