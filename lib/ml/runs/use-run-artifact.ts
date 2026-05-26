// lib/ml/runs/use-run-artifact.ts
//
// useRunArtifactJson(runId, artifactId) — TanStack Query hook that
// hops twice:
//   1. GET /api/ml/runs/:runId/artifacts/:artifactId/download-url
//      → server mints a signed URL against ml-artifacts.
//   2. GET <signed_url> → browser fetches the JSON body directly
//      from Supabase Storage's CDN.
//
// Why two hops:
//   - Keeps Supabase keys out of the browser (the server mints).
//   - The body is fetched directly from the storage edge — no
//     proxy through our Vercel function, so artifacts up to 1 GB
//     never touch our Lambda memory.
//   - The signed URL is cached by TanStack Query for `staleTime`,
//     so subtab switches don't re-mint or re-download.

'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

// ─────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────

/** Treat as fresh for 5 min so subtab toggles don't re-fetch. */
const DEFAULT_STALE_TIME_MS = 5 * 60 * 1000;

// ─────────────────────────────────────────────────────────────────
// Pure fetcher — exported for tests
// ─────────────────────────────────────────────────────────────────

interface DownloadUrlResponse {
  url: string;
  expires_at: string;
  content_type: string | null;
}

/**
 * Fetches the signed URL, then the JSON body. Generic over the
 * artifact's parsed shape so callers can declare what they expect:
 * `fetchRunArtifactJson<LeaderboardWire>(...)`.
 */
export async function fetchRunArtifactJson<T>(
  runId: string,
  artifactId: string,
): Promise<T> {
  const urlRes = await fetch(
    `/api/ml/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}/download-url`,
  );
  if (!urlRes.ok) {
    const body = await urlRes.json().catch(() => ({} as any));
    throw new Error(
      body?.message || body?.error || `download-url failed (${urlRes.status})`,
    );
  }
  const urlBody = (await urlRes.json()) as DownloadUrlResponse;

  const dl = await fetch(urlBody.url);
  if (!dl.ok) {
    throw new Error(`artifact body fetch failed (${dl.status})`);
  }
  return (await dl.json()) as T;
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export interface UseRunArtifactJsonOptions {
  /**
   * Overrides the default 5-min cache. JSON sidecars are immutable
   * per run, so longer staleTime is safe; the only reason to lower
   * it is a forced re-fetch after dev iteration.
   */
  staleTime?: number;
  /** Disable the fetch when the parent isn't ready yet. */
  enabled?: boolean;
}

export interface UseRunArtifactJsonResult<T> {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  query: UseQueryResult<T, Error>;
}

/**
 * Render-friendly hook for one artifact. Returns `undefined` data
 * until both fetches resolve.
 *
 * For `null` / `undefined` artifactIds the query is disabled —
 * callers can wire it to a derived id (e.g. "find the leaderboard
 * artifact in run.artifacts and call this hook with its id") and
 * not worry about gating themselves.
 */
export function useRunArtifactJson<T = unknown>(
  runId: string | null | undefined,
  artifactId: string | null | undefined,
  options: UseRunArtifactJsonOptions = {},
): UseRunArtifactJsonResult<T> {
  const enabled =
    (options.enabled ?? true) &&
    !!runId &&
    !!artifactId;

  const query = useQuery<T, Error>({
    queryKey: keys.ml.runs.artifact(runId ?? '', artifactId ?? ''),
    enabled,
    staleTime: options.staleTime ?? DEFAULT_STALE_TIME_MS,
    queryFn: () => fetchRunArtifactJson<T>(runId!, artifactId!),
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    query,
  };
}
