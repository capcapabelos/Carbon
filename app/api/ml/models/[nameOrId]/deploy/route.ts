// app/api/ml/models/[nameOrId]/deploy/route.ts
//
// POST /api/ml/models/<name>/deploy { version, alias, resources? }
//   → 200 { deployment: ModelAlias, probe: DeployProbeResponse }
//
// Foundry-parity Fase 3. The deploy lifecycle:
//   1. Resolve model + target version from the registry.
//   2. ml_deploy_version RPC → alias row upserted, state='starting',
//      health fields cleared.
//   3. Mint signed URL(s), call Python /deploy/probe synchronously.
//   4. ml_record_deployment_health RPC → state flips to 'ready' (ok)
//      or 'degraded'/'failed' (failed/timeout) atomically.
//   5. Respond with the updated alias row + the probe result so the UI
//      can show "failed at load: 'no module xgboost'" without a second
//      round-trip.
//
// Wall-clock budget: the inner probe is capped at 30s by default; the
// outer route waits for the full round-trip. A client that needs a
// hard limit should set its own AbortController — we don't impose a
// global ceiling here so a legitimate cold-load on a multi-MB model
// doesn't get cut off.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deployVersion,
  getAlgorithmForVersion,
  getModelByName,
  getVersionByNumber,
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
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    // ── 1. Body parse ───────────────────────────────────────────
    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const versionNum = Number(body?.version);
    const alias = typeof body?.alias === 'string' ? body.alias : '';
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      return NextResponse.json(
        { error: 'invalid_version', message: 'version must be a positive integer' },
        { status: 400 },
      );
    }
    if (!alias) {
      return NextResponse.json(
        { error: 'invalid_alias', message: 'alias is required (e.g. "@production")' },
        { status: 400 },
      );
    }
    const resources = body?.resources && typeof body.resources === 'object' && !Array.isArray(body.resources)
      ? body.resources
      : {};

    // ── 2. Runner env (fail fast before any DB writes) ──────────
    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      return NextResponse.json(
        {
          error: 'runner_unavailable',
          message: 'ML_RUNNER_URL and ML_RUNNER_TOKEN must be configured',
        },
        { status: 503 },
      );
    }

    const db = dbForAuth(ctx);

    // ── 3. Registry resolution ──────────────────────────────────
    let model;
    let version;
    try {
      model = await getModelByName(db, ctx.workspaceId, nameOrId);
      version = await getVersionByNumber(db, model.id, versionNum);
    } catch (err) {
      return registryErrorResponse(err);
    }

    // External-source versions don't have a runner-managed artifact;
    // the probe doesn't apply to them. They become "deployed" the
    // moment the alias is bound — we mark the row 'ready' without
    // running a probe (the external endpoint is its own health gate
    // via the /predict proxy's per-request fail-open).
    if (version.sourceType === 'external') {
      let aliasRow;
      try {
        aliasRow = await deployVersion(db, {
          workspaceId: ctx.workspaceId,
          modelId: model.id,
          alias,
          versionId: version.id,
          resources,
          actor: ctx.userId,
        });
        // Flip directly to 'ready' — probe is a no-op for external.
        aliasRow = await recordDeploymentHealth(db, {
          aliasId: aliasRow.id,
          status: 'ok',
          error: null,
          actor: ctx.userId,
        });
      } catch (err) {
        return registryErrorResponse(err);
      }
      return NextResponse.json({
        deployment: aliasRow,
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

    // ── 4. Algorithm resolution (built-in adapter path) ─────────
    let algorithm: SupportedAlgorithm | null = null;
    const hasUserAdapter = !!version.adapterSourcePath && !!version.adapterClassName;
    if (!hasUserAdapter) {
      try {
        const raw = version.algorithm
          ?? (await getAlgorithmForVersion(db, version.runId));
        algorithm = raw as SupportedAlgorithm;
      } catch (err) {
        return registryErrorResponse(err);
      }
    }

    // ── 5. ml_deploy_version: bind alias + transition to 'starting'
    let aliasRow;
    try {
      aliasRow = await deployVersion(db, {
        workspaceId: ctx.workspaceId,
        modelId: model.id,
        alias,
        versionId: version.id,
        resources,
        actor: ctx.userId,
      });
    } catch (err) {
      return registryErrorResponse(err);
    }

    // ── 6. Fire the probe ───────────────────────────────────────
    // Map probe transport errors to a 'failed' health record + 502 so
    // operators see the deployment ended up in 'failed' state and the
    // route surfaces the why.
    let probeResult;
    let probeStatus: DeploymentHealthStatus;
    let probeError: string | null = null;
    try {
      probeResult = await probeViaPython(
        {
          workspaceId: ctx.workspaceId,
          modelId: model.id,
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
      // Transport-level failure — the probe never ran. Record as
      // 'failed' so the alias state reflects reality, then surface
      // the underlying error.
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

    // ── 7. Persist probe outcome ────────────────────────────────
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
  if (err instanceof RunnerHttpError) {
    return `runner HTTP ${err.status}: ${err.bodyPreview}`;
  }
  if (err instanceof RunnerTimeoutError) return `probe transport timeout (${err.message})`;
  if (err instanceof RunnerAbortError) return 'probe aborted by client';
  if (err instanceof RunnerStreamError) return `probe stream error: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
