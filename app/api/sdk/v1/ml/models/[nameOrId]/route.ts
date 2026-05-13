// app/api/sdk/v1/ml/models/[nameOrId]/route.ts
//
// SDK: Get model detail by name or UUID.
//
// GET /api/sdk/v1/ml/models/:nameOrId
//   → { model: MLModelDetailDTO }
//
// Auth: Kernel JWT. Tenancy guard via resolveModelInWorkspace.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import { getModelDetail } from '@/lib/ml/queries';

interface RouteContext {
  params: Promise<{ nameOrId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { nameOrId } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    // Resolve + workspace guard
    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);

    // Fetch detail (with versions + aliases)
    const detail = await getModelDetail(supabaseAdmin, model.id);
    return NextResponse.json({ model: detail });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
