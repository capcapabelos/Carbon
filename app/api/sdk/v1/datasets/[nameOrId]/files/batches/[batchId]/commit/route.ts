// app/api/sdk/v1/datasets/[nameOrId]/files/batches/[batchId]/commit/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/files/batches/{batchId}/commit
// Auth: Authorization: Bearer <kernel JWT>
// → 200 CommitFileBatchResponse
//
// Atomically promotes every file staged under the batch into the
// dataset's manifest. The RPC handles:
//   · pristine table→file conversion (when intentConvertPristine + a
//     pristine tabular dataset);
//   · UPSERT of dataset_rows manifest entries by filename;
//   · datasets.row_count / last_committed_at update;
//   · schema version emit (only on conversion).
//
// Rejection lane: if the dataset can't accept files (content_type=
// 'page', or table with rows + no convert intent), the RPC returns
// ok=false / reason='NOT_A_FILE_DATASET' and the batch stays open
// so the caller can abort + clean up the staged Storage objects.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { CommitFileBatchResponse } from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/files/batches/:id/commit',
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

    // Verify batch ↔ dataset binding before the RPC. Same posture
    // as the txn commit endpoint.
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
      'sdk_commit_file_batch',
      {
        p_batch_id: batchId,
        p_workspace_id: auth.claims.ws,
        p_actor: auth.claims.sub ?? null,
      },
    );

    if (error) return sdkRpcError(error);

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return sdkError(
        'INTERNAL_ERROR',
        'sdk_commit_file_batch returned no row',
      );
    }

    if (row.ok === false && row.reason === 'NOT_A_FILE_DATASET') {
      return sdkError(
        'NOT_A_FILE_DATASET',
        `Dataset cannot accept this batch — abort and try again with a file-typed dataset.`,
      );
    }

    if (row.ok === false) {
      return sdkError(
        'INTERNAL_ERROR',
        `commit RPC returned ok=false reason=${row.reason ?? 'unknown'}`,
      );
    }

    const res: CommitFileBatchResponse = {
      batchId,
      committedAt: String(row.committed_at ?? new Date().toISOString()),
      totalFiles: Number(row.total_files ?? 0),
      totalSizeBytes: Number(row.total_bytes ?? 0),
      converted: !!row.converted,
      schemaVersionId:
        row.schema_version_id != null
          ? String(row.schema_version_id)
          : null,
      schemaVersionIsNew: !!row.schema_version_is_new,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
