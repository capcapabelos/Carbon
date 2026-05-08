// app/api/sdk/v1/datasets/[nameOrId]/files/batches/[batchId]/abort/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/files/batches/{batchId}/abort
// Auth: Authorization: Bearer <kernel JWT>
// → 200 AbortFileBatchResponse
//
// Discards every file staged under the batch. The RPC marks the
// batch aborted and returns the storage paths of the staged blobs;
// this handler then deletes them from Storage best-effort. A failed
// Storage delete logs a warning but doesn't fail the abort —
// orphan-batch reaper sweeps any leftovers later.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { AbortFileBatchResponse } from '@/lib/sdk/types';

const STORAGE_BUCKET = 'dataset-files';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Supabase Storage's remove() can accept a long list but we cap to
// avoid a single 50MB request body. Most batches are <100 files.
const STORAGE_REMOVE_BATCH = 200;

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/files/batches/:id/abort',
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
    setSdkRequestScope({ datasetId: resolved.dataset.id });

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
    if (batch.dataset_id !== resolved.dataset.id) {
      return sdkError(
        'TRANSACTION_NOT_FOUND',
        `File batch ${batchId} does not belong to dataset "${ref}"`,
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      'sdk_abort_file_batch',
      {
        p_batch_id: batchId,
        p_workspace_id: auth.claims.ws,
      },
    );

    if (error) return sdkRpcError(error);

    const paths: string[] = (Array.isArray(data) ? data : [])
      .map((r) => (r && typeof r === 'object' ? r.storage_path : null))
      .filter((p): p is string => typeof p === 'string' && p.length > 0);

    // Delete staged blobs best-effort. The reaper picks up anything
    // we miss here.
    for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH) {
      const slice = paths.slice(i, i + STORAGE_REMOVE_BATCH);
      try {
        await supabaseAdmin.storage.from(STORAGE_BUCKET).remove(slice);
      } catch (err) {
        console.warn(
          '[sdk-batch-abort] storage cleanup partial failure:',
          err,
        );
      }
    }

    const res: AbortFileBatchResponse = {
      aborted: true,
      storagePathsDiscarded: paths,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
