// app/api/sdk/v1/datasets/[nameOrId]/files/batches/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/files/batches
// Auth: Authorization: Bearer <kernel JWT>
// Body: { intentConvertPristine?: boolean }
// → 200 OpenFileBatchResponse
//
// First step of an atomic multi-file upload. Allocates a row in
// sdk_file_batches; subsequent uploads reference the returned
// batchId via /files/batches/{id}/upload, and commit promotes the
// staged files into the manifest in one SQL transaction.
//
// `intentConvertPristine` opts in to the table→file pristine
// conversion at commit time. Set ``true`` only when the kernel
// explicitly wants to repurpose a never-written tabular dataset
// for files.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type {
  OpenFileBatchRequest,
  OpenFileBatchResponse,
} from '@/lib/sdk/types';

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/files/batches',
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

    let body: OpenFileBatchRequest = {};
    try {
      const text = await req.text();
      if (text.trim().length > 0) {
        body = JSON.parse(text) as OpenFileBatchRequest;
      }
    } catch {
      return sdkError('INVALID_INPUT', 'Body is not valid JSON');
    }

    const intentConvertPristine = body?.intentConvertPristine === true;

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

    // Eagerly reject batches against datasets that can't accept files
    // — same posture as legacy /files/upload. The commit RPC re-checks
    // this under FOR UPDATE; the eager check here gives the kernel a
    // clean error before it streams a directory's worth of bytes.
    const isFile = ds.contentType === 'file';
    const isPristineConvertible =
      ds.contentType === 'table' && (ds.rowCount ?? 0) === 0;

    if (!isFile && !(intentConvertPristine && isPristineConvertible)) {
      return sdkError(
        'NOT_A_FILE_DATASET',
        `Dataset "${ds.name}" cannot accept a file batch ` +
          `(content_type=${ds.contentType ?? 'unknown'}, ` +
          `row_count=${ds.rowCount}). ` +
          (isPristineConvertible
            ? 'Pass intentConvertPristine=true to convert it.'
            : 'Use a dataset with content_type="file".'),
      );
    }

    const { data, error } = await supabaseAdmin
      .from('sdk_file_batches')
      .insert({
        dataset_id: ds.id,
        workspace_id: ds.workspaceId,
        status: 'open',
        intent_convert_pristine: intentConvertPristine,
        created_by: auth.claims.sub,
      })
      .select('id, intent_convert_pristine, created_at')
      .single();

    if (error || !data) {
      return sdkError(
        'INTERNAL_ERROR',
        `Failed to open file batch: ${error?.message ?? 'unknown error'}`,
      );
    }

    const res: OpenFileBatchResponse = {
      batchId: String(data.id),
      createdAt: String(data.created_at),
      intentConvertPristine: !!data.intent_convert_pristine,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
