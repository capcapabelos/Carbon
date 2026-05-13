// app/api/sdk/v1/ml/models/route.ts
//
// SDK: List registered models in the caller's workspace.
//
// GET /api/sdk/v1/ml/models?limit=100&offset=0
//   → { models: MLModelDTO[], hasMore, pagination }
//
// Auth: Kernel JWT (authenticateSdkRequest)

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { listModels } from '@/lib/ml/queries';

export async function GET(req: NextRequest) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  const sp = req.nextUrl.searchParams;
  const limit = sp.get('limit') ? Number(sp.get('limit')) : undefined;
  const offset = sp.get('offset') ? Number(sp.get('offset')) : undefined;

  try {
    const result = await listModels(supabaseAdmin, {
      workspaceId: auth.claims.ws,
      limit,
      offset,
    });
    return NextResponse.json({
      models: result.models,
      hasMore: result.hasMore,
      pagination: { limit: limit ?? 100, offset: offset ?? 0 },
    });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
