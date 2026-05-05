// app/api/sdk/v1/datasets/[nameOrId]/transactions/[txnId]/commit/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions/{txnId}/commit
// Auth: Authorization: Bearer <kernel JWT>
// → 200 CommitTransactionResponse
//   { transactionId, committedAt, totalRows, previousTransactionId }
//
// Phase 4 commit lifecycle:
//   1. Resolve dataset + verify txn ↔ dataset binding.
//   2. Read txn's validation_mode. Default 'strict' if missing.
//   3. Pull a sample of staged rows; infer canonical column shape.
//   4. STRICT: validateStrict against datasets.schema. If mismatch
//      → 409 SCHEMA_MISMATCH (with details). If declared schema was
//      empty (bootstrap) or compatible, proceed.
//      EVOLVE: skip validation; the inferred shape becomes truth.
//   5. Call sdk_commit_dataset_transaction RPC (atomic row swap +
//      pointer + supersede txn). If it fails, the staged rows
//      remain; nothing committed.
//   6. If the schema needs to advance (bootstrap or evolve mode):
//      a. Update datasets.schema with the inferred canonical shape.
//      b. record_dataset_schema_version (origin='sdk') — emits the
//         new version + Phase 3e impact log + frees the consumer
//         dependency tracker to reflect drift.
//   7. Return CommitTransactionResponse.
//
// Validation runs before the RPC swap so a mismatched commit is a
// pure 409 with no data movement. The dataset's prior contents stay
// current; the user can fix the DataFrame and retry, or open a
// fresh transaction with `validation: 'evolve'` if they intend to
// reshape the schema.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError, sdkRpcError } from '@/lib/sdk/error';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import {
  validateStrict,
  inferStagedColumns,
  summarizeMismatch,
  type DeclaredColumn,
} from '@/lib/sdk/validateStagedSchema';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import type { CommitTransactionResponse } from '@/lib/sdk/types';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// How many staged rows we sample for inference. The inference is
// statistical (mode-of-types per column) so a couple hundred rows
// give a solid signal even for very large writes; larger samples
// trade more PG round-trip time for marginal accuracy gains.
const VALIDATION_SAMPLE_SIZE = 200;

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
  const ds = resolved.dataset;

  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('sdk_dataset_transactions')
    .select('id, dataset_id, workspace_id, status, validation_mode')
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

  const validationMode: 'strict' | 'evolve' =
    txn.validation_mode === 'evolve' ? 'evolve' : 'strict';

  // ── Phase 4: pre-commit validation ────────────────────────────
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

  // Empty staging is a degenerate "commit nothing" — let it through
  // (clears the dataset on swap) but skip validation since there's
  // no inferred shape to compare. Schema stays untouched.
  let inferredShape = inferStagedColumns(stagedRows);
  let advanceSchema = false; // set when bootstrap or evolve emits v+1

  if (stagedRows.length > 0) {
    if (validationMode === 'strict') {
      const result = validateStrict(stagedRows, declared);
      if (!result.ok) {
        return sdkError(
          'SCHEMA_MISMATCH',
          summarizeMismatch(result.details),
          {
            details: {
              validation: 'strict',
              ...result.details,
              inferred: result.inferred,
              declared,
            },
          },
        );
      }
      inferredShape = result.inferred;
      // Bootstrap: empty declared schema → seed with inferred shape.
      advanceSchema = result.declaredWasEmpty;
    } else {
      // evolve: always emit a new version reflecting inferred shape.
      // record_schema_version short-circuits if shape equals current
      // head, so this is a no-op for unchanged-shape commits.
      advanceSchema = true;
    }
  }

  // ── Atomic row swap ───────────────────────────────────────────
  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
    'sdk_commit_dataset_transaction',
    {
      p_txn_id: txnId,
      p_workspace_id: auth.claims.ws,
    },
  );

  if (rpcError) return sdkRpcError(rpcError);

  const rpcRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;

  // ── Schema advance (post-commit) ──────────────────────────────
  // Update datasets.schema first so a reader that races with the
  // version-record sees consistent state. record_schema_version
  // emits Phase 3e impact warnings.
  if (advanceSchema && inferredShape.length > 0) {
    const canonicalSchema = inferredShape.map((c) => ({
      name: c.name,
      type: c.type,
      nullable: c.nullable,
    }));
    const { error: schemaUpdateErr } = await supabaseAdmin
      .from('datasets')
      .update({
        schema: canonicalSchema,
        column_count: canonicalSchema.length,
      })
      .eq('id', ds.id);
    if (schemaUpdateErr) {
      console.error(
        '[sdk-commit] schema advance failed for',
        ds.id,
        schemaUpdateErr.message,
      );
    } else {
      await recordSchemaVersion({
        datasetId: ds.id,
        workspaceId: ds.workspaceId,
        columns: canonicalSchema,
        origin: 'sdk',
        createdBy: auth.claims.sub,
      });
    }
  }

  const res: CommitTransactionResponse = {
    transactionId: String(rpcRow?.transaction_id ?? txnId),
    committedAt: String(rpcRow?.committed_at ?? new Date().toISOString()),
    totalRows: Number(rpcRow?.total_rows ?? 0),
    previousTransactionId: rpcRow?.previous_transaction_id
      ? String(rpcRow.previous_transaction_id)
      : null,
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
