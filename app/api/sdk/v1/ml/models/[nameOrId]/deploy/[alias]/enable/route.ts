// app/api/sdk/v1/ml/models/[nameOrId]/deploy/[alias]/enable/route.ts
//
// SDK: Re-enable a disabled deployment + re-run the probe.
//
// POST /api/sdk/v1/ml/models/:nameOrId/deploy/:alias/enable → 200 { deployment, probe }
//
// Idempotent on intent: ml_enable_deployment moves state to 'starting'
// regardless of previous state, then we re-fire the probe to land in
// 'ready' (or 'failed' if the probe rejects).

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import {
  enableDeployment,
  getVersionById,
  recordDeploymentHealth,
  type DeploymentHealthStatus,
} from '@/lib/ml/registry';
import { deriveTaskFromAlgorithm } from '@/lib/ml/registry/predict-helpers';
import { getAlgorithmForVersion } from '@/lib/ml/registry/predict-helpers';
import { probeViaPython } from '@/lib/ml/runner/python/deploy';
import {
  transportErrorMessage,
  type ProbeOutcome,
} from '@/lib/ml/deploy-actions';
import type { SupportedAlgorithm } from '@/lib/ml/runner/python/types';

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

    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      throw new MLError(
        'RUNNER_UNAVAILABLE',
        'ML_RUNNER_URL and ML_RUNNER_TOKEN must be configured',
      );
    }

    // ── 1. Move state to 'starting' (clears disabled_* + health) ──
    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);
    const bound = await enableDeployment(supabaseAdmin, {
      workspaceId: ctx.workspaceId,
      modelId: model.id,
      alias,
      actor: ctx.userId,
    });

    // ── 2. Resolve the bound version (for probe input) ───────
    const version = await getVersionById(supabaseAdmin, bound.versionId);

    // External-source fast path — no runner-managed artifact.
    if (version.sourceType === 'external') {
      const deployment = await recordDeploymentHealth(supabaseAdmin, {
        aliasId: bound.id,
        status: 'ok',
        error: null,
        actor: ctx.userId,
      });
      const probe: ProbeOutcome = {
        status: 'ok',
        error: null,
        stage: 'complete',
        latency_ms: 0,
        cache_hit: false,
        skipped_reason: 'external_source',
      };
      return NextResponse.json({ deployment, probe });
    }

    // ── 3. Algorithm resolution + probe ──────────────────────
    const hasUserAdapter = !!version.adapterSourcePath && !!version.adapterClassName;
    let algorithm: SupportedAlgorithm | null = null;
    if (!hasUserAdapter) {
      const raw = version.algorithm
        ?? (await getAlgorithmForVersion(supabaseAdmin, version.runId));
      algorithm = raw as SupportedAlgorithm;
    }

    let probe: ProbeOutcome;
    let probeStatus: DeploymentHealthStatus;
    let probeError: string | null = null;

    try {
      const result = await probeViaPython(
        {
          workspaceId: ctx.workspaceId,
          modelId: version.modelId,
          version: version.version,
          algorithm,
          task: algorithm ? deriveTaskFromAlgorithm(algorithm) : null,
          adapterSourcePath: version.adapterSourcePath,
          adapterClassName: version.adapterClassName,
          artifactHash: version.artifactHash,
          signatureInputs: version.signature.inputs.map((f) => ({
            name: f.name,
            type: f.type,
            nullable: f.nullable ?? f.optional ?? true,
          })),
        },
        { runnerUrl, token: runnerToken },
      );
      probe = result;
      probeStatus = result.status === 'ok' ? 'ok'
        : result.status === 'timeout' ? 'timeout'
        : 'failed';
      probeError = result.error;
    } catch (err) {
      probeStatus = 'failed';
      probeError = transportErrorMessage(err);
      probe = {
        status: 'failed',
        error: probeError,
        stage: 'adapter_resolve',
        latency_ms: 0,
        cache_hit: false,
      };
    }

    const deployment = await recordDeploymentHealth(supabaseAdmin, {
      aliasId: bound.id,
      status: probeStatus,
      error: probeError,
      actor: ctx.userId,
    });

    return NextResponse.json({ deployment, probe });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
