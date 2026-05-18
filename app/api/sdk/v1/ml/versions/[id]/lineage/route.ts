// app/api/sdk/v1/ml/versions/[id]/lineage/route.ts
//
// SDK: Link training data to a model version (lineage tracking).
//
// POST /api/sdk/v1/ml/versions/:id/lineage
//   body: { datasetId, datasetTxnId?, role: 'training'|'validation'|'test' }
//   → 201 { lineage }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const VALID_ROLES = new Set(['training', 'validation', 'test']);

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id: versionId } = await params;

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const datasetId = body.datasetId;
    const role = body.role;

    if (typeof datasetId !== 'string' || !datasetId) {
      throw new MLError('INVALID_INPUT', '"datasetId" is required');
    }
    if (typeof role !== 'string' || !VALID_ROLES.has(role)) {
      throw new MLError('INVALID_INPUT', `"role" must be one of: ${[...VALID_ROLES].join(', ')}`);
    }

    const { data, error } = await supabaseAdmin
      .from('ml_version_lineage')
      .insert({
        version_id: versionId,
        dataset_id: datasetId,
        dataset_txn_id: typeof body.datasetTxnId === 'string' ? body.datasetTxnId : null,
        role,
      })
      .select('id, version_id, dataset_id, dataset_txn_id, role, created_at')
      .single<{
        id: string;
        version_id: string;
        dataset_id: string;
        dataset_txn_id: string | null;
        role: string;
        created_at: string;
      }>();

    if (error) throw new MLError('INTERNAL_ERROR', `link lineage failed: ${error.message}`, { cause: error });

    return NextResponse.json({
      lineage: {
        id: data!.id,
        versionId: data!.version_id,
        datasetId: data!.dataset_id,
        datasetTxnId: data!.dataset_txn_id,
        role: data!.role,
        createdAt: data!.created_at,
      },
    }, { status: 201 });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
