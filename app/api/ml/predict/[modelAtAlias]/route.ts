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
  getVersionByIdForServing,
  parseModelAtAlias,
  registryErrorResponse,
  resolveAlias,
} from '@/lib/ml/registry';
import type { ExternalConfig } from '@/lib/ml/registry';
import { predictViaAlias, predictViaPython } from '@/lib/ml/runner/python/predict';
import type { PredictResponse } from '@/lib/ml/runner/python/types';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerPredictError,
  RunnerStreamError,
  RunnerTimeoutError,
} from '@/lib/ml/runner/python/errors';
import { performGuardedEgress } from '@/lib/ml/registry/egress-core';
import { mintEgressContext } from '@/lib/ml/registry/egress-context';
import {
  externalCircuitBreaker,
  externalCircuitKey,
} from '@/lib/ml/registry/external-circuit-breaker';
import { validateUpstreamResponse } from '@/lib/ml/registry/external-output-validator';
import { checkPredictRateLimit } from '@/lib/ml/predict-rate-limiter';


// EH-3.2 — Per-request instances cap. Beyond this we 413 so the
// caller chunks client-side. 1000 covers real enterprise batches with
// plenty of headroom while keeping a single request's footprint
// bounded (~few MB of JSON for typical wide rows).
const MAX_INSTANCES_PER_PREDICT = 1000;
import { recordInference } from '@/lib/ml/inference-log';
import type { InferenceSourceType } from '@/lib/ml/inference-log';
import type { ModelSignatureField } from '@/lib/ml/registry';
import type { SupabaseClient } from '@supabase/supabase-js';


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ modelAtAlias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    // EH-1.3 — start the latency clock here, before any DB / network
    // work. Audit rows only get written once we know which model +
    // version + alias served the call (post-resolution); pre-resolution
    // failures (path/body validation, runner-env missing) intentionally
    // do not produce an audit row because there's no model to attribute
    // them to.
    const startedAt = Date.now();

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
    // EH-3.2 — DoS guard. A pathological caller could otherwise pass
    // a million-row batch and either exhaust runner memory or starve
    // the request thread. Real batches in production sit under 1000;
    // we surface a precise 413 so legitimate-but-large callers know
    // to chunk client-side.
    if (instances.length > MAX_INSTANCES_PER_PREDICT) {
      return NextResponse.json(
        {
          error: 'INSTANCES_TOO_MANY',
          message:
            `body.instances has ${instances.length} rows but the per-request `
            + `cap is ${MAX_INSTANCES_PER_PREDICT}. Chunk the batch client-side.`,
          cap: MAX_INSTANCES_PER_PREDICT,
          received: instances.length,
        },
        { status: 413 },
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

    // ── 3a. Workspace rate limit (EH-3.1) ─────────────────────
    // Consume one token from the workspace's predict bucket.
    // Syntactically-broken requests above never reach this gate; only
    // well-formed predict attempts count toward the budget. Redis
    // outage → fail-open (allowed=true), so a transient infra hiccup
    // never denies legitimate traffic.
    const rl = await checkPredictRateLimit({ workspaceId: ctx.workspaceId });
    if (!rl.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
      return NextResponse.json(
        {
          error: 'RATE_LIMITED',
          message:
            `workspace predict budget exhausted — retry in ~${retryAfterSec}s`,
          retry_after_ms: rl.retryAfterMs,
          remaining: rl.remaining,
        },
        { status: 429, headers: { 'Retry-After': String(retryAfterSec) } },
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
      // ForServing variant: decrypts external_config.authToken (vs the
      // default `getVersionById` which redacts it). The predict route
      // is the only authorised consumer of the plaintext token; every
      // other read path (observability, health, list, UI details) MUST
      // keep using the default reader so the secret never leaves Node.
      const version = await getVersionByIdForServing(db, aliasRow.versionId);
      // Algorithm only applies to built-in adapter versions. External
      // versions are served by the proxy/egress forks below; user-adapter
      // (notebook) versions resolve their adapter inside the runner via
      // /predict/alias — neither carries a registry algorithm. Mirrors the
      // deploy route's conditional resolution, so adapter models that
      // deploy fine can also be served instead of 404-ing on RUN_NOT_FOUND.
      const hasUserAdapter =
        !!version.adapterSourcePath && !!version.adapterClassName;
      let algorithm: Awaited<ReturnType<typeof getAlgorithmForVersion>> | null = null;
      if (version.sourceType !== 'external' && !hasUserAdapter) {
        const rawAlgorithm = version.algorithm
          ?? (await getAlgorithmForVersion(db, version.runId));
        // Narrow string → SupportedAlgorithm. Throws RegistryError if
        // the DB-stored value drifted out of the supported set (e.g.
        // adapter renamed without a backfill).
        algorithm = assertSupportedAlgorithm(
          rawAlgorithm,
          `version_id=${version.id}`,
        );
      }
      resolution = { model, aliasRow, version, algorithm, hasUserAdapter };
    } catch (err) {
      return registryErrorResponse(err);
    }
    const { model, aliasRow, version, algorithm, hasUserAdapter } = resolution;

    // ── 4-audit. Wire EH-1.3 fire-and-forget audit ────────────
    // Every post-resolution exit goes through `audit(...)` so the row
    // lands with the right status_code + error_code. Audit writes are
    // never awaited — the user's response is never blocked.
    const sourceType: InferenceSourceType =
      version.sourceType === 'external' ? 'external' : 'upload';
    const audit = buildAuditFn(db, {
      workspaceId:   ctx.workspaceId,
      modelId:       model.id,
      versionId:     version.id,
      alias,
      callerUserId:  ctx.userId,
      callerApiKeyId: ctx.apiKeyId,
      sourceType,
      instanceCount: instances.length,
      requestBody:   body,
      startedAt,
    });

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
      return audit(503, 'DEPLOYMENT_NOT_READY', NextResponse.json(
        {
          error: 'DEPLOYMENT_NOT_READY',
          message: `deployment is ${state} — probe in flight`,
          deployment_state: state,
        },
        { status: 503, headers: { 'Retry-After': '5' } },
      ));
    }
    if (state === 'disabled') {
      return audit(503, 'DEPLOYMENT_DISABLED', NextResponse.json(
        {
          error: 'DEPLOYMENT_DISABLED',
          message: 'deployment was disabled by an operator',
          deployment_state: state,
          disabled_at: aliasRow.disabledAt,
          disabled_by: aliasRow.disabledBy,
        },
        { status: 503 },
      ));
    }
    if (state === 'failed') {
      return audit(503, 'DEPLOYMENT_FAILED', NextResponse.json(
        {
          error: 'DEPLOYMENT_FAILED',
          message: aliasRow.lastHealthError
            ?? 'deployment probe failed and no diagnostic was recorded',
          deployment_state: state,
          last_health_at: aliasRow.lastHealthAt,
          last_health_status: aliasRow.lastHealthStatus,
        },
        { status: 503 },
      ));
    }

    // ── 4b. External-source fork (Phase 7) ───────────────────
    // Versions registered as external endpoints don't go through the
    // Python runner. We proxy the request body verbatim to the
    // configured URL, attach auth headers, and pass the response back
    // wrapped in our standard registry envelope.
    if (version.sourceType === 'external') {
      if (!version.externalConfig?.url) {
        return audit(500, 'EXTERNAL_CONFIG_MISSING', NextResponse.json(
          { error: 'EXTERNAL_CONFIG_MISSING', message: 'version has source_type=external but no external_config' },
          { status: 500 },
        ));
      }
      // Executable-external (mode A′): the adapter runs in the Python
      // runner and its outbound calls are mediated by /api/ml/egress.
      // Declarative ('proxy') external is served directly by Node below.
      if (version.externalMode === 'runner') {
        return externalRunnerPredict({
          workspaceId: ctx.workspaceId,
          modelName: model.name,
          modelId: model.id,
          versionId: version.id,
          versionNumber: version.version,
          versionStage: version.stage,
          alias,
          instances: instances as Array<Record<string, unknown>>,
          signatureOutputs: version.signature.outputs,
          runnerUrl,
          runnerToken,
          audit,
        });
      }

      return proxyExternal({
        workspaceId: ctx.workspaceId,
        modelName: model.name,
        modelId: model.id,
        versionId: version.id,
        versionNumber: version.version,
        alias,
        body,
        cfg: version.externalConfig,
        // EH-2.2: gated validation. Empty outputs → pass-through (no
        // signature declared). Non-empty → upstream payload is checked
        // against the contract; drift surfaces as EXTERNAL_SCHEMA_DRIFT.
        signatureOutputs: version.signature.outputs,
        audit,
      });
    }

    // ── 4c. User-adapter (notebook upload) fork ───────────────
    // Versions that shipped a BaseAdapter subclass have no registry
    // algorithm — the runner loads adapter.py + the model bytes and
    // runs predict() via /predict/alias (_predict_user_adapter). Node
    // has already gated on deployment_state above; the runner resolves
    // the alias itself, so we pass model_name + alias, not an algorithm.
    if (hasUserAdapter) {
      return userAdapterPredict({
        workspaceId:   ctx.workspaceId,
        modelName:     model.name,
        modelId:       model.id,
        versionId:     version.id,
        versionNumber: version.version,
        versionStage:  version.stage,
        alias,
        instances:     instances as Array<Record<string, unknown>>,
        runnerUrl,
        runnerToken,
        audit,
      });
    }

    // ── 5. Bridge call (built-in algorithm) ───────────────────
    if (!algorithm) {
      // Unreachable: external + user-adapter versions returned above.
      // The guard narrows `algorithm` to non-null for the bridge below.
      return audit(500, 'ALGORITHM_UNRESOLVED', NextResponse.json(
        {
          error: 'ALGORITHM_UNRESOLVED',
          message: 'no algorithm could be resolved for built-in serving',
        },
        { status: 500 },
      ));
    }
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
      return audit(200, null, NextResponse.json({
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
      }));
    } catch (err) {
      const response = predictBridgeErrorResponse(err);
      return audit(response.status, extractErrorCode(err), response);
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
  workspaceId: string;
  modelName: string;
  modelId: string;
  versionId: string;
  versionNumber: number;
  alias: string;
  /** Original request body — forwarded verbatim. */
  body: unknown;
  cfg: ExternalConfig;
  /** Declared output contract (`version.signature.outputs`). When
   *  non-empty, the upstream response is validated against it and
   *  drift surfaces as EXTERNAL_SCHEMA_DRIFT (502). Empty array =
   *  pre-EH-2.2 pass-through behaviour. */
  signatureOutputs: readonly ModelSignatureField[];
  /** Audit-wrap callback. Every NextResponse returned from
   *  proxyExternal goes through this so the fire-and-forget inference
   *  log captures the right status_code + error_code. */
  audit: AuditFn;
}


type AuditFn = (
  status: number,
  errorCode: string | null,
  response: NextResponse,
) => NextResponse;

/** Forwards the predict body to the configured external endpoint with
 *  auth + custom headers applied, then wraps the upstream response in
 *  our standard `{alias, model, version, ...}` envelope.
 *
 *  Security: auth tokens never leave the Node process — they're read
 *  from the DB row and written into the outbound headers here. The
 *  caller (whoever has the Clerk JWT) never sees them. */
async function proxyExternal(input: ProxyExternalInput): Promise<NextResponse> {
  const { cfg, workspaceId, modelName, modelId, versionId, versionNumber, alias, body, audit, signatureOutputs } = input;

  // Compose outbound headers. Auth tokens are read from the DB row and
  // attached here — they never leave the Node process; the caller
  // (whoever holds the Clerk JWT) never sees them.
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(cfg.headers ?? {}),
  };
  if (cfg.authType === 'bearer' && cfg.authToken) {
    headers['Authorization'] = `Bearer ${cfg.authToken}`;
  } else if (cfg.authType === 'basic' && cfg.authToken) {
    headers['Authorization'] = `Basic ${cfg.authToken}`;
  }

  // The guard sequence (circuit gate, SSRF re-validate, clamped fetch,
  // status classification, breaker accounting, schema validation) lives
  // in the shared egress-core. The declarative path records the breaker
  // inline (recordBreaker: true) and maps the neutral result below.
  const result = await performGuardedEgress({
    workspaceId,
    modelId,
    alias,
    method: cfg.method ?? 'POST',
    url: cfg.url,
    headers,
    body,
    timeoutMs: 30_000,
    signatureOutputs,
    recordBreaker: true,
  });

  switch (result.kind) {
    case 'circuit_open':
      return audit(503, 'CIRCUIT_OPEN', NextResponse.json(
        {
          error: 'CIRCUIT_OPEN',
          message:
            `circuit breaker is open for this endpoint — too many recent failures; `
            + `retry in ~${result.retryAfterSec}s`,
          opened_at_ms: result.openedAt,
          open_since_ms: result.openSinceMs,
        },
        { status: 503, headers: { 'Retry-After': String(result.retryAfterSec) } },
      ));

    case 'guard_reject':
      if (result.code === 'EXTERNAL_URL_UNSAFE') {
        return audit(502, 'EXTERNAL_URL_UNSAFE', NextResponse.json(
          { error: 'EXTERNAL_URL_UNSAFE', reason: result.reason, message: result.message },
          { status: 502 },
        ));
      }
      // EXTERNAL_TIMEOUT (504) / EXTERNAL_NETWORK_ERROR (502).
      return audit(result.httpStatus, result.code, NextResponse.json(
        { error: result.code, message: result.message },
        { status: result.httpStatus },
      ));

    case 'schema_drift':
      return audit(502, 'EXTERNAL_SCHEMA_DRIFT', NextResponse.json(
        {
          error: 'EXTERNAL_SCHEMA_DRIFT',
          message:
            `external endpoint response does not match signature.outputs `
            + `(${result.errors.length} ${result.errors.length === 1 ? 'issue' : 'issues'})`,
          errors: result.errors,
        },
        { status: 502 },
      ));

    case 'upstream':
      if (result.upstreamStatus < 200 || result.upstreamStatus >= 300) {
        const code = `EXTERNAL_HTTP_${result.upstreamStatus}`;
        return audit(502, code, NextResponse.json(
          {
            error: code,
            message: `external endpoint returned ${result.upstreamStatus}`,
            upstream: result.upstreamBody ?? result.upstreamText ?? null,
          },
          { status: 502 },
        ));
      }
      return audit(200, null, NextResponse.json({
        alias,
        model: { id: modelId, name: modelName },
        version: { id: versionId, number: versionNumber, sourceType: 'external' },
        upstream: result.upstreamBody,
      }));
  }
}


