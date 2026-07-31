// app/api/sdk/v1/datasets/[nameOrId]/transactions/[txnId]/commit/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions/{txnId}/commit
// Auth: Authorization: Bearer <kernel JWT>
// → 200 CommitTransactionResponse
//
// Phase 1.1 fused commit lifecycle:
//   1. Resolve dataset + verify txn ↔ dataset binding.
//   2. Read txn's validation_mode. Default 'strict' if missing.
//   3. Pull a sample of staged rows; infer canonical column shape.
//   4. STRICT: validateStrict against datasets.schema. If mismatch
//      → 409 SCHEMA_MISMATCH (with details). If declared schema was
//      empty (bootstrap) or compatible, proceed.
//      EVOLVE: skip validation; the inferred shape becomes truth.
//   5. Call sdk_commit_dataset_transaction_v2 — the RPC that fuses:
//        · optimistic-lock check (refuses swap if expected_current_txn_id
//          no longer matches the dataset's current pointer);
//        · row swap (DELETE+INSERT under FOR UPDATE);
//        · datasets.schema advance + dataset_schema_versions emit
//          (when bootstrap or evolve, all in one DB transaction).
//   6. If ok=false / stale_base=true → 409 STALE_BASE; the txn stays
//      `open` so the SDK can abort + retry against the new base.
//   7. Otherwise return CommitTransactionResponse with the post-
//      commit pointers including the (optional) new schema version.
//
// Why the validation lives in the handler (not the RPC): strict
// inference relies on lib/types/base-types.ts (inferType +
// getCompatGroup) which is shared TS used by the polling writer and
// the dataset endpoints. Porting it to PL/pgSQL would fork the
// canonical type system. The RPC is fed the result.
//
// What changed from v1:
//   · Single Supabase round-trip in the success path.
//   · datasets.schema and dataset_schema_versions are now updated
//     in the same SQL transaction as the row swap. The pre-existing
//     window where the schema could update without the version row
//     emitting is closed.
//   · STALE_BASE is a real outcome, surfaced from the RPC's ok=false
//     return (no exception — the txn is still open and abortable).

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
// D-3 - se fueron con el cuerpo que cerraba: `validateStagedSchema` (validateStrict /
// inferStagedColumns / summarizeMismatch y sus tipos), `sdkRpcError` y el tipo
// `CommitTransactionResponse`. Un import huerfano no rompe el build de TypeScript,
// pero es exactamente el resto que en Python dejo `/lakehouse/ingest` caido.

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// D-3 - aqui vivian `VALIDATION_SAMPLE_SIZE` (cuantas filas de staging se muestreaban
// para inferir la forma) y `toCanonicalSchema`. Se van con el cuerpo que servian: sin
// commit transaccional no hay staging que muestrear ni esquema que canonizar.

export const POST = withSdkInstrumentation(
  'POST /datasets/:ref/transactions/:tx/commit',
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
    const ds = resolved.dataset;
    setSdkRequestScope({ datasetId: ds.id });

    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('sdk_dataset_transactions')
      .select('id, dataset_id, workspace_id, status, validation_mode, branch_id')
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
    if (txn.dataset_id !== ds.id) {
      return sdkError(
        'TRANSACTION_NOT_FOUND',
        `Transaction ${txnId} does not belong to dataset "${ref}"`,
      );
    }

    // D-3 - CERRADO, y el cierre va AQUI: justo despues de validar la identidad de
    // la transaccion, no al final. Debajo habia ~110 lineas —muestreo de
    // `dataset_row_staging`, inferencia de forma, esquema canonico— cuyo unico
    // destino era este mismo 410. Trabajo que no sirve, y encima leia una tabla que
    // se demuele: soltarla habria convertido este 410 honesto en un 500 opaco.
    //
    // Se conservan las validaciones de ARRIBA (dataset inexistente, txn ajena) porque
    // dan al cliente un error que nombra SU problema; el 410 nombra el nuestro.

    // D-3 - CERRADO. Ver la migracion 20261256: `sdk_commit_dataset_transaction_v2` y
    // `sdk_commit_branch_transaction` escribian el plano de datos de Postgres (y su
    // overlay de branch) desde DENTRO de Postgres, y se han soltado con el. El
    // protocolo open/append/commit necesita staging-append sobre Iceberg -bufferizar
    // lotes y publicar UN snapshot al commit-, que es de la spec del plano nuevo:
    // seccion 7 de docs/architecture/legacy-plane-removal.md.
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
