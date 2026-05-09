// app/api/sdk/v1/datasets/[nameOrId]/schema/route.ts
//
// GET /api/sdk/v1/datasets/{nameOrId}/schema
// Auth: Authorization: Bearer <kernel JWT>
// → 200 DatasetSchemaResponse
//
// Returns column metadata + row count without paying to materialise
// rows. The Python SDK calls this from `Dataset.schema()` and as a
// side-effect on first property access (id / name / workspace_id).
//
// Tenancy: the kernel JWT's `ws` claim is the only workspace this
// endpoint will look in. UUIDs that match a different workspace
// return 403 WORKSPACE_MISMATCH; names that don't exist in the
// kernel's workspace return 404 DATASET_NOT_FOUND.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { normalizeColumns } from '@/lib/sdk/columnTypes';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { resolveDatasetForKernel } from '@/lib/sdk/resolveDatasetForKernel';
import type { DatasetSchemaResponse } from '@/lib/sdk/types';

export const GET = withSdkInstrumentation(
  'GET /datasets/:ref/schema',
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

    const result = await resolveDatasetForKernel(ref, auth.claims.ws);
    if (result.kind === 'not_found') {
      return sdkError(
        'DATASET_NOT_FOUND',
        `No dataset matching "${ref}" in this workspace`,
      );
    }
    if (result.kind === 'workspace_mismatch') {
      return sdkError(
        'WORKSPACE_MISMATCH',
        "Dataset is not in the kernel's workspace",
      );
    }

    const ds = result.dataset;
    setSdkRequestScope({ datasetId: ds.id });

    // ── Branch-aware metadata adjustment (Phase 7) ───────────────
    // Schema (columns) is shared across branches — no per-branch
    // schema yet (H1+H2 horizon). However, `rowCount`, `currentTransactionId`,
    // and `lastCommittedAt` must reflect the branch's data if it has an overlay.
    const branchId = auth.claims.br;
    let rowCount = ds.rowCount;
    let currentTransactionId = ds.currentTransactionId;
    let lastCommittedAt = ds.lastCommittedAt;

    if (branchId) {
      // Validate branch is still active — 409 if archived.
      const { data: branchRow } = await supabaseAdmin
        .from('workspace_branches')
        .select('is_default, state')
        .eq('id', branchId)
        .maybeSingle();

      if (branchRow && branchRow.state !== 'active') {
        return sdkError(
          'BRANCH_NOT_ACTIVE',
          `Branch is ${branchRow.state} — cannot read schema from an inactive branch`,
        );
      }

      if (branchRow && branchRow.is_default === false) {
        // Check if this branch has an override for this dataset (any committed transaction).
        // We cannot just check if dataset_branch_rows > 0 because an empty overlay (0 rows)
        // is a valid override (e.g. user cleared the dataset on this branch).
        const { data: latestTxns } = await supabaseAdmin
          .from('sdk_dataset_transactions')
          .select('id, committed_at')
          .eq('branch_id', branchId)
          .eq('dataset_id', ds.id)
          .eq('status', 'committed')
          .order('committed_at', { ascending: false })
          .limit(1);

        if (latestTxns && latestTxns.length > 0) {
          // It has an overlay. Use its transaction ID and timestamp.
          const latestTxn = latestTxns[0];
          currentTransactionId = latestTxn.id;
          lastCommittedAt = latestTxn.committed_at;

          // Read the actual row count from dataset_branch_rows.
          const { count: overlayCount } = await supabaseAdmin
            .from('dataset_branch_rows')
            .select('*', { count: 'exact', head: true })
            .eq('branch_id', branchId)
            .eq('dataset_id', ds.id);
          
          rowCount = overlayCount ?? 0;
        }
        // else: no overlay → inherit main's metadata.
      }
    }

    const res: DatasetSchemaResponse = {
      id: ds.id,
      name: ds.name,
      workspaceId: ds.workspaceId,
      columns: normalizeColumns(ds.schema),
      rowCount,
      currentTransactionId,
      lastCommittedAt,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
