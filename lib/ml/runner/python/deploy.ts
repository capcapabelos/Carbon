// lib/ml/runner/python/deploy.ts
//
// Bridge to POST /deploy/probe on the Python ml-runner. Same shape as
// predictViaPython: build the typed body, fire fetch, handle errors
// uniformly, return the parsed response.
//
// The probe endpoint is non-streaming (1-shot JSON). It always returns
// HTTP 200 with the result in the body (status: ok | failed | timeout)
// — a non-2xx here means the runner itself is broken (no model cache,
// auth failure, network), not "this version failed to load". That
// distinction matters because Node treats the body verbatim when
// calling ml_record_deployment_health.

import {
  ML_BUCKETS,
  modelArtifactPath,
  signedDownloadUrl,
} from '@/lib/ml/storage';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';
import type {
  PredictSignatureField,
  SupportedAlgorithm,
  SupportedTask,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Wire types — mirror DeployProbeRequest / DeployProbeResponse on
// the Python side (services/ml-runner/app/schemas.py).
// ──────────────────────────────────────────────────────────────────


export interface DeployProbeRequest {
  workspace_id: string;
  model_id: string;
  version: number;

  /** Built-in algorithm dispatch — leave null when using a user adapter. */
  algorithm: SupportedAlgorithm | null;
  task: SupportedTask | null;

  model_download_url: string;
  expected_sha256: string | null;

  signature_inputs: PredictSignatureField[];

  /** User-adapter path (Approach A) — both set together. */
  adapter_source_url: string | null;
  adapter_class_name: string | null;

  /** Wall-clock budget for the probe. The runner enforces this and
   *  returns status='timeout' rather than raising — Node persists
   *  timeout as a probe outcome through ml_record_deployment_health. */
  timeout_seconds: number;
}


export type ProbeStatus = 'ok' | 'failed' | 'timeout';
export type ProbeStage =
  | 'adapter_resolve'
  | 'download'
  | 'load'
  | 'predict'
  | 'complete';


export interface DeployProbeResponse {
  status: ProbeStatus;
  error: string | null;
  stage: ProbeStage;
  latency_ms: number;
  cache_hit: boolean;
}


// ──────────────────────────────────────────────────────────────────
// Bridge config
// ──────────────────────────────────────────────────────────────────


/** Same TTL we use for predict — the cache uses the URL on first load
 *  and never again, so 30 min is way more than enough for the single
 *  download we do here. */
const MODEL_DOWNLOAD_TTL_SECONDS = 30 * 60;

/** Outer-wrap timeout — gives the Python handler's own probe budget
 *  (DeployProbeRequest.timeout_seconds, default 30s) headroom for slow
 *  Storage downloads before our HTTP client gives up. */
const DEFAULT_HTTP_TIMEOUT_MS = 60_000;


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface ProbeViaPythonInput {
  workspaceId: string;
  modelId: string;
  version: number;

  /** XOR: provide either (algorithm, task) for built-in adapters OR
   *  (adapterSourcePath, adapterClassName) for user-shipped adapters. */
  algorithm?: SupportedAlgorithm | null;
  task?: SupportedTask | null;
  adapterSourcePath?: string | null;
  adapterClassName?: string | null;

  artifactHash?: string | null;
  signatureInputs?: PredictSignatureField[];

  /** Probe-side budget — defaults to 30s. */
  probeTimeoutSeconds?: number;
}


export interface ProbeViaPythonOptions {
  runnerUrl: string;
  token: string;
  signal?: AbortSignal;
  /** Outer HTTP timeout — should always exceed probeTimeoutSeconds so
   *  the runner can return a structured timeout body rather than us
   *  timing out the connection. Defaults to 60s. */
  timeoutMs?: number;

  // Test injection
  fetchImpl?: typeof fetch;
  mintModelDownloadUrl?: (input: {
    workspaceId: string;
    modelId: string;
    version: number;
  }) => Promise<string>;
  mintAdapterDownloadUrl?: (input: {
    adapterSourcePath: string;
  }) => Promise<string>;
}


/**
 * Fire a deploy probe and return the structured result.
 *
 * Throws on transport-level errors (the runner is unreachable, the
 * model cache is unavailable, the auth token is wrong). A probe that
 * the runner ran to completion but that failed for adapter reasons
 * resolves with `{ status: 'failed', stage, error }`.
 */
export async function probeViaPython(
  input: ProbeViaPythonInput,
  opts: ProbeViaPythonOptions,
): Promise<DeployProbeResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const mintModel = opts.mintModelDownloadUrl ?? defaultMintModelDownloadUrl;
  const mintAdapter = opts.mintAdapterDownloadUrl ?? defaultMintAdapterDownloadUrl;
  const httpTimeoutMs = opts.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const probeTimeoutSeconds = input.probeTimeoutSeconds ?? 30.0;

  // Validate XOR contract early so callers see a clean error instead
  // of an opaque Pydantic 422 from the runner.
  const hasUserAdapter = !!input.adapterSourcePath && !!input.adapterClassName;
  const hasBuiltin = !!input.algorithm && !!input.task;
  if (!hasUserAdapter && !hasBuiltin) {
    throw new Error(
      'probeViaPython: provide either (algorithm,task) or (adapterSourcePath,adapterClassName)',
    );
  }
  if (hasUserAdapter && hasBuiltin) {
    throw new Error(
      'probeViaPython: cannot pass both (algorithm,task) and (adapterSourcePath,adapterClassName)',
    );
  }

  const modelDownloadUrl = await mintModel({
    workspaceId: input.workspaceId,
    modelId: input.modelId,
    version: input.version,
  });

  const adapterSourceUrl = hasUserAdapter
    ? await mintAdapter({ adapterSourcePath: input.adapterSourcePath! })
    : null;

  const body: DeployProbeRequest = {
    workspace_id: input.workspaceId,
    model_id: input.modelId,
    version: input.version,
    algorithm: hasUserAdapter ? null : input.algorithm!,
    task: hasUserAdapter ? null : input.task!,
    model_download_url: modelDownloadUrl,
    expected_sha256: input.artifactHash ?? null,
    signature_inputs: input.signatureInputs ?? [],
    adapter_source_url: adapterSourceUrl,
    adapter_class_name: hasUserAdapter ? input.adapterClassName! : null,
    timeout_seconds: probeTimeoutSeconds,
  };

  const url = `${trimTrailingSlash(opts.runnerUrl)}/deploy/probe`;
  const { signal, cleanup } = combineSignals(opts.signal, httpTimeoutMs);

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
      throw new RunnerTimeoutError(httpTimeoutMs);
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
      `failed reading /deploy/probe response: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  } finally {
    cleanup();
  }

  if (!response.ok) {
    // The runner returns non-2xx only when its own state is broken
    // (model cache down, auth failure). Surface as an HTTP error so the
    // caller can retry separately from a 200/'failed' outcome.
    const preview = bodyText.length > 300 ? `${bodyText.slice(0, 300)}…` : bodyText;
    throw new RunnerHttpError(response.status, preview);
  }

  let parsed: DeployProbeResponse;
  try {
    parsed = JSON.parse(bodyText) as DeployProbeResponse;
  } catch (err) {
    throw new RunnerStreamError(
      `invalid JSON from /deploy/probe: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  return parsed;
}


