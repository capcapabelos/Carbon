// app/api/ml/models/[nameOrId]/transitions/route.ts
//
// GET /api/ml/models/:nameOrId/transitions?limit=100
//   → { transitions: ModelTransitionEntry[] }
//
// All stage transitions for any version of this model, most-recent
// first. Powers the Activity timeline in Live deployment.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listModelTransitions,
  registryErrorResponse,
} from '@/lib/ml/registry';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    const limitParam = request.nextUrl.searchParams.get('limit');
    const limit = limitParam
      ? Math.min(Math.max(Number(limitParam), 1), 500)
      : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const transitions = await listModelTransitions(supabaseRLS, {
        modelId: model.id,
        limit,
      });
      return NextResponse.json({ transitions });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
