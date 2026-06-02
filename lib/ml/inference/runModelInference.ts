// lib/ml/inference/runModelInference.ts
// ═══════════════════════════════════════════════════════════════════
// Worker-callable model inference — the registry resolution + the
// deployment-state gate the HTTP predict route enforces, lifted so the
// pipeline deploy-worker can run inference WITHOUT self-calling the
// route (and without silently bypassing the gate, which the design
// review flagged as the critical risk).
//
// Split in two so the materialiser resolves ONCE per model node (the
// gate + signature) and then predicts per window:
//   • resolveModelForInference — registry chain + deployment-state gate
//     + v1 built-in-only guard. Throws ModelInferenceError otherwise.
//   • predictBuiltinWindow — one ≤1000-row window through predictViaPython.
//
// The worker has no Clerk JWT, so it passes supabaseAdmin + an explicit
// workspaceId (the same explicit-filter contract the API-key path uses).
// No rate-limit and no ml_inference_log write here by design: a deploy
// batch is not an interactive call; batch observability lives in
// pipeline_model_runs.
// ═══════════════════════════════════════════════════════════════════

import {
  assertSupportedAlgorithm,
  deriveTaskFromAlgorithm,
  getAlgorithmForVersion,
  getModelByName,
  getVersionByIdForServing,
  resolveAlias,
} from '@/lib/ml/registry';
import type { ModelSignatureField } from '@/lib/ml/registry';
import { predictViaPython } from '@/lib/ml/runner/python/predict';
import type { PredictResponse } from '@/lib/ml/runner/python/types';
import type { SupabaseClient } from '@supabase/supabase-js';

export type ModelInferenceErrorCode =
  | 'DEPLOYMENT_NOT_READY'
  | 'DEPLOYMENT_DISABLED'
  | 'DEPLOYMENT_FAILED'
  | 'UNSUPPORTED_MODEL_KIND';

export class ModelInferenceError extends Error {
  code: ModelInferenceErrorCode;
  detail?: Record<string, unknown>;
  constructor(code: ModelInferenceErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'ModelInferenceError';
    this.code = code;
    this.detail = detail;
  }
}

export interface ResolvedModelForInference {
  modelId: string;
  modelName: string;
  versionId: string;
  versionNumber: number;
  versionStage: string;
  algorithm: ReturnType<typeof assertSupportedAlgorithm>;
  task: ReturnType<typeof deriveTaskFromAlgorithm>;
  artifactHash: string | null;
  signatureInputs: ModelSignatureField[];
  signatureOutputs: ModelSignatureField[];
}

export interface RunnerConfig {
  runnerUrl: string;
  token: string;
}

/** Resolve a model@alias for serving and apply the deployment-state
 *  gate (Foundry-parity Fase 4). v1 supports built-in algorithm models
 *  only — external and notebook-adapter versions fail fast. Throws
 *  ModelInferenceError; registry-not-found bubbles as RegistryError. */
export async function resolveModelForInference(
  db: SupabaseClient,
  args: { workspaceId: string; modelName: string; alias: string },
): Promise<ResolvedModelForInference> {
  const model = await getModelByName(db, args.workspaceId, args.modelName);
  const aliasRow = await resolveAlias(db, { modelId: model.id, alias: args.alias });
  const version = await getVersionByIdForServing(db, aliasRow.versionId);

  const state = aliasRow.deploymentState;
  if (state === 'starting' || state === 'pending') {
    throw new ModelInferenceError('DEPLOYMENT_NOT_READY', `deployment is ${state} — probe in flight`, { deployment_state: state });
  }
  if (state === 'disabled') {
    throw new ModelInferenceError('DEPLOYMENT_DISABLED', 'deployment was disabled by an operator', { deployment_state: state });
  }
  if (state === 'failed') {
    throw new ModelInferenceError(
      'DEPLOYMENT_FAILED',
      aliasRow.lastHealthError ?? 'deployment probe failed and no diagnostic was recorded',
      { deployment_state: state },
    );
  }

  const hasUserAdapter = !!version.adapterSourcePath && !!version.adapterClassName;
  if (version.sourceType === 'external' || hasUserAdapter) {
    throw new ModelInferenceError(
      'UNSUPPORTED_MODEL_KIND',
      'Pipeline model nodes currently support built-in algorithm models only; external and notebook-adapter models are coming soon.',
      { source_type: version.sourceType, has_user_adapter: hasUserAdapter },
    );
  }

  const rawAlgorithm = version.algorithm ?? (await getAlgorithmForVersion(db, version.runId));
  const algorithm = assertSupportedAlgorithm(rawAlgorithm, `version_id=${version.id}`);
  const task = deriveTaskFromAlgorithm(algorithm);

  return {
    modelId: model.id,
    modelName: model.name,
    versionId: version.id,
    versionNumber: version.version,
    versionStage: version.stage,
    algorithm,
    task,
    artifactHash: version.artifactHash,
    signatureInputs: version.signature.inputs,
    signatureOutputs: version.signature.outputs,
  };
}

/** Run one window (≤ MAX) of instances through the built-in adapter via
 *  the Python runner. The caller chunks; this is a single round-trip. */
export async function predictBuiltinWindow(
  resolved: ResolvedModelForInference,
  workspaceId: string,
  instances: Array<Record<string, unknown>>,
  runner: RunnerConfig,
): Promise<PredictResponse> {
  return predictViaPython(
    {
      workspaceId,
      modelId: resolved.modelId,
      version: resolved.versionNumber,
      algorithm: resolved.algorithm,
      task: resolved.task,
      artifactHash: resolved.artifactHash,
      signatureInputs: resolved.signatureInputs,
      instances,
    },
    { runnerUrl: runner.runnerUrl, token: runner.token },
  );
}