// ──────────────────────────────────────────────────────────────────
// Executable-external (mode A′) — runner-served, egress-mediated
// ──────────────────────────────────────────────────────────────────

// The deadline embedded in the signed egress context must finish BEFORE
// the runner round-trip budget below, so the runner fails with a clean
// EXTERNAL_TIMEOUT rather than the Node→runner call timing out ambiguously.
const EXTERNAL_RUNNER_DEADLINE_MS = 45_000;
const EXTERNAL_RUNNER_TIMEOUT_MS = 60_000;


interface ExternalRunnerInput {
  workspaceId: string;
  modelName: string;
  modelId: string;
  versionId: string;
  versionNumber: number;
  versionStage: string;
  alias: string;
  instances: Array<Record<string, unknown>>;
  signatureOutputs: readonly ModelSignatureField[];
  runnerUrl: string;
  runnerToken: string;
  audit: AuditFn;
}


/** Error codes that count as endpoint-health failures for the breaker on
 *  the error path (the success path uses the runner's per-predict
 *  aggregate instead). Guard/caller errors — origin, context, auth, 4xx —
 *  don't count, matching the declarative proxy's policy. */
function isEgressBreakerFailure(code: string | null): boolean {
  if (!code) return false;
  if (code === 'EXTERNAL_TIMEOUT' || code === 'EXTERNAL_NETWORK_ERROR' || code === 'EGRESS_RELAY_FAILED') {
    return true;
  }
  return code.startsWith('UPSTREAM_HTTP_5');
}


