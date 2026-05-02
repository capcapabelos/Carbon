// app/api/ml/predict/[modelAtAlias]/route.ts
//
// POST /api/ml/predict/<name>@<alias>
//   body: { instances: Array<Record<string, unknown>> }
//   → 200 { alias, model, version, ...predictResult }
//
// The route resolves the alias → version row, derives the algorithm
// from the source training run, and delegates to the Python /predict
// endpoint via the PR6.5 bridge. The runner streams the model from
// the registry bucket (PR6.3 cache) and returns predictions as JSON.
//
// RLS owns workspace scoping: every supabaseRLS read is filtered by
// the caller's workspace via Clerk JWT → only models the caller can
// see resolve.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  ModelAtAliasInvalidError,
  RegistryError,
  deriveTaskFromAlgorithm,
  getAlgorithmForVersion,
  getModelByName,
  getVersionById,
  parseModelAtAlias,
  registryErrorResponse,
  resolveAlias,
} from '@/lib/ml/registry';
import { predictViaPython } from '@/lib/ml/runner/python/predict';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerPredictError,
  RunnerStreamError,
  RunnerTimeoutError,
} from '@/lib/ml/runner/python/errors';


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ modelAtAlias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    // ── 1. Path parsing ───────────────────────────────────────
    const { modelAtAlias } = await params;
    let parsed;
    try {
      parsed = parseModelAtAlias(modelAtAlias);
    } catch (err) {
      if (err instanceof ModelAtAliasInvalidError) {
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status: 400 },
        );
      }
      throw err;
    }
    const { name: modelName, alias } = parsed;

    // ── 2. Body validation ────────────────────────────────────
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const instances = (body as { instances?: unknown })?.instances;
    if (!Array.isArray(instances) || instances.length === 0) {
      return NextResponse.json(
        {
          error: 'INSTANCES_INVALID',
          message: 'body.instances must be a non-empty array of objects',
        },
        { status: 400 },
      );
    }
    for (let i = 0; i < instances.length; i += 1) {
      const inst = instances[i];
      if (inst === null || typeof inst !== 'object' || Array.isArray(inst)) {
        return NextResponse.json(
          {
            error: 'INSTANCES_INVALID',
            message: `instances[${i}] must be a JSON object`,
          },
          { status: 400 },
        );
      }
    }

    // ── 3. Runner env (env-fail before DB) ────────────────────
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

    // ── 4. Resolve registry chain ────────────────────────────
    let resolution;
    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, modelName);
      const aliasRow = await resolveAlias(supabaseRLS, {
        modelId: model.id,
        alias,
      });
      const version = await getVersionById(supabaseRLS, aliasRow.versionId);
      const algorithm = await getAlgorithmForVersion(supabaseRLS, version.runId);
      resolution = { model, aliasRow, version, algorithm };
    } catch (err) {
      return registryErrorResponse(err);
    }
    const { model, version, algorithm } = resolution;

    // ── 5. Bridge call ───────────────────────────────────────
    const task = deriveTaskFromAlgorithm(algorithm);
    try {
      const result = await predictViaPython(
        {
          workspaceId: ctx.workspaceId,
          modelId: model.id,
          version: version.version,
          algorithm,
          task,
          artifactHash: version.artifactHash,
          signatureInputs: version.signature.inputs,
          instances: instances as Array<Record<string, unknown>>,
        },
        { runnerUrl, token: runnerToken },
      );

      // ── 6. Compose response — keep registry fields separate from
      // the Python passthrough so neither shadows the other. The
      // Python ``model`` field (id + version + sha256 + size_bytes) is
      // collapsed into ``artifact`` since the registry already names
      // the model authoritatively.
      const { model: _pythonModelInfo, ...predictPayload } = result;
      return NextResponse.json({
        alias,
        model: {
          id: model.id,
          name: model.name,
        },
        version: {
          id: version.id,
          number: version.version,
          stage: version.stage,
        },
        artifact: {
          sha256: _pythonModelInfo.sha256,
          size_bytes: _pythonModelInfo.size_bytes,
        },
        ...predictPayload,
      });
    } catch (err) {
      return predictBridgeErrorResponse(err);
    }
  });
}


// ──────────────────────────────────────────────────────────────────
// Bridge error → HTTP mapping
// ──────────────────────────────────────────────────────────────────


function predictBridgeErrorResponse(err: unknown): NextResponse {
  if (err instanceof RunnerPredictError) {
    // Python returned a structured `{code, message}` body. Surface the
    // same code so the API contract is uniform end-to-end.
    return NextResponse.json(
      { error: err.code, message: err.remoteMessage },
      { status: err.status },
    );
  }
  if (err instanceof RunnerHttpError) {
    return NextResponse.json(
      { error: 'RUNNER_HTTP_ERROR', message: err.bodyPreview },
      { status: 502 },
    );
  }
  if (err instanceof RunnerTimeoutError) {
    return NextResponse.json(
      { error: 'RUNNER_TIMEOUT', message: err.message },
      { status: 504 },
    );
  }
  if (err instanceof RunnerAbortError) {
    return NextResponse.json(
      { error: 'CLIENT_ABORTED', message: err.message },
      { status: 499 },
    );
  }
  if (err instanceof RunnerStreamError) {
    return NextResponse.json(
      { error: 'RUNNER_STREAM_ERROR', message: err.message },
      { status: 502 },
    );
  }
  if (err instanceof RegistryError) {
    return registryErrorResponse(err);
  }
  const message = err instanceof Error ? err.message : 'unknown';
  return NextResponse.json(
    { error: 'internal_error', message },
    { status: 500 },
  );
}
