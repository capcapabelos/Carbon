// app/api/sdk/v1/datasets/[nameOrId]/rows/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/rows?limit=&offset=
// Auth: Authorization: Bearer <kernel JWT>
// → 200 DatasetRowsResponse
//
// Materialise dataset rows for the kernel. Pagination is
// offset-based; the Python SDK pages by 10k until `hasMore` flips.
//
// Phase 2 detail: the writer (lib/workers/polling/dataset-writer.ts)
// UPSERTs on (dataset_id, row_index), so at any moment the table
// holds rows from the latest transaction only. We therefore don't
// filter by transaction_id — there's exactly one to pick from. The
// `transactionId` field in the response is taken from the rows
// themselves (first row of the page), so a Python caller that wants
// to detect mid-flight conflicts on a later write can compare it
// against the txn id their own commit returned. Phase 3 introduces
// `datasets.current_transaction_id` and this becomes a clean lookup.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { normalizeColumns } from '@/lib/sdk/columnTypes';
import { sdkError } from '@/lib/sdk/error';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { DatasetRow, DatasetRowsResponse } from '@/lib/sdk/types';

const DEFAULT_LIMIT = 10_000;
const MAX_LIMIT = 100_000;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  const { nameOrId } = await params;
  const ref = nameOrId.trim();
  if (!ref) {
    return sdkError('INVALID_INPUT', 'nameOrId is required');
  }

  const url = new URL(req.url);
  const rawLimit = url.searchParams.get('limit');
  const rawOffset = url.searchParams.get('offset');
  const limit = rawLimit !== null ? Number(rawLimit) : DEFAULT_LIMIT;
  const offset = rawOffset !== null ? Number(rawOffset) : 0;
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0 || limit > MAX_LIMIT) {
    return sdkError('INVALID_INPUT', `limit must be an integer in [1, ${MAX_LIMIT}]`);
  }
  if (!Number.isFinite(offset) || !Number.isInteger(offset) || offset < 0) {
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
      'Dataset is not in the kernel\'s workspace',
    );
  }
  const ds = resolved.dataset;

  // Fetch one extra row beyond the requested limit to compute hasMore
  // without a second COUNT round-trip.
  const rangeFrom = offset;
  const rangeTo = offset + limit; // inclusive — yields up to limit+1 rows
  const { data, error } = await supabaseAdmin
    .from('dataset_rows')
    .select('row_index, transaction_id, data')
    .eq('dataset_id', ds.id)
    .order('row_index', { ascending: true })
    .range(rangeFrom, rangeTo);

  if (error) {
    return sdkError('INTERNAL_ERROR', `dataset_rows read failed: ${error.message}`);
  }

  const list = data ?? [];
  const hasMore = list.length > limit;
  const trimmed = hasMore ? list.slice(0, limit) : list;

  const rows: DatasetRow[] = trimmed.map((r) => {
    const cell = (r as { data: unknown }).data;
    return cell && typeof cell === 'object' ? (cell as DatasetRow) : {};
  });
  const transactionId =
    trimmed.length > 0
      ? String((trimmed[0] as { transaction_id: unknown }).transaction_id ?? '')
      : '';

  const res: DatasetRowsResponse = {
    id: ds.id,
    name: ds.name,
    schema: normalizeColumns(ds.schema),
    rows,
    rowCount: ds.rowCount,
    hasMore,
    transactionId,
    pagination: { limit, offset },
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
