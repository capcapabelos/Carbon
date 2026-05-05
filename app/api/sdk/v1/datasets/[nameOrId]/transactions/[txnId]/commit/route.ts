// app/api/sdk/v1/datasets/[nameOrId]/transactions/[txnId]/commit/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions/{txnId}/commit
// Auth: Authorization: Bearer <kernel JWT>
// → 200 CommitTransactionResponse
//   { transactionId, committedAt, totalRows, previousTransactionId }
//
// Atomic swap: the RPC clears existing dataset_rows for the dataset,
// inserts everything staged under this txn, updates the dataset's
// `current_transaction_id` pointer, and marks the txn as committed.
// All in one DB transaction — either every row lands or none do.
//
// After commit, the txn is closed. Subsequent /rows or /abort calls
// return 409 TRANSACTION_CLOSED.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { CommitTransactionResponse } from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; txnId: string }> },
) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  const { nameOrId, txnId } = await params;
  const ref = nameOrId.trim();
  if (!ref) return sdkError('INVALID_INPUT', 'nameOrId is required');
  if (!UUID_RE.test(txnId)) {
    return sdkError('INVALID_INPUT', 'txnId must be a UUID');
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

  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('sdk_dataset_transactions')
    .select('id, dataset_id, workspace_id, status')
    .eq('id', txnId)
    .maybeSingle();
  if (txnErr) {
    return sdkError('INTERNAL_ERROR', `Lookup failed: ${txnErr.message}`);
  }
  if (!txn || txn.workspace_id !== auth.claims.ws) {
    return sdkError(
      'TRANSACTION_NOT_FOUND',
      `Transaction ${txnId} not found in this workspace`,
    );
  }
  if (txn.dataset_id !== resolved.dataset.id) {
    return sdkError(
      'TRANSACTION_NOT_FOUND',
      `Transaction ${txnId} does not belong to dataset "${ref}"`,
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    'sdk_commit_dataset_transaction',
    {
      p_txn_id: txnId,
      p_workspace_id: auth.claims.ws,
    },
  );

  if (error) return sdkRpcError(error);

  const row = Array.isArray(data) ? data[0] : data;
  const res: CommitTransactionResponse = {
    transactionId: String(row?.transaction_id ?? txnId),
    committedAt: String(row?.committed_at ?? new Date().toISOString()),
    totalRows: Number(row?.total_rows ?? 0),
    previousTransactionId: row?.previous_transaction_id
      ? String(row.previous_transaction_id)
      : null,
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
