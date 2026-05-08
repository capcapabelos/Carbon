// app/api/sdk/v1/datasets/[nameOrId]/versions/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/versions?limit=&offset=
// Auth: Authorization: Bearer <kernel JWT>
// → 200 DatasetVersionsResponse
//
// Lists committed transactions for the dataset, newest first. Powers
// `Dataset.versions()` in the Python SDK — used for "which write
// produced the data I'm reading right now?" diagnostics.
//
// Open and aborted transactions are filtered out: only committed
// rows count as "history". The migration's backfill never inserts
// dataset_transactions rows, so datasets that pre-date the SDK
// return an empty list here even if they have a non-null
// `current_transaction_id` (that points at a polling-sync txn id
// the SDK never opened).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type {
  DatasetVersion,
  DatasetVersionsResponse,
  SdkTransactionMode,
} from '@/lib/sdk/types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

export const GET = withSdkInstrumentation(
  'GET /datasets/:ref/versions',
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

  const url = new URL(req.url);
  const rawLimit = url.searchParams.get('limit');
  const rawOffset = url.searchParams.get('offset');
  const limit = rawLimit !== null ? Number(rawLimit) : DEFAULT_LIMIT;
  const offset = rawOffset !== null ? Number(rawOffset) : 0;
  if (!Number.isInteger(limit) || limit <= 0 || limit > MAX_LIMIT) {
    return sdkError(
      'INVALID_INPUT',
      `limit must be an integer in [1, ${MAX_LIMIT}]`,
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return sdkError('INVALID_INPUT', 'offset must be a non-negative integer');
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

  // Fetch one extra row beyond the requested limit so we can report
  // hasMore without a separate COUNT round-trip.
  const { data, error } = await supabaseAdmin
    .from('sdk_dataset_transactions')
    .select('id, mode, row_count, created_at, committed_at, created_by')
    .eq('dataset_id', resolved.dataset.id)
    .eq('status', 'committed')
    .order('committed_at', { ascending: false })
    .range(offset, offset + limit);

  if (error) {
    return sdkError(
      'INTERNAL_ERROR',
      `dataset_transactions read failed: ${error.message}`,
    );
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;

  const versions: DatasetVersion[] = trimmed.map((r) => ({
    transactionId: String(r.id),
    createdAt: String(r.created_at),
    committedAt: String(r.committed_at),
    createdBy: r.created_by ?? null,
    rowCount: typeof r.row_count === 'number' ? r.row_count : 0,
    mode: (r.mode as SdkTransactionMode) ?? 'replace',
  }));

  const res: DatasetVersionsResponse = {
    versions,
    hasMore,
    pagination: { limit, offset },
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
  },
);
