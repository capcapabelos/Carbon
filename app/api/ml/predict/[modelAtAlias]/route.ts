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
// Workspace scoping (dual auth):
//   - Clerk caller → supabaseRLS, Clerk JWT injected per query → RLS
//     filters to caller's workspace.
//   - API-key caller (Bearer sk_live_…) → supabaseAdmin, RLS bypassed,
//     but every registry helper below receives ctx.workspaceId as the
//     scoping filter (already required by their signatures). The API
//     key was verified at the middleware to belong to that workspace,
//     so the explicit-filter contract is equivalent to RLS here.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  ModelAtAliasInvalidError,
  RegistryError,
  assertSupportedAlgorithm,
  deriveTaskFromAlgorithm,
  getAlgorithmForVersion,
  getModelByName,
  getVersionById,
  parseModelAtAlias,
  registryErrorResponse,
  resolveAlias,
} from '@/lib/ml/registry';
import type { ExternalConfig } from '@/lib/ml/registry';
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
    // Algorithm resolution: prefer version.algorithm (upload-derived
    // versions have it stamped by validate-artifact worker from the
    // joblib FQN). Fall back to the training run's config.algorithm
    // only when the version row doesn't carry one (legacy run-derived
    // rows from before PR6 — newer ones stamp both).
    //
    // dbForAuth(ctx) picks supabaseRLS for Clerk callers (per-query
    // JWT, RLS enforced) and supabaseAdmin for API-key callers
    // (workspace_id passed explicitly on every lookup below).
    const db = dbForAuth(ctx);
    let resolution;
    try {
      const model = await getModelByName(db, ctx.workspaceId, modelName);
      const aliasRow = await resolveAlias(db, {
        modelId: model.id,
        alias,
      });
      const version = await getVersionById(db, aliasRow.versionId);
      const rawAlgorithm = version.algorithm
        ?? (await getAlgorithmForVersion(db, version.runId));
      // Narrow string → SupportedAlgorithm. Throws RegistryError if
      // the DB-stored value drifted out of the supported set (e.g.
      // adapter renamed without a backfill).
      const algorithm = assertSupportedAlgorithm(
        rawAlgorithm,
        `version_id=${version.id}`,
      );
      resolution = { model, aliasRow, version, algorithm };
    } catch (err) {
      return registryErrorResponse(err);
    }
    const { model, aliasRow, version, algorithm } = resolution;

    // ── 4a. Deployment-state gate (Foundry-parity Fase 4) ─────
    // The alias row now carries a lifecycle state. /predict is only
    // allowed when the deployment has been probed successfully. Any
    // other state returns a precise error so the SDK + UI can react:
    //
    //   starting | pending  → 503 + Retry-After:5  (caller should poll)
    //   disabled            → 503 + DEPLOYMENT_DISABLED  (operator killed)
    //   failed              → 503 + DEPLOYMENT_FAILED    (probe error)
    //   degraded            → serve (transient blip from re-probe; the
    //                                next ok probe restores 'ready')
    //   ready               → serve
    //
    // We surface last_health_error on failed so the caller doesn't have
    // to make a second round-trip to /deploy/health for the diagnostic.
    const state = aliasRow.deploymentState;
    if (state === 'starting' || state === 'pending') {
      return NextResponse.json(
        {
          error: 'DEPLOYMENT_NOT_READY',
          message: `deployment is ${state} — probe in flight`,
          deployment_state: state,
        },
        { status: 503, headers: { 'Retry-After': '5' } },
      );
    }
    if (state === 'disabled') {
      return NextResponse.json(
        {
          error: 'DEPLOYMENT_DISABLED',
          message: 'deployment was disabled by an operator',
          deployment_state: state,
          disabled_at: aliasRow.disabledAt,
          disabled_by: aliasRow.disabledBy,
        },
        { status: 503 },
      );
    }
    if (state === 'failed') {
      return NextResponse.json(
        {
          error: 'DEPLOYMENT_FAILED',
          message: aliasRow.lastHealthError
            ?? 'deployment probe failed and no diagnostic was recorded',
          deployment_state: state,
          last_health_at: aliasRow.lastHealthAt,
          last_health_status: aliasRow.lastHealthStatus,
        },
        { status: 503 },
      );
    }

    // ── 4b. External-source fork (Phase 7) ───────────────────
    // Versions registered as external endpoints don't go through the
    // Python runner. We proxy the request body verbatim to the
    // configured URL, attach auth headers, and pass the response back
    // wrapped in our standard registry envelope.
    if (version.sourceType === 'external') {
      if (!version.externalConfig?.url) {
        return NextResponse.json(
          { error: 'EXTERNAL_CONFIG_MISSING', message: 'version has source_type=external but no external_config' },
          { status: 500 },
        );
      }
      return proxyExternal({
        modelName: model.name,
        modelId: model.id,
        versionId: version.id,
        versionNumber: version.version,
        alias,
        body,
        cfg: version.externalConfig,
      });
    }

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


// ──────────────────────────────────────────────────────────────────
// External proxy (Phase 7.3)
// ──────────────────────────────────────────────────────────────────

interface ProxyExternalInput {
  modelName: string;
  modelId: string;
  versionId: string;
  versionNumber: number;
  alias: string;
  /** Original request body — forwarded verbatim. */
  body: unknown;
  cfg: ExternalConfig;
}

/** Forwards the predict body to the configured external endpoint with
 *  auth + custom headers applied, then wraps the upstream response in
 *  our standard `{alias, model, version, ...}` envelope.
 *
 *  Security: auth tokens never leave the Node process — they're read
 *  from the DB row and written into the outbound headers here. The
 *  caller (whoever has the Clerk JWT) never sees them. */
async function proxyExternal(input: ProxyExternalInput): Promise<NextResponse> {
  const { cfg, modelName, modelId, versionId, versionNumber, alias, body } = input;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(cfg.headers ?? {}),
  };
  if (cfg.authType === 'bearer' && cfg.authToken) {
    headers['Authorization'] = `Bearer ${cfg.authToken}`;
  } else if (cfg.authType === 'basic' && cfg.authToken) {
    headers['Authorization'] = `Basic ${cfg.authToken}`;
  }

  const method = cfg.method ?? 'POST';
  // 30s budget — same order of magnitude as the Python /predict
  // bridge; tweak per-endpoint via headers if a customer needs more.
  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), 30_000);

  let upstreamStatus = 0;
  let upstreamBody: unknown = null;
  let upstreamText: string | null = null;
  try {
    const res = await fetch(cfg.url, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    upstreamStatus = res.status;
    try {
      upstreamBody = await res.json();
    } catch {
      // Non-JSON body — capture as text for forensics.
      upstreamText = await res.text().catch(() => null);
    }
  } catch (err) {
    clearTimeout(timeoutId);
    const aborted = (err as { name?: string }).name === 'AbortError';
    return NextResponse.json(
      {
        error: aborted ? 'EXTERNAL_TIMEOUT' : 'EXTERNAL_NETWORK_ERROR',
        message: err instanceof Error ? err.message : 'unknown network error',
      },
      { status: aborted ? 504 : 502 },
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (upstreamStatus < 200 || upstreamStatus >= 300) {
    return NextResponse.json(
      {
        error: `EXTERNAL_HTTP_${upstreamStatus}`,
        message: `external endpoint returned ${upstreamStatus}`,
        upstream: upstreamBody ?? upstreamText ?? null,
      },
      { status: 502 },
    );
  }

  return NextResponse.json({
    alias,
    model: { id: modelId, name: modelName },
    version: { id: versionId, number: versionNumber, sourceType: 'external' },
    upstream: upstreamBody,
  });
}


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
