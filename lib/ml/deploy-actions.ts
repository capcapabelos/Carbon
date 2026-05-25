// lib/ml/deploy-actions.ts
//
// Orchestration helpers for the deploy → probe → record_health
// 3-step flow. Used by both the Clerk-auth routes
// (app/api/ml/models/[nameOrId]/deploy/...) and the SDK-auth routes
// (app/api/sdk/v1/ml/models/[nameOrId]/deploy/...) so the contract
// stays in one place.
//
// The flow:
//
//   ml_deploy_version RPC     →  alias upserted, state='starting'
//        │
//        ▼
//   probeViaPython            →  POST /deploy/probe on ml-runner
//        │                        ├─ load adapter (built-in or user)
//        │                        └─ predict on synth row from signature
//        ▼
//   ml_record_deployment_health  →  state flips to 'ready'|'degraded'|'failed'
//        │
//        ▼
//   { deployment: ModelAlias, probe: DeployProbeResponse }
//
// External-source versions (source_type='external') skip the probe:
// we mark them ready immediately because the runner doesn't manage
// their artifacts. The /predict proxy is their de-facto health check.

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  deployVersion,
  getAlgorithmForVersion,
  recordDeploymentHealth,
  type DeploymentHealthStatus,
  type DeploymentResources,
  type ModelAlias,
  type ModelVersion,
} from '@/lib/ml/registry';
import { deriveTaskFromAlgorithm } from '@/lib/ml/registry/predict-helpers';
import { probeViaPython, type DeployProbeResponse } from '@/lib/ml/runner/python/deploy';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from '@/lib/ml/runner/python/errors';
import type { SupportedAlgorithm } from '@/lib/ml/runner/python/types';


// ──────────────────────────────────────────────────────────────────
// Result shape — the same envelope returned by every deploy/enable route
// ──────────────────────────────────────────────────────────────────


/** Augmented probe response — for the external-source fast path we
 *  synthesise a 200/ok body and tag it with `skipped_reason` so the
 *  caller (UI / SDK) can distinguish a real probe from a no-op. */
export interface ProbeOutcome extends DeployProbeResponse {
  skipped_reason?: string;
}

export interface DeployActionResult {
  deployment: ModelAlias;
  probe: ProbeOutcome;
}


// ──────────────────────────────────────────────────────────────────
// executeDeployAndProbe — full lifecycle (new deploy OR re-deploy)
// ──────────────────────────────────────────────────────────────────


export interface ExecuteDeployInput {
  workspaceId: string;
  modelId: string;
  alias: string;
  version: ModelVersion;
  resources: DeploymentResources;
  actor: string | null;
  runnerUrl: string;
  runnerToken: string;
  /** Per-probe wall-clock cap. Defaults to 30s (matches the Python
   *  handler's own default). */
  probeTimeoutSeconds?: number;
}

/**
 * Bind the alias, run the probe, persist the outcome. Returns the
 * final alias row + the probe response.
 *
 * Never throws for probe failures (those land in the alias row as
 * `deployment_state='failed'` and the response body carries the
 * details). Throws for DB / RPC failures or unexpected transport
 * errors — callers map those to 500.
 */
export async function executeDeployAndProbe(
  db: SupabaseClient,
  input: ExecuteDeployInput,
): Promise<DeployActionResult> {
  // External-source fast path — no runner managed artifact, no probe.
  if (input.version.sourceType === 'external') {
    const bound = await deployVersion(db, {
      workspaceId: input.workspaceId,
      modelId: input.modelId,
      alias: input.alias,
      versionId: input.version.id,
      resources: input.resources,
      actor: input.actor,
    });
    const deployment = await recordDeploymentHealth(db, {
      aliasId: bound.id,
      status: 'ok',
      error: null,
      actor: input.actor,
    });
    return {
      deployment,
      probe: {
        status: 'ok',
        error: null,
        stage: 'complete',
        latency_ms: 0,
        cache_hit: false,
        skipped_reason: 'external_source',
      },
    };
  }

  // Built-in vs user-adapter algorithm resolution. Empty signature is
  // fine — the probe handler skips its predict step and validates load
  // only. That's the contract we negotiated with the runner side.
  const hasUserAdapter = !!input.version.adapterSourcePath && !!input.version.adapterClassName;
  let algorithm: SupportedAlgorithm | null = null;
  if (!hasUserAdapter) {
    const raw = input.version.algorithm
      ?? (await getAlgorithmForVersion(db, input.version.runId));
    algorithm = raw as SupportedAlgorithm;
  }

  // Step 1: bind alias + transition to 'starting'.
  const bound = await deployVersion(db, {
    workspaceId: input.workspaceId,
    modelId: input.modelId,
    alias: input.alias,
    versionId: input.version.id,
    resources: input.resources,
    actor: input.actor,
  });

  // Step 2: fire the probe. Transport-level failures become a
  // synthetic 'failed' outcome — the alias should reflect reality
  // (DB persisted state='failed') so a transient runner outage
  // doesn't leave the alias stuck in 'starting' forever.
  let probe: ProbeOutcome;
  let probeStatus: DeploymentHealthStatus;
  let probeError: string | null = null;

  try {
    const result = await probeViaPython(
      {
        workspaceId: input.workspaceId,
        modelId: input.modelId,
        version: input.version.version,
        algorithm,
        task: algorithm ? deriveTaskFromAlgorithm(algorithm) : null,
        adapterSourcePath: input.version.adapterSourcePath,
        adapterClassName: input.version.adapterClassName,
        artifactHash: input.version.artifactHash,
        signatureInputs: input.version.signature.inputs.map((f) => ({
          name: f.name,
          type: f.type,
          nullable: f.nullable ?? f.optional ?? true,
        })),
        probeTimeoutSeconds: input.probeTimeoutSeconds,
      },
      { runnerUrl: input.runnerUrl, token: input.runnerToken },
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

  // Step 3: persist the probe outcome. Even a 'failed' is recorded
  // so the UI / SDK can read it back from /deploy/<alias>/health.
  const deployment = await recordDeploymentHealth(db, {
    aliasId: bound.id,
    status: probeStatus,
    error: probeError,
    actor: input.actor,
  });

  return { deployment, probe };
}


// ──────────────────────────────────────────────────────────────────
// transportErrorMessage — human-friendly summary of runner-level
// failures. Mirrors the error mapping the route handlers used to do
// inline; lives here so both Clerk + SDK callers get identical text.
// ──────────────────────────────────────────────────────────────────


export function transportErrorMessage(err: unknown): string {
  if (err instanceof RunnerHttpError) return `runner HTTP ${err.status}: ${err.bodyPreview}`;
  if (err instanceof RunnerTimeoutError) return `probe transport timeout (${err.message})`;
  if (err instanceof RunnerAbortError) return 'probe aborted by client';
  if (err instanceof RunnerStreamError) return `probe stream error: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