// ──────────────────────────────────────────────────────────────────
// H1 — Undeploy bridge (close-the-loop on disable/stop)
// ──────────────────────────────────────────────────────────────────


export interface UndeployRequest {
  workspace_id: string;
  model_id: string;
  version: number;
}


export interface UndeployResponse {
  was_pinned: boolean;
  pinned_count: number;
}


export interface UndeployViaPythonInput {
  workspaceId: string;
  modelId: string;
  version: number;
}


export interface UndeployViaPythonOptions {
  runnerUrl: string;
  token: string;
  /** Outer HTTP timeout. Default 5s — unpin is cheap (no IO) so a
   *  longer budget would just slow down the disable click for the
   *  operator when the runner is degraded. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}


/**
 * POST /undeploy on the Python runner. Returns the parsed response.
 *
 * Callers (the disable + archive routes) treat this as advisory: the
 * authoritative deployment_state already lives in the DB. If the
 * runner is unreachable, the caller should log and continue — the
 * pin will be released anyway on the next runner restart (the warmup
 * sweep filters by deployment_state and won't re-pin a disabled alias).
 */
export async function unpinViaPython(
  input: UndeployViaPythonInput,
  opts: UndeployViaPythonOptions,
): Promise<UndeployResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const httpTimeoutMs = opts.timeoutMs ?? 5_000;

  const body: UndeployRequest = {
    workspace_id: input.workspaceId,
    model_id: input.modelId,
    version: input.version,
  };

  const url = `${trimTrailingSlash(opts.runnerUrl)}/undeploy`;
  const { signal, cleanup } = combineSignals(undefined, httpTimeoutMs);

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
      throw new RunnerTimeoutError(httpTimeoutMs);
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
      `failed reading /undeploy response: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  } finally {
    cleanup();
  }

  if (!response.ok) {
    const preview = bodyText.length > 300 ? `${bodyText.slice(0, 300)}…` : bodyText;
    throw new RunnerHttpError(response.status, preview);
  }

  try {
    return JSON.parse(bodyText) as UndeployResponse;
  } catch (err) {
    throw new RunnerStreamError(
      `invalid JSON from /undeploy: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}


// ──────────────────────────────────────────────────────────────────
// Default URL mints — production wiring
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


async function defaultMintAdapterDownloadUrl(input: {
  adapterSourcePath: string;
}): Promise<string> {
  return signedDownloadUrl(ML_BUCKETS.MODELS, input.adapterSourcePath, {
    ttlSeconds: MODEL_DOWNLOAD_TTL_SECONDS,
  });
}


// ──────────────────────────────────────────────────────────────────
// Internals (mirror of predict.ts helpers — kept inline to avoid a
// shared util that ties the two bridges together prematurely)
// ──────────────────────────────────────────────────────────────────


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
