// app/api/sdk/v1/datasets/[nameOrId]/transactions/[txnId]/rows/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions/{txnId}/rows
// Auth: Authorization: Bearer <kernel JWT>
// Body: { rows: Record<string, unknown>[] }   // 10k recommended per call
// Optional: Idempotency-Key header for retry-safe writes (Phase 2.1)
// → 200 AppendRowsResponse { transactionId, rowsWritten, totalSoFar }
//
// Buffers rows server-side under the open transaction. Indexes are
// assigned atomically by the sdk_append_dataset_rows RPC; the client
// does not pick row_indexes. Calling /rows after the transaction was
// committed or aborted returns 409 TRANSACTION_CLOSED.
//
// Idempotency (Phase 2.1):
//   When the caller sends ``Idempotency-Key: <opaque>``, the server
//   caches the response by (txn_id, key, sha256(rows)) for 24h. A
//   replayed request returns the cached response with
//   ``X-Idempotency-Key-Status: replayed``; the RPC does NOT run a
//   second time, so retry-safe by construction.
//   Same key with a different body returns 409 IDEMPOTENCY_CONFLICT
//   — that's a caller bug.
//
// We verify the txn belongs to the dataset in the URL path AND to
// the kernel's workspace before forwarding to the RPC. Belt and
// suspenders: the RPC also verifies workspace, but rejecting at the
// HTTP layer gives a clearer error code (TRANSACTION_NOT_FOUND vs
// TRANSACTION_CLOSED) when the path is malformed.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import {
  HEADER_IDEMPOTENCY_KEY,
  fingerprintJsonBody,
  isValidIdempotencyKey,
  lookupIdempotency,
  recordIdempotencyResponse,
  tagIdempotencyStatus,
} from '@/lib/sdk/idempotency';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type {
  AppendRowsRequest,
  AppendRowsResponse,
} from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_ROWS_PER_BATCH = 100_000;

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/transactions/:tx/rows',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string; txnId: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    const { nameOrId, txnId } = await params;
    const ref = nameOrId.trim();
    if (!ref) return sdkError('INVALID_INPUT', 'nameOrId is required');
    if (!UUID_RE.test(txnId)) {
      return sdkError('INVALID_INPUT', 'txnId must be a UUID');
    }

    let body: AppendRowsRequest;
    try {
      body = (await req.json()) as AppendRowsRequest;
    } catch {
      return sdkError('INVALID_INPUT', 'Body is not valid JSON');
    }

    if (!Array.isArray(body?.rows)) {
      return sdkError('INVALID_INPUT', 'Body must include rows: []');
    }
    if (body.rows.length > MAX_ROWS_PER_BATCH) {
      return sdkError(
        'INVALID_INPUT',
        `Batch size ${body.rows.length} exceeds max ${MAX_ROWS_PER_BATCH}. Split the call.`,
      );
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

    // Verify txn ↔ dataset binding before the RPC. This catches the
    // "client sent the wrong dataset in the URL" case with the right
    // error code; the RPC itself only checks workspace.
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

    // ── Idempotency lookup (Phase 2.1) ───────────────────────────
    // Header is optional — legacy SDKs without it execute every
    // request unconditionally. With it, dedup by (txn_id, key) +
    // body fingerprint.
    const idempotencyKey = req.headers.get(HEADER_IDEMPOTENCY_KEY);
    const fingerprint = fingerprintJsonBody({ rows: body.rows });

    if (idempotencyKey) {
      if (!isValidIdempotencyKey(idempotencyKey)) {
        return sdkError(
          'INVALID_INPUT',
          'Idempotency-Key must be 8-128 chars of [A-Za-z0-9_.-]',
        );
      }
      const lookup = await lookupIdempotency({
        scope: 'append',
        scopeId: txnId,
        key: idempotencyKey,
        fingerprint,
        workspaceId: auth.claims.ws,
      });
      if (lookup.outcome === 'conflict') {
        return tagIdempotencyStatus(
          sdkError(
            'IDEMPOTENCY_CONFLICT',
            'Idempotency-Key reused with a different request body. ' +
              'Use a fresh key for the new payload.',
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

    const { data, error } = await supabaseAdmin.rpc('sdk_append_dataset_rows', {
      p_txn_id: txnId,
      p_workspace_id: auth.claims.ws,
      p_rows: body.rows,
    });

    if (error) return sdkRpcError(error);

    // RPC returns a TABLE → array of one row.
    const row = Array.isArray(data) ? data[0] : data;
    const rowsWritten = Number(row?.rows_written ?? 0);
    const totalSoFar = Number(row?.total_so_far ?? 0);

    const res: AppendRowsResponse = {
      transactionId: txnId,
      rowsWritten,
      totalSoFar,
    };

    const response = NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });

    if (idempotencyKey) {
      // Cache async-aware: a slow write to sdk_idempotency_keys
      // shouldn't push out the user's response. Fire-and-forget.
      void recordIdempotencyResponse({
        scope: 'append',
        scopeId: txnId,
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
