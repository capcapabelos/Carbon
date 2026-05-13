// app/api/sdk/v1/ml/runs/[id]/route.ts
//
// SDK: Get run detail by ID.
//
// GET /api/sdk/v1/ml/runs/:id
//   → { run: MLRunDetailDTO }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { getRunDetail } from '@/lib/ml/queries';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    // Workspace guard
    await resolveRunInWorkspace(supabaseAdmin, id, ctx);

    const detail = await getRunDetail(supabaseAdmin, id);
    return NextResponse.json({ run: detail });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