/** Serve an executable-external version. Mints the egress capability,
 *  drives the runner (which runs the adapter and relays each outbound call
 *  back through /api/ml/egress), then records the circuit breaker ONCE
 *  from the per-predict aggregate and validates the adapter's final output
 *  against the declared signature. */
async function externalRunnerPredict(input: ExternalRunnerInput): Promise<NextResponse> {
  const {
    workspaceId, modelName, modelId, versionId, versionNumber, versionStage,
    alias, instances, signatureOutputs, runnerUrl, runnerToken, audit,
  } = input;

  const circuitKey = externalCircuitKey(workspaceId, modelId, alias) + ':exec';
  const deadlineUnixMs = Date.now() + EXTERNAL_RUNNER_DEADLINE_MS;
  const { context, sig } = mintEgressContext({ workspaceId, modelId, versionId, alias, deadlineUnixMs });

  let result: PredictResponse;
  try {
    result = await predictViaAlias(
      {
        workspaceId,
        modelName,
        alias,
        instances,
        egressContext: context as unknown as Record<string, unknown>,
        egressSig: sig,
        egressDeadlineUnixMs: deadlineUnixMs,
      },
      { runnerUrl, token: runnerToken, timeoutMs: EXTERNAL_RUNNER_TIMEOUT_MS },
    );
  } catch (err) {
    const code = extractErrorCode(err);
    if (isEgressBreakerFailure(code)) externalCircuitBreaker.recordFailure(circuitKey);
    const response = predictBridgeErrorResponse(err);
    return audit(response.status, code, response);
  }

  // Record the breaker exactly once per predict from the runner's egress
  // aggregate. 'breaker_open' is the gate firing — no record.
  const egress = (result as { egress?: { outcome?: string } }).egress;
  if (egress?.outcome === 'failure') externalCircuitBreaker.recordFailure(circuitKey);
  else if (egress?.outcome === 'success') externalCircuitBreaker.recordSuccess(circuitKey);

  // Validate the adapter's final output against signature.outputs (gated
  // by length — empty = permissive pass-through, same as the proxy).
  const predictions = (result as { predictions?: unknown }).predictions;
  const validation = validateUpstreamResponse(predictions, signatureOutputs);
  if (!validation.ok) {
    externalCircuitBreaker.recordFailure(circuitKey);
    return audit(502, 'EXTERNAL_SCHEMA_DRIFT', NextResponse.json(
      {
        error: 'EXTERNAL_SCHEMA_DRIFT',
        message:
          `external adapter output does not match signature.outputs `
          + `(${validation.errors.length} ${validation.errors.length === 1 ? 'issue' : 'issues'})`,
        errors: validation.errors,
      },
      { status: 502 },
    ));
  }

  return audit(200, null, NextResponse.json({
    alias,
    model: { id: modelId, name: modelName },
    version: { id: versionId, number: versionNumber, stage: versionStage, sourceType: 'external' },
    predictions,
    provenance: {
      ssrf_validated: true,
      upstream_validated: signatureOutputs.length > 0,
    },
  }));
}


