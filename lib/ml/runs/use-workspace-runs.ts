// lib/ml/runs/use-workspace-runs.ts
//
// useWorkspaceRuns(filters) — TanStack Query hook for the workspace's
// ml_training_runs list. Wraps GET /api/ml/runs.
//
// Polling is opt-in: pass `pollIntervalMs` to refresh the list while
// a run is in flight (useful for the "Recent training runs" table on
// the Overview tab when a new run has just been submitted).
//
// The filter argument is part of the cache key so two consumers
// querying different statuses don't share results.

'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { RunStatus } from '../types';
import type { RunSummaryWire, RunsListResponse } from './types-detail';

// ─────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────

const DEFAULT_LIMIT = 50;
const DEFAULT_STALE_TIME_MS = 10_000;


// ─────────────────────────────────────────────────────────────────
// Pure fetcher — exported for tests + advanced consumers
// ─────────────────────────────────────────────────────────────────

export interface FetchWorkspaceRunsArgs {
  status?: RunStatus | null;
  limit?: number;
  modelId?: string | null;
}

/**
 * Direct fetch wrapper for `GET /api/ml/runs`. Encodes query params,
 * throws on non-2xx with the server error message, returns the typed
 * payload on success.
 */
export async function fetchWorkspaceRuns(
  args: FetchWorkspaceRunsArgs = {},
): Promise<RunsListResponse> {
  const limit = args.limit ?? DEFAULT_LIMIT;
  const status = args.status ?? null;
  const modelId = args.modelId && args.modelId.length > 0 ? args.modelId : null;
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (status) params.set('status', status);
  if (modelId) params.set('model_id', modelId);
  const res = await fetch(`/api/ml/runs?${params.toString()}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as any));
    throw new Error(
      body?.message || body?.error || `runs list failed (${res.status})`,
    );
  }
  return (await res.json()) as RunsListResponse;
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export interface UseWorkspaceRunsFilters {
  /** Filter by run status. `null` / `undefined` returns every status. */
  status?: RunStatus | null;
  /** Cap the page size (server clamps to 1–200). Defaults to 50. */
  limit?: number;
  /**
   * Phase 7.4 — restrict to runs spawned from this model id. Null /
   * undefined returns every workspace run. Empty string is treated
   * the same as null so callers can pass `selectedModel?.id ?? ''`
   * without conditional wiring.
   */
  modelId?: string | null;
}

export interface UseWorkspaceRunsOptions {
  /**
   * Refetch interval in ms while the query is mounted. Defaults to
   * disabled (single fetch + invalidate-driven refresh).
   * Pass e.g. `3000` to poll the list every 3 s while the Overview
   * tab is open and a run might be progressing.
   */
  pollIntervalMs?: number | false;
  /** Suppress the fetch (useful while a parent is still initialising). */
  enabled?: boolean;
}

export interface UseWorkspaceRunsResult {
  runs: RunSummaryWire[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  isFetching: boolean;
  query: UseQueryResult<RunsListResponse, Error>;
}

export function useWorkspaceRuns(
  filters: UseWorkspaceRunsFilters = {},
  options: UseWorkspaceRunsOptions = {},
): UseWorkspaceRunsResult {
  const limit = filters.limit ?? DEFAULT_LIMIT;
  const status = filters.status ?? null;
  // Treat empty string the same as null so callers can pass
  // `selectedModel?.id ?? ''` without conditional wiring.
  const modelId = filters.modelId && filters.modelId.length > 0
    ? filters.modelId
    : null;
  const pollIntervalMs = options.pollIntervalMs ?? false;

  const query = useQuery<RunsListResponse, Error>({
    queryKey: keys.ml.runs.list({ status, limit, modelId }),
    enabled: options.enabled ?? true,
    staleTime: DEFAULT_STALE_TIME_MS,
    refetchInterval: pollIntervalMs === false ? false : pollIntervalMs,
    queryFn: () => fetchWorkspaceRuns({ status, limit, modelId }),
  });

  return {
    runs: query.data?.runs ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isFetching: query.isFetching,
    query,
  };
}
