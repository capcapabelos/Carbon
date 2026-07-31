// app/api/sdk/v1/datasets/[nameOrId]/transactions/[txnId]/abort/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions/{txnId}/abort
// Auth: Authorization: Bearer <kernel JWT>
// → 200 AbortTransactionResponse { aborted: true, rowsDiscarded }
//
// Discards staged rows for the txn, marks it `aborted`, and leaves
// dataset_rows untouched. Idempotent — aborting an already-aborted
// txn returns `rowsDiscarded: 0`. Aborting a committed txn raises
// TRANSACTION_CLOSED so the caller knows the abort was rejected.
//
// Called by the SDK on its `Transaction.__exit__` when an exception
// propagates out of the `with` block.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { AbortTransactionResponse } from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/transactions/:tx/abort',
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

    // D-3 - CERRADO. Ver la migracion 20261256: las RPC transaccionales de la SDK v1
    // escribian el plano de datos de Postgres desde DENTRO de Postgres, y se han
    // soltado con el. El protocolo open/append/commit necesita staging-append sobre
    // Iceberg (bufferizar lotes -> UN snapshot al commit), que es de la spec del plano
    // nuevo: seccion 7 de docs/architecture/legacy-plane-removal.md.
    return NextResponse.json(
      {
        error: 'sdk_transactions_closed',
        message:
          'El protocolo transaccional de la SDK v1 esta cerrado: escribia el plano de ' +
          'datos de Postgres, que ha sido retirado.',
      },
      { status: 410 },
    );
  },
);
