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
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import {
  validateStrict,
  inferStagedColumns,
  summarizeMismatch,
  type DeclaredColumn,
  type InferredColumn,
} from '@/lib/sdk/validateStagedSchema';
import type { CommitTransactionResponse } from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// How many staged rows we sample for inference. The inference is
// statistical (mode-of-types per column) so a couple hundred rows
// give a solid signal even for very large writes; larger samples
// trade more PG round-trip time for marginal accuracy gains.
//
// Phase 3 of the hardening plan introduces a `validation: 'strict-full'`
// mode that runs server-side aggregation across all staged rows; this
// constant stays as the strict-mode default.
const VALIDATION_SAMPLE_SIZE = 200;

function toCanonicalSchema(
  inferred: InferredColumn[],
): Array<{ name: string; type: string; nullable: boolean }> {
  return inferred.map((c) => ({
    name: c.name,
    type: c.type,
    nullable: c.nullable,
  }));
}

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

    const validationMode: 'strict' | 'strict-full' | 'evolve' =
      txn.validation_mode === 'evolve'
        ? 'evolve'
        : txn.validation_mode === 'strict-full'
          ? 'strict-full'
          : 'strict';

    // ── Pre-commit validation (sample-based) ─────────────────────
    const { data: stagedSample, error: sampleErr } = await supabaseAdmin
      .from('dataset_row_staging')
      .select('data')
      .eq('transaction_id', txnId)
      .order('row_index', { ascending: true })
      .limit(VALIDATION_SAMPLE_SIZE);
    if (sampleErr) {
      return sdkError(
        'INTERNAL_ERROR',
        `staging sample failed: ${sampleErr.message}`,
      );
    }
    const stagedRows = (stagedSample ?? [])
      .map((r) => r.data)
      .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object');

    const declared: DeclaredColumn[] = Array.isArray(ds.schema)
      ? (ds.schema as DeclaredColumn[])
      : [];

    let inferredShape = inferStagedColumns(stagedRows);
    let advanceSchema = false; // set when bootstrap or evolve emits v+1

    // Empty staging → degenerate "commit nothing". Let it through —
    // the RPC clears the dataset on swap, schema stays untouched.
    if (stagedRows.length > 0) {
      if (validationMode === 'strict' || validationMode === 'strict-full') {
        const result = validateStrict(stagedRows, declared);
        if (!result.ok) {
          return sdkError(
            'SCHEMA_MISMATCH',
            summarizeMismatch(result.details),
            {
              details: {
                validation: validationMode,
                ...result.details,
                inferred: result.inferred,
                declared,
              },
            },
          );
        }
        inferredShape = result.inferred;
        advanceSchema = result.declaredWasEmpty;
      } else {
        // evolve: always emit a new version reflecting inferred shape.
        // record_dataset_schema_version short-circuits if the shape
        // equals current head, so this is a no-op for unchanged shapes.
        advanceSchema = true;
      }
    }

    // ── Phase 3.1: strict-full server-side row scan ──────────────
    // Sample inference + validate-vs-declared passed; now verify
    // every staged row matches the inferred shape. Catches mid-write
    // type drift the 200-row sample misses.
    if (validationMode === 'strict-full' && stagedRows.length > 0) {
      const canonicalForVerify = inferredShape.map((c) => ({
        name: c.name,
        type: c.type,
        nullable: c.nullable,
      }));
      const { data: verifyData, error: verifyErr } = await supabaseAdmin.rpc(
        'sdk_validate_staged_full',
        {
          p_txn_id: txnId,
          p_workspace_id: auth.claims.ws,
          p_inferred_columns: canonicalForVerify,
        },
      );
      if (verifyErr) return sdkRpcError(verifyErr);

      const verify = Array.isArray(verifyData) ? verifyData[0] : verifyData;
      if (verify && verify.ok === false) {
        const extraColumns = Array.isArray(verify.extra_columns)
          ? verify.extra_columns.map((c: unknown) => String(c))
          : [];
        const typeViolations = Array.isArray(verify.type_violations)
          ? verify.type_violations
          : [];

        return sdkError(
          'SCHEMA_MISMATCH',
          `strict-full scan rejected ${typeViolations.length} type violation(s) ` +
            `${extraColumns.length > 0 ? `+ ${extraColumns.length} extra column(s) ` : ''}` +
            `across ${verify.scanned_rows ?? 0} scanned rows`,
          {
            details: {
              validation: 'strict-full',
              extraColumns,
              missingRequired: [],
              typeMismatches: typeViolations,
              scannedRows: Number(verify.scanned_rows ?? 0),
              inferred: inferredShape,
              declared,
            },
          },
        );
      }
    }

    const canonicalSchema = toCanonicalSchema(inferredShape);

    // ── Branch-aware commit routing (Phase 7) ────────────────────
    // Determine whether this transaction's branch is the workspace's
    // default. Read from the txn row's branch_id (set at open-time,
    // more robust than JWT — see implementation plan Q: "Why read
    // from txn row, not JWT?").
    //
    // Default branch → sdk_commit_dataset_transaction_v2 (canonical rows)
    // Non-default    → sdk_commit_branch_transaction (overlay rows)
    const txnBranchId = txn.branch_id as string | null;
    let useBranchCommit = false;

    if (txnBranchId) {
      const { data: branchRow } = await supabaseAdmin
        .from('workspace_branches')
        .select('is_default')
        .eq('id', txnBranchId)
        .maybeSingle();
      if (branchRow && branchRow.is_default === false) {
        useBranchCommit = true;
      }
    }

    // strict-full collapses to 'strict' for the RPC's bookkeeping
    // (p_validation_mode is informational; the v2 contract from
    // 20260641 enumerates 'strict'|'evolve' only). The full-scan
    // verifier ran above; by the time we reach commit RPC the
    // validation work is complete regardless.
    const rpcValidationMode = validationMode === 'strict-full' ? 'strict' : validationMode;

    let rpcData: unknown;
    let rpcError: { message?: string } | null = null;

    if (useBranchCommit) {
      // ── Non-default branch: overlay commit ──────────────────────
      // sdk_commit_branch_transaction routes rows to
      // dataset_branch_rows and does NOT advance the dataset's
      // canonical schema (non-default branches inherit schema from
      // main until per-branch schema lands in H1+H2).
      const result = await supabaseAdmin.rpc(
        'sdk_commit_branch_transaction',
        {
          p_txn_id: txnId,
          p_inferred_columns: advanceSchema ? canonicalSchema : null,
          p_advance_schema: advanceSchema,
          p_validation_mode: rpcValidationMode,
          p_actor: auth.claims.sub ?? null,
        },
      );
      rpcData = result.data;
      rpcError = result.error;
    } else {
      // ── Default branch (or branchless legacy): canonical commit ─
      const result = await supabaseAdmin.rpc(
        'sdk_commit_dataset_transaction_v2',
        {
          p_txn_id: txnId,
          p_workspace_id: auth.claims.ws,
          p_inferred_columns: advanceSchema ? canonicalSchema : null,
          p_advance_schema: advanceSchema,
          p_validation_mode: rpcValidationMode,
          p_actor: auth.claims.sub ?? null,
        },
      );
      rpcData = result.data;
      rpcError = result.error;
    }

    if (rpcError) return sdkRpcError(rpcError as Parameters<typeof sdkRpcError>[0]);

    const rpcRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!rpcRow) {
      return sdkError(
        'INTERNAL_ERROR',
        `${useBranchCommit ? 'sdk_commit_branch_transaction' : 'sdk_commit_dataset_transaction_v2'} returned no row`,
      );
    }

    // ── Optimistic-lock failure: STALE_BASE ──────────────────────
    // The RPC sets ok=false and stale_base=true (without raising) so
    // the txn stays `open` — the kernel can abort + retry against a
    // fresh base without losing its staged rows.
    if (rpcRow.ok === false && rpcRow.stale_base === true) {
      return sdkError(
        'STALE_BASE',
        'Dataset moved since this transaction was opened. ' +
          'Abort and reopen with the new current_transaction_id, or open ' +
          'without an expectedCurrentTransactionId to clobber.',
        {
          details: {
            observedCurrentTransactionId:
              rpcRow.observed_current_txn_id != null
                ? String(rpcRow.observed_current_txn_id)
                : null,
          },
        },
      );
    }

    if (rpcRow.ok === false) {
      // Defensive: any future ok=false branch we don't recognise.
      return sdkError(
        'INTERNAL_ERROR',
        'commit RPC returned ok=false without a recognised reason',
      );
    }

    const res: CommitTransactionResponse = {
      transactionId: String(rpcRow.transaction_id ?? txnId),
      committedAt: String(
        rpcRow.committed_at ?? new Date().toISOString(),
      ),
      totalRows: Number(rpcRow.total_rows ?? 0),
      previousTransactionId:
        rpcRow.previous_transaction_id != null
          ? String(rpcRow.previous_transaction_id)
          : null,
      schemaVersionId:
        rpcRow.schema_version_id != null
          ? String(rpcRow.schema_version_id)
          : null,
      schemaVersionNumber:
        rpcRow.schema_version_number != null
          ? Number(rpcRow.schema_version_number)
          : null,
      schemaVersionIsNew: !!rpcRow.schema_version_is_new,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