// ──────────────────────────────────────────────────────────────────
// User-adapter predict (notebook upload, Approach A)
// ──────────────────────────────────────────────────────────────────


interface UserAdapterPredictInput {
  workspaceId: string;
  modelName: string;
  modelId: string;
  versionId: string;
  versionNumber: number;
  versionStage: string;
  alias: string;
  instances: Array<Record<string, unknown>>;
  runnerUrl: string;
  runnerToken: string;
  audit: AuditFn;
}


/** Serve a user-adapter (notebook-imported) version. The runner loads
 *  adapter.py + the model bytes and runs predict() via /predict/alias
 *  (_predict_user_adapter). No egress (that's external-runner only) and
 *  no signature-output validation (the BaseAdapter contract is Any→Any).
 *  Node has already gated on deployment_state before calling this; the
 *  runner resolves the alias itself. */
async function userAdapterPredict(input: UserAdapterPredictInput): Promise<NextResponse> {
  const {
    workspaceId, modelName, modelId, versionId, versionNumber, versionStage,
    alias, instances, runnerUrl, runnerToken, audit,
  } = input;

  let result: PredictResponse;
  try {
    result = await predictViaAlias(
      { workspaceId, modelName, alias, instances },
      { runnerUrl, token: runnerToken },
    );
  } catch (err) {
    const response = predictBridgeErrorResponse(err);
    return audit(response.status, extractErrorCode(err), response);
  }

  const predictions = (result as { predictions?: unknown }).predictions;
  return audit(200, null, NextResponse.json({
    alias,
    model: { id: modelId, name: modelName },
    version: { id: versionId, number: versionNumber, stage: versionStage },
    predictions,
  }));
}


