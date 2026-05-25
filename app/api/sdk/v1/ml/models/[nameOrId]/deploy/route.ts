// app/api/sdk/v1/ml/models/[nameOrId]/deploy/route.ts
//
// SDK: Bind an alias to a version and run the readiness probe.
//
// POST /api/sdk/v1/ml/models/:nameOrId/deploy
//   body: { version: int, alias: string, resources?: object }
//   → 200 { deployment, probe }
//
// Auth: Kernel JWT (Bearer). Tenancy guard via resolveModelInWorkspace.
//
// Same orchestration as the Clerk-auth /api/ml/.../deploy route; we
// share the executeDeployAndProbe helper so the contract can't drift.
// The SDK route exists separately because the Python SDK's `request()`
// calls /api/sdk/v1/... with the workspace-scoped JWT minted by the
// Hub on kernel boot, not Clerk session cookies.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace, resolveVersionInModel } from '@/lib/ml/resolveContext';
import { getVersionById as getRegistryVersionById } from '@/lib/ml/registry';
import { executeDeployAndProbe } from '@/lib/ml/deploy-actions';

interface RouteContext {
  params: Promise<{ nameOrId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { nameOrId } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    // ── Parse body ──────────────────────────────────────────
    let body: any;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'request body must be JSON');
    }
    const versionRef = body?.version;
    const alias = typeof body?.alias === 'string' ? body.alias : '';
    if (versionRef == null) {
      throw new MLError('INVALID_INPUT', 'version is required (int or UUID)');
    }
    if (!alias) {
      throw new MLError('INVALID_INPUT', 'alias is required (e.g. "@production")');
    }
    if (!alias.startsWith('@')) {
      throw new MLError('INVALID_INPUT', 'alias must start with @ (e.g. "@production")');
    }
    const resources = body?.resources && typeof body.resources === 'object' && !Array.isArray(body.resources)
      ? body.resources
      : {};

    // ── Runner env preflight ────────────────────────────────
    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      throw new MLError(
        'RUNNER_UNAVAILABLE',
        'ML_RUNNER_URL and ML_RUNNER_TOKEN must be configured',
      );
    }

    // ── Tenancy: model + version ────────────────────────────
    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);
    // resolveVersionInModel returns the DTO shape — we need the
    // registry shape (with adapterSourcePath/adapterClassName) for the
    // probe. Resolve then re-fetch from the registry layer.
    const versionDto = await resolveVersionInModel(supabaseAdmin, model.id, versionRef);
    const version = await getRegistryVersionById(supabaseAdmin, versionDto.id);

    // ── Orchestration ───────────────────────────────────────
    const result = await executeDeployAndProbe(supabaseAdmin, {
      workspaceId: ctx.workspaceId,
      modelId: model.id,
      alias,
      version,
      resources,
      actor: ctx.userId,
      runnerUrl,
      runnerToken,
    });

    return NextResponse.json(result);
  } catch (err) {
    return mlErrorResponse(err);
  }
}
