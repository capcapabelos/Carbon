// app/api/ml/models/[nameOrId]/deploy/[alias]/enable/route.ts
//
// POST /api/ml/models/<name>/deploy/<alias>/enable
//   → 200 { deployment, probe }
//
// Undo disable. Same shape as POST /deploy — RPC moves the alias to
// 'starting' + clears disabled_*, then we re-run the probe + record
// the outcome. The version + resources currently bound stay put; the
// only thing this route changes is the lifecycle state.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  enableDeployment,
  getAlgorithmForVersion,
  getModelByName,
  getVersionById,
  recordDeploymentHealth,
  registryErrorResponse,
  type DeploymentHealthStatus,
} from '@/lib/ml/registry';
import { deriveTaskFromAlgorithm } from '@/lib/ml/registry/predict-helpers';
import { probeViaPython } from '@/lib/ml/runner/python/deploy';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from '@/lib/ml/runner/python/errors';
import type { SupportedAlgorithm } from '@/lib/ml/runner/python/types';


export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;

    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      return NextResponse.json(
        { error: 'runner_unavailable', message: 'ML_RUNNER_URL and ML_RUNNER_TOKEN must be configured' },
        { status: 503 },
      );
    }

    const db = dbForAuth(ctx);

    // ── 1. Enable RPC (moves state to 'starting', clears disabled_*)
    let aliasRow;
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      aliasRow = await enableDeployment(db, {
        workspaceId: ctx.workspaceId,
        modelId: model.id,
        alias,
        actor: ctx.userId,
      });
    } catch (err) {
      return registryErrorResponse(err);
    }

    // ── 2. Resolve the bound version's adapter info ─────────────
    let version;
    let algorithm: SupportedAlgorithm | null = null;
    try {
      version = await getVersionById(db, aliasRow.versionId);
      // External versions: skip the probe (same fast-path as deploy)
      if (version.sourceType === 'external') {
        const finalAlias = await recordDeploymentHealth(db, {
          aliasId: aliasRow.id,
          status: 'ok',
          error: null,
          actor: ctx.userId,
        });
        return NextResponse.json({
          deployment: finalAlias,
          probe: {
            status: 'ok',
            error: null,
            stage: 'complete',
            latency_ms: 0,
            cache_hit: false,
            skipped_reason: 'external_source',
          },
        });
      }

      const hasUserAdapter = !!version.adapterSourcePath && !!version.adapterClassName;
      if (!hasUserAdapter) {
        const raw = version.algorithm
          ?? (await getAlgorithmForVersion(db, version.runId));
        algorithm = raw as SupportedAlgorithm;
      }
    } catch (err) {
      return registryErrorResponse(err);
    }

    // ── 3. Probe ───────────────────────────────────────────────
    let probeResult;
    let probeStatus: DeploymentHealthStatus;
    let probeError: string | null = null;
    try {
      probeResult = await probeViaPython(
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
      probeStatus = probeResult.status === 'ok' ? 'ok'
        : probeResult.status === 'timeout' ? 'timeout'
        : 'failed';
      probeError = probeResult.error;
    } catch (err) {
      probeStatus = 'failed';
      probeError = transportErrorMessage(err);
      probeResult = {
        status: 'failed' as const,
        error: probeError,
        stage: 'adapter_resolve' as const,
        latency_ms: 0,
        cache_hit: false,
      };
    }

    let finalAliasRow;
    try {
      finalAliasRow = await recordDeploymentHealth(db, {
        aliasId: aliasRow.id,
        status: probeStatus,
        error: probeError,
        actor: ctx.userId,
      });
    } catch (err) {
      return registryErrorResponse(err);
    }

    return NextResponse.json({
      deployment: finalAliasRow,
      probe: probeResult,
    });
  });
}


function transportErrorMessage(err: unknown): string {
  if (err instanceof RunnerHttpError) return `runner HTTP ${err.status}: ${err.bodyPreview}`;
  if (err instanceof RunnerTimeoutError) return `probe transport timeout (${err.message})`;
  if (err instanceof RunnerAbortError) return 'probe aborted by client';
  if (err instanceof RunnerStreamError) return `probe stream error: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