// ──────────────────────────────────────────────────────────────────
// EH-1.3 — Audit wiring (fire-and-forget inference log)
// ──────────────────────────────────────────────────────────────────


interface AuditMeta {
  workspaceId:   string;
  modelId:       string;
  versionId:     string;
  alias:         string;
  callerUserId:  string | null;
  callerApiKeyId: string | null;
  sourceType:    InferenceSourceType;
  instanceCount: number;
  requestBody:   unknown;
  startedAt:     number;
}


/** Returns a `(status, errorCode, response) → response` audit-wrap
 *  closure. Each post-resolution return in POST goes through it so
 *  the audit row carries the right HTTP status + application code.
 *  The audit write itself is fire-and-forget (handled inside
 *  `recordInference`); we attach a no-op `.catch()` so the promise
 *  rejection — should one ever escape `recordInference` — doesn't
 *  surface as an unhandled rejection at the runtime. */
function buildAuditFn(db: SupabaseClient, meta: AuditMeta): AuditFn {
  return (status, errorCode, response) => {
    void recordInference(db, {
      workspaceId:   meta.workspaceId,
      modelId:       meta.modelId,
      versionId:     meta.versionId,
      alias:         meta.alias,
      callerUserId:  meta.callerUserId,
      callerApiKeyId: meta.callerApiKeyId,
      sourceType:    meta.sourceType,
      statusCode:    status,
      errorCode,
      latencyMs:     Date.now() - meta.startedAt,
      instanceCount: meta.instanceCount,
      requestBody:   meta.requestBody,
    }).catch(() => undefined);
    return response;
  };
}


/** Derive the error_code column from a bridge exception. Mirrors the
 *  mapping done by `predictBridgeErrorResponse` so the audit row
 *  carries the same vocabulary the caller saw. */
function extractErrorCode(err: unknown): string {
  if (err instanceof RunnerPredictError) return err.code;
  if (err instanceof RunnerHttpError)    return 'RUNNER_HTTP_ERROR';
  if (err instanceof RunnerTimeoutError) return 'RUNNER_TIMEOUT';
  if (err instanceof RunnerAbortError)   return 'CLIENT_ABORTED';
  if (err instanceof RunnerStreamError)  return 'RUNNER_STREAM_ERROR';
  if (err instanceof RegistryError)      return err.code;
  return 'internal_error';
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
