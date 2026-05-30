// lib/ml/runner/python/predict.ts
//
// `predictViaPython` — drives the Python POST /predict endpoint:
//   1. Mint a signed download URL for the registry's model.joblib.
//   2. Build the wire-shape PredictRequest body.
//   3. POST + parse JSON (1-shot, no SSE).
//   4. Map non-2xx structured bodies → RunnerPredictError, anything
//      else → RunnerHttpError / RunnerStreamError / RunnerAbortError /
//      RunnerTimeoutError.
//
// The bridge never holds Supabase credentials past the signed URL —
// the runner consumes them and downloads through the cache (PR6.3).
// Same trust boundary as /train.

import {
  ML_BUCKETS,
  modelArtifactPath,
  signedDownloadUrl,
} from '@/lib/ml/storage';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerPredictError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';
import type {
  PredictErrorBody,
  PredictRequest,
  PredictResponse,
  PredictSignatureField,
  SupportedAlgorithm,
  SupportedTask,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Config
// ──────────────────────────────────────────────────────────────────


/** TTL for the signed model download URL. The cache only uses the URL
 *  on a miss; once cached the URL doesn't matter. 30 min is generous
 *  for a multi-MB joblib over slow links. */
const MODEL_DOWNLOAD_TTL_SECONDS = 30 * 60;

/** Default wall-clock budget for the round-trip. Predict on a hot
 *  cached model is sub-second; first-touch cold-load can take 5–30s
 *  on a multi-MB boosting model. 60s leaves headroom for both. */
const DEFAULT_TIMEOUT_MS = 60_000;


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface PredictViaPythonInput {
  /** Identifies the registered model version. The signed download URL
   *  is computed from these — the bridge does NOT need the artifact_uri
   *  stored on `ml_model_versions`, just the addressable triplet. */
  workspaceId: string;
  modelId: string;
  version: number;

  algorithm: SupportedAlgorithm;
  task: SupportedTask;

  /** Optional integrity hash from `ml_model_versions.artifact_hash`.
   *  Forwarded to the runner; the cache fails-fast on mismatch. */
  artifactHash?: string | null;

  /** From `ml_model_versions.signature.inputs`. Used by the runner to
   *  validate `instances` before dispatching to the adapter. */
  signatureInputs: PredictSignatureField[];

  /** Row-of-objects payload. */
  instances: Array<Record<string, unknown>>;
}


export interface PredictViaPythonOptions {
  /** Base URL of the Python ml-runner. */
  runnerUrl: string;
  /** Bearer token. */
  token: string;
  /** Aborts the request. Combined with the timeout signal internally. */
  signal?: AbortSignal;
  /** Hard cap on the round-trip. Defaults to ${DEFAULT_TIMEOUT_MS}ms. */
  timeoutMs?: number;

  // Test injection points
  fetchImpl?: typeof fetch;
  mintModelDownloadUrl?: (input: {
    workspaceId: string;
    modelId: string;
    version: number;
  }) => Promise<string>;
}


/**
 * Drive POST /predict end-to-end. Returns the typed JSON response.
 *
 * Throws:
 *   - RunnerPredictError   on a structured `{code, message}` non-2xx body
 *   - RunnerHttpError      on an unstructured non-2xx (e.g. 502 from a proxy)
 *   - RunnerStreamError    on a connection failure or invalid JSON
 *   - RunnerAbortError     if the caller aborts
 *   - RunnerTimeoutError   if `timeoutMs` elapses
 */
export async function predictViaPython(
  input: PredictViaPythonInput,
  opts: PredictViaPythonOptions,
): Promise<PredictResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const mintDownload = opts.mintModelDownloadUrl ?? defaultMintModelDownloadUrl;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const modelDownloadUrl = await mintDownload({
    workspaceId: input.workspaceId,
    modelId: input.modelId,
    version: input.version,
  });

  const body: PredictRequest = {
    workspace_id: input.workspaceId,
    model_id: input.modelId,
    version: input.version,
    algorithm: input.algorithm,
    task: input.task,
    model_download_url: modelDownloadUrl,
    expected_sha256: input.artifactHash ?? null,
    signature_inputs: input.signatureInputs,
    instances: input.instances,
  };

  const url = `${trimTrailingSlash(opts.runnerUrl)}/predict`;
  const { signal, cleanup } = combineSignals(opts.signal, timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.token}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    cleanup();
    if (err instanceof Error && err.name === 'AbortError') {
      // Distinguish caller-aborted vs timeout-elapsed.
      if (opts.signal?.aborted) throw new RunnerAbortError();
      throw new RunnerTimeoutError(timeoutMs);
    }
    throw new RunnerStreamError(
      err instanceof Error ? err.message : String(err),
      { cause: err },
    );
  }

  let bodyText: string;
  try {
    bodyText = await response.text();
  } catch (err) {
    cleanup();
    throw new RunnerStreamError(
      `failed reading response body: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  } finally {
    cleanup();
  }

  if (!response.ok) {
    throw mapNon2xx(response.status, bodyText);
  }

  let parsed: PredictResponse;
  try {
    parsed = JSON.parse(bodyText) as PredictResponse;
  } catch (err) {
    throw new RunnerStreamError(
      `invalid JSON body from /predict: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  return parsed;
}


// ──────────────────────────────────────────────────────────────────
// M4 — Alias-based predict (thin proxy)
// ──────────────────────────────────────────────────────────────────
//
// predictViaAlias is intentionally thinner than predictViaPython:
//
//  • No signed URL minting — the Python runner owns the Supabase creds
//    and mints URLs internally on cache misses.
//  • No signature_inputs forwarding — the runner fetches them from the
//    alias resolver's DB query result.
//  • The body is just 4 fields: workspace_id, model_name, alias,
//    instances (+optional validate mode).
//
// This makes the Node layer a pure orchestration proxy; all ML-specific
// resolution logic lives in Python.


/**
 * Result metadata returned by :func:`predictViaAliasWithFallback`.
 * Tracks which code path served the request so operators can monitor
 * migration progress (M4.2 dual-read pattern).
 */
export interface PredictViaAliasResult {
  /** The predict response body. */
  response: PredictResponse;
  /**
   * ``"alias"`` if the request was served by the new ``/predict/alias``
   * path; ``"legacy"`` if it fell back to ``POST /predict``.
   */
  resolvedBy: 'alias' | 'legacy';
}


/** Input for the alias-based route. */
export interface PredictViaAliasInput {
  workspaceId: string;
  /** Exact model name in ml_registered_models. */
  modelName: string;
  /** Alias to resolve, e.g. 'production' or 'staging'. */
  alias: string;
  /** Row-of-objects payload. */
  instances: Array<Record<string, unknown>>;
  /**
   * Schema validation mode forwarded to the Python runner.
   * 'off' skips validation; 'soft' logs warnings; 'strict' returns 400.
   * Defaults to 'soft'.
   */
  validate?: 'off' | 'soft' | 'strict';

  /**
   * Mode A′ egress capability for executable-external versions. Node mints
   * the signed context and relays it here; the runner forwards it to
   * POST /api/ml/egress on each adapter outbound call. Omitted for every
   * non-external-runner serving path.
   */
  egressContext?: Record<string, unknown>;
  egressSig?: string;
  egressDeadlineUnixMs?: number;
}

export interface PredictViaAliasOptions {
  /** Base URL of the Python ml-runner. */
  runnerUrl: string;
  /** Bearer token. */
  token: string;
  /** Aborts the request. Combined with the timeout signal internally. */
  signal?: AbortSignal;
  /** Hard cap on the round-trip. Defaults to 60 s. */
  timeoutMs?: number;
  /** Test injection point — replaces global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Drive `POST /predict/alias` end-to-end.
 *
 * Returns the typed `PredictResponse` from the runner.
 *
 * Throws the same error family as `predictViaPython`:
 *   - RunnerPredictError   on a structured `{code, message}` non-2xx body
 *   - RunnerHttpError      on an unstructured non-2xx (proxy 502 etc.)
 *   - RunnerStreamError    on connection failure or invalid JSON
 *   - RunnerAbortError     if the caller aborts
 *   - RunnerTimeoutError   if `timeoutMs` elapses
 *
 * @example
 * ```ts
 * const result = await predictViaAlias(
 *   { workspaceId, modelName: 'churn', alias: 'production', instances },
 *   { runnerUrl: env.ML_RUNNER_URL, token: env.ML_RUNNER_TOKEN },
 * );
 * ```
 */
export async function predictViaAlias(
  input: PredictViaAliasInput,
  opts: PredictViaAliasOptions,
): Promise<PredictResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const body = {
    workspace_id: input.workspaceId,
    model_name:   input.modelName,
    alias:        input.alias,
    instances:    input.instances,
    validate:     input.validate ?? 'soft',
    ...(input.egressContext !== undefined
      ? {
          egress_context:          input.egressContext,
          egress_sig:              input.egressSig,
          egress_deadline_unix_ms: input.egressDeadlineUnixMs,
        }
      : {}),
  };

  const url = `${trimTrailingSlash(opts.runnerUrl)}/predict/alias`;
  const { signal, cleanup } = combineSignals(opts.signal, timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.token}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    cleanup();
    if (err instanceof Error && err.name === 'AbortError') {
      if (opts.signal?.aborted) throw new RunnerAbortError();
      throw new RunnerTimeoutError(timeoutMs);
    }
    throw new RunnerStreamError(
      err instanceof Error ? err.message : String(err),
      { cause: err },
    );
  }

  let bodyText: string;
  try {
    bodyText = await response.text();
  } catch (err) {
    cleanup();
    throw new RunnerStreamError(
      `failed reading /predict/alias response: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  } finally {
    cleanup();
  }

  if (!response.ok) {
    throw mapNon2xx(response.status, bodyText);
  }

  let parsed: PredictResponse;
  try {
    parsed = JSON.parse(bodyText) as PredictResponse;
  } catch (err) {
    throw new RunnerStreamError(
      `invalid JSON from /predict/alias: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  return parsed;
}


// ──────────────────────────────────────────────────────────────────
// M4.2 — Dual-read backwards compatible predict
// ──────────────────────────────────────────────────────────────────
//
// ``predictViaAliasWithFallback`` tries the new ``/predict/alias`` path
// first. If the runner returns ``ALIAS_NOT_FOUND`` the function falls
// back to the legacy ``predictViaPython`` path.
//
// This lets operators deploy the alias resolver + Python-side signed-URL
// minting without migrating every caller in one shot. The returned
// ``PredictViaAliasResult.resolvedBy`` field (\`"alias"\` or \`"legacy"\`)
// enables dashboards to track the migration progress and know exactly
// when the legacy path can be retired.


/** Input for :func:`predictViaAliasWithFallback`. */
export interface PredictViaAliasWithFallbackInput {
  /** Alias input — required (always try the new path first). */
  alias: PredictViaAliasInput;
  /**
   * Legacy fallback input — only used when the alias path returns
   * ``ALIAS_NOT_FOUND``. If omitted, a not-found alias propagates
   * as-is (no fallback attempted).
   */
  legacy?: PredictViaPythonInput;
}

/** Options for :func:`predictViaAliasWithFallback`. */
export interface PredictViaAliasWithFallbackOptions {
  runnerUrl: string;
  token: string;
  signal?: AbortSignal;
  timeoutMs?: number;

  // Test injection points
  fetchImpl?: typeof fetch;
  mintModelDownloadUrl?: PredictViaPythonOptions['mintModelDownloadUrl'];
}


/**
 * Dual-read predict: try ``/predict/alias`` first, fall back to
 * ``POST /predict`` (``predictViaPython``) when the alias isn't found.
 *
 * Returns a :class:`PredictViaAliasResult` that includes the response
 * body and a ``resolvedBy`` flag so consumers can emit observability
 * events without parsing the alias response twice.
 *
 * @example
 * ```ts
 * const { response, resolvedBy } = await predictViaAliasWithFallback(
 *   {
 *     alias: { workspaceId, modelName: 'churn', alias: 'production', instances },
 *     legacy: {
 *       workspaceId, modelId: resolvedModelId, version: 3,
 *       algorithm: 'xgboost_classifier', task: 'binary_classification',
 *       signatureInputs, instances,
 *     },
 *   },
 *   { runnerUrl: env.ML_RUNNER_URL, token: env.ML_RUNNER_TOKEN },
 * );
 *
 * if (resolvedBy === 'legacy') {
 *   metrics.increment('legacy_registry_hits');
 * }
 * ```
 */
export async function predictViaAliasWithFallback(
  input: PredictViaAliasWithFallbackInput,
  opts: PredictViaAliasWithFallbackOptions,
): Promise<PredictViaAliasResult> {
  try {
    const response = await predictViaAlias(input.alias, {
      runnerUrl:    opts.runnerUrl,
      token:        opts.token,
      signal:       opts.signal,
      timeoutMs:    opts.timeoutMs,
      fetchImpl:    opts.fetchImpl,
    });
    return { response, resolvedBy: 'alias' };
  } catch (err) {
    // Only ALIAS_NOT_FOUND triggers fallback — everything else
    // propagates so the caller sees the real error.
    if (
      err instanceof RunnerPredictError &&
      err.code === 'ALIAS_NOT_FOUND' &&
      input.legacy != null
    ) {
      const response = await predictViaPython(input.legacy, {
        runnerUrl:            opts.runnerUrl,
        token:                opts.token,
        signal:               opts.signal,
        timeoutMs:            opts.timeoutMs,
        fetchImpl:            opts.fetchImpl,
        mintModelDownloadUrl: opts.mintModelDownloadUrl,
      });
      return { response, resolvedBy: 'legacy' };
    }
    throw err;
  }
}


// ──────────────────────────────────────────────────────────────────
// Default minting — production wiring
// ──────────────────────────────────────────────────────────────────


async function defaultMintModelDownloadUrl(input: {
  workspaceId: string;
  modelId: string;
  version: number;
}): Promise<string> {
  const path = modelArtifactPath(
    input.workspaceId,
    input.modelId,
    input.version,
    'model.joblib',
  );
  return signedDownloadUrl(ML_BUCKETS.MODELS, path, {
    ttlSeconds: MODEL_DOWNLOAD_TTL_SECONDS,
  });
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function mapNon2xx(status: number, bodyText: string): RunnerError {
  // Try to parse the structured `{code, message}` shape; fall back to
  // a generic HTTP error if the body isn't what we expect.
  if (bodyText.trim().length > 0) {
    try {
      const parsed = JSON.parse(bodyText) as Partial<PredictErrorBody>;
      if (typeof parsed.code === 'string' && typeof parsed.message === 'string') {
        return new RunnerPredictError(status, parsed.code, parsed.message);
      }
    } catch {
      // Not JSON — fall through.
    }
  }
  const preview = bodyText.length > 200 ? `${bodyText.slice(0, 200)}…` : bodyText;
  return new RunnerHttpError(status, preview);
}


function combineSignals(
  caller: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (caller) {
    if (caller.aborted) {
      controller.abort();
    } else {
      caller.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const cleanup = () => {
    clearTimeout(timer);
    if (caller) caller.removeEventListener('abort', onCallerAbort);
  };

  return { signal: controller.signal, cleanup };
}


function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}


// Re-export the base error so consumers can `catch RunnerError` without
// importing from ./errors directly.
import type { RunnerError } from './errors';
