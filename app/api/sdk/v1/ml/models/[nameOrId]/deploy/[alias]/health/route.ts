// app/api/sdk/v1/ml/models/[nameOrId]/deploy/[alias]/health/route.ts
//
// SDK: Read the current deployment state.
//
// GET /api/sdk/v1/ml/models/:nameOrId/deploy/:alias/health → 200 { deployment }
//
// Used by the SDK's DeploymentClient.is_ready / wait_for_readiness /
// get_health_checks. Cheap read-only path; no probe is triggered here.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import { resolveAlias } from '@/lib/ml/registry';

interface RouteContext {
  params: Promise<{ nameOrId: string; alias: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { nameOrId, alias } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    if (!alias.startsWith('@')) {
      throw new MLError('INVALID_INPUT', 'alias must start with @ (e.g. "@production")');
    }

    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);
    const deployment = await resolveAlias(supabaseAdmin, {
      modelId: model.id,
      alias,
    });

    return NextResponse.json({ deployment });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
