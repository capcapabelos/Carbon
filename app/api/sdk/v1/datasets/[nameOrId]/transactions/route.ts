// app/api/sdk/v1/datasets/[nameOrId]/transactions/route.ts
//
// POST /api/sdk/v1/datasets/{nameOrId}/transactions
// Auth: Authorization: Bearer <kernel JWT>
// Body: { mode: "replace", validation?: "strict" | "evolve" }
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

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type {
  OpenTransactionRequest,
  OpenTransactionResponse,
} from '@/lib/sdk/types';

export async function POST(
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
  if (validation !== 'strict' && validation !== 'evolve') {
    return sdkError(
      'INVALID_INPUT',
      `validation must be "strict" or "evolve" (got ${JSON.stringify(validation)}).`,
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
  const ds = resolved.dataset;

  const { data, error } = await supabaseAdmin
    .from('sdk_dataset_transactions')
    .insert({
      dataset_id: ds.id,
      workspace_id: ds.workspaceId,
      mode,
      validation_mode: validation,
      status: 'open',
      created_by: auth.claims.sub,
    })
    .select('id, mode, validation_mode, created_at')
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
    validation: data.validation_mode as 'strict' | 'evolve',
  };
  return NextResponse.json(res, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
