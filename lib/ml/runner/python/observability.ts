// lib/ml/runner/python/observability.ts
//
// Bridge to GET /serving/observability/{ws}/{model}/v{N} on the Python
// runner. Returns the runtime-side snapshot (cache residency + last
// health-loop probe). Node composes this with the DB-persisted
// `ml_model_aliases.last_health_*` columns to build the UI surface.
//
// Wire types mirror app/schemas.py:ObservabilityResponse.

import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';


export type CacheStatus = 'pinned' | 'warm' | 'absent';
export type LiveHealthStatus = 'ok' | 'failed';


export interface LiveHealthRecord {
  checked_at_ms: number;
  status: LiveHealthStatus;
  latency_ms: number;
  error: string | null;
}


export interface ObservabilityResponse {
  cache_status: CacheStatus;
  loaded_at_ms: number | null;
  size_bytes: number | null;
  sha256: string | null;
  live_health: LiveHealthRecord | null;
}


export interface ObservabilityViaPythonInput {
  workspaceId: string;
  modelId: string;
  version: number;
}


export interface ObservabilityViaPythonOptions {
  runnerUrl: string;
  token: string;
  /** Outer HTTP timeout. Default 3s — observability is a hot read for
   *  a periodically-refreshing UI panel; longer waits stall the panel. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}


export async function observabilityViaPython(
  input: ObservabilityViaPythonInput,
  opts: ObservabilityViaPythonOptions,
): Promise<ObservabilityResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const httpTimeoutMs = opts.timeoutMs ?? 3_000;

  const url =
    `${trimTrailingSlash(opts.runnerUrl)}/serving/observability/` +
    `${encodeURIComponent(input.workspaceId)}/` +
    `${encodeURIComponent(input.modelId)}/` +
    `v${input.version}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), httpTimeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.token}` },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new RunnerTimeoutError(httpTimeoutMs);
    }
    throw new RunnerStreamError(
      err instanceof Error ? err.message : String(err),
      { cause: err },
    );
  } finally {
    clearTimeout(timer);
  }

  const bodyText = await response.text();
  if (!response.ok) {
    const preview = bodyText.length > 300 ? `${bodyText.slice(0, 300)}…` : bodyText;
    throw new RunnerHttpError(response.status, preview);
  }

  try {
    return JSON.parse(bodyText) as ObservabilityResponse;
  } catch (err) {
    throw new RunnerStreamError(
      `invalid JSON from /serving/observability: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}


function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
