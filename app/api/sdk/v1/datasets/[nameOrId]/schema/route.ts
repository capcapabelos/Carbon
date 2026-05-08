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
    const res: DatasetSchemaResponse = {
      id: ds.id,
      name: ds.name,
      workspaceId: ds.workspaceId,
      columns: normalizeColumns(ds.schema),
      rowCount: ds.rowCount,
      currentTransactionId: ds.currentTransactionId,
      lastCommittedAt: ds.lastCommittedAt,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
