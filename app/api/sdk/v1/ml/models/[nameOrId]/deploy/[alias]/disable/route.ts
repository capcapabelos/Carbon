// app/api/sdk/v1/ml/models/[nameOrId]/deploy/[alias]/disable/route.ts
//
// SDK: Disable a live deployment.
//
// POST /api/sdk/v1/ml/models/:nameOrId/deploy/:alias/disable → 200 { deployment }
//
// Flips state to 'disabled'; /predict starts returning 503 +
// DEPLOY_DISABLED until enable is called. Alias row + resources stay
// intact so enable doesn't lose history.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import { disableDeployment } from '@/lib/ml/registry';

interface RouteContext {
  params: Promise<{ nameOrId: string; alias: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { nameOrId, alias } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    if (!alias.startsWith('@')) {
      throw new MLError('INVALID_INPUT', 'alias must start with @ (e.g. "@production")');
    }

    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);
    const deployment = await disableDeployment(supabaseAdmin, {
      workspaceId: ctx.workspaceId,
      modelId: model.id,
      alias,
      actor: ctx.userId,
    });

    return NextResponse.json({ deployment });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
