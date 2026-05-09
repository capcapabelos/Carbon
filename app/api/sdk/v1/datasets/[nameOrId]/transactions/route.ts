// app/api/sdk/v1/datasets/[nameOrId]/transactions/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions
// Auth: Authorization: Bearer <kernel JWT>
// Body: {
//   mode: "replace",
//   validation?: "strict" | "evolve",
//   expectedCurrentTransactionId?: string | null
// }
// → 200 OpenTransactionResponse
//
// First step of an SDK write. Allocates a transaction row in
// sdk_dataset_transactions; the txn id flows back to the kernel
// and is the path-segment for subsequent /rows /commit /abort calls.
//
// v1 only accepts `mode: "replace"`. Future modes ("append",
// "incremental") would relax the commit-side DELETE; reserved.
//
// `validation` selects the schema policy at commit (Phase 4):
//   · 'strict' (default) — staged shape must match datasets.schema
//                          within compatGroup tolerance.
//   · 'evolve'           — staged shape advances datasets.schema and
//                          emits a new schema version.
//
// `expectedCurrentTransactionId` (Phase 1.2 hardening) is the
// optimistic-lock pin: when set, the commit RPC refuses to swap if
// the dataset's `current_transaction_id` no longer equals it. Stored
// on the txn row so the kernel doesn't need to re-supply at commit
// time. ``null`` / omitted → legacy "clobber whatever's there".

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type {
  OpenTransactionRequest,
  OpenTransactionResponse,
} from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/transactions',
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

    let body: OpenTransactionRequest;
    try {
      body = (await req.json()) as OpenTransactionRequest;
    } catch {
      return sdkError('INVALID_INPUT', 'Body is not valid JSON');
    }

    const mode = body?.mode;
    if (mode !== 'replace') {
      return sdkError(
        'INVALID_INPUT',
        `mode must be "replace" (got ${JSON.stringify(mode)}). "append" is reserved for a future release.`,
      );
    }

    const validation = body?.validation ?? 'strict';
    if (
      validation !== 'strict' &&
      validation !== 'strict-full' &&
      validation !== 'evolve'
    ) {
      return sdkError(
        'INVALID_INPUT',
        `validation must be "strict", "strict-full", or "evolve" (got ${JSON.stringify(validation)}).`,
      );
    }

    // Optimistic-lock pin. Accept null/undefined as "no expectation",
    // a UUID as "must equal this", and reject anything else as
    // INVALID_INPUT — we don't want to silently degrade by storing
    // garbage in the column.
    const rawExpected = body?.expectedCurrentTransactionId;
    let expectedCurrentTxnId: string | null = null;
    if (rawExpected !== undefined && rawExpected !== null && rawExpected !== '') {
      if (typeof rawExpected !== 'string' || !UUID_RE.test(rawExpected)) {
        return sdkError(
          'INVALID_INPUT',
          'expectedCurrentTransactionId must be a UUID, null, or omitted.',
        );
      }
      expectedCurrentTxnId = rawExpected;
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

    // ── Branch-aware routing (Phase 7) ───────────────────────────
    // When the kernel JWT carries a `br` claim, route through the
    // branch-aware RPC that validates branch state and tags the
    // transaction with the correct branch_id. When `br` is absent
    // (legacy token), fall back to the direct insert (unchanged).
    const branchId = auth.claims.br;

    if (branchId) {
      // ── Branch path: call sdk_open_branch_transaction RPC ──────
      const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
        'sdk_open_branch_transaction',
        {
          p_dataset_ref: ref,
          p_branch_id: branchId,
          p_workspace_id: auth.claims.ws,
          p_validation_mode: validation,
          p_expected_current_txn_id: expectedCurrentTxnId,
          p_actor: auth.claims.sub,
        },
      );

      if (rpcError) {
        // Map RPC error messages to SDK error codes.
        const msg = rpcError.message ?? '';
        if (msg.includes('DATASET_NOT_FOUND')) {
          return sdkError('DATASET_NOT_FOUND', `No dataset matching "${ref}" in this workspace`);
        }
        if (msg.includes('BRANCH_NOT_FOUND')) {
          return sdkError('BRANCH_NOT_FOUND', `Branch ${branchId} not found`);
        }
        if (msg.includes('WORKSPACE_MISMATCH')) {
          return sdkError('WORKSPACE_MISMATCH', 'Branch belongs to a different workspace');
        }
        if (msg.includes('BRANCH_NOT_ACTIVE')) {
          return sdkError('BRANCH_NOT_ACTIVE', `Branch is not active — cannot open transaction`);
        }
        return sdkError(
          'INTERNAL_ERROR',
          `Failed to open branch transaction: ${msg || 'unknown error'}`,
        );
      }

      // The RPC returns a sdk_dataset_transactions row directly.
      const txn = rpcData;
      if (!txn) {
        return sdkError('INTERNAL_ERROR', 'sdk_open_branch_transaction returned no row');
      }

      const res: OpenTransactionResponse = {
        transactionId: String(txn.id),
        createdAt: String(txn.created_at),
        mode: txn.mode as 'replace',
        validation: txn.validation_mode as 'strict' | 'strict-full' | 'evolve',
        expectedCurrentTransactionId:
          txn.expected_current_txn_id != null
            ? String(txn.expected_current_txn_id)
            : null,
      };
      return NextResponse.json(res, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }

    // ── Legacy path: direct insert (no branch context) ───────────
    const { data, error } = await supabaseAdmin
      .from('sdk_dataset_transactions')
      .insert({
        dataset_id: ds.id,
        workspace_id: ds.workspaceId,
        mode,
        validation_mode: validation,
        status: 'open',
        created_by: auth.claims.sub,
        expected_current_txn_id: expectedCurrentTxnId,
      })
      .select('id, mode, validation_mode, created_at, expected_current_txn_id')
      .single();

    if (error || !data) {
      return sdkError(
        'INTERNAL_ERROR',
        `Failed to open transaction: ${error?.message ?? 'unknown error'}`,
      );
    }

    const res: OpenTransactionResponse = {
      transactionId: String(data.id),
      createdAt: String(data.created_at),
      mode: data.mode as 'replace',
      validation: data.validation_mode as 'strict' | 'strict-full' | 'evolve',
      expectedCurrentTransactionId:
        data.expected_current_txn_id != null
          ? String(data.expected_current_txn_id)
          : null,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
