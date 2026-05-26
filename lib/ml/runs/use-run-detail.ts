// lib/ml/runs/use-run-detail.ts
//
// useRunDetail(runId) — TanStack Query hook for a single training run.
//
// Polls the run while it's non-terminal so Overview + Experiments tabs
// hydrate live as training progresses:
//   - pending / running  → refetch every 3 s
//   - succeeded / failed / cancelled → stop polling (cache stays warm)
//
// Returns the full detail payload — run row + snapshot + params +
// metrics + artifacts. Callers decide which slice to render.
//
// Phase 4.6 will swap polling for SSE (the /events endpoint already
// streams phase events). For now polling is the simpler hammer.

'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import {
  isTerminalStatus,
  type RunDetailResponse,
} from './types-detail';

// ─────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────

/** Polling interval while the run hasn't reached a terminal status. */
const ACTIVE_POLL_INTERVAL_MS = 3000;

/** Treat as "fresh" so we don't refetch on remount during the same view. */
const TERMINAL_STALE_TIME_MS = 30_000;

/** Stub identifier used by MLClassicTab dev shortcut; skip the fetch. */
const STUB_IDS = new Set(['dev-stub', '']);


// ─────────────────────────────────────────────────────────────────
// Pure fetcher — exported for tests + advanced consumers
// ─────────────────────────────────────────────────────────────────

/**
 * Direct fetch wrapper for `GET /api/ml/runs/:runId`. Throws on
 * non-2xx (with the server error message if available); returns the
 * typed payload on success. Used by the hook above and by tests
 * that want to exercise the parsing path without React.
 */
export async function fetchRunDetail(runId: string): Promise<RunDetailResponse> {
  const res = await fetch(`/api/ml/runs/${encodeURIComponent(runId)}`);
  if (res.status === 404) {
    throw new Error('run_not_found');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as any));
    throw new Error(
      body?.message || body?.error || `run detail failed (${res.status})`,
    );
  }
  return (await res.json()) as RunDetailResponse;
}


/**
 * Decide whether the polling loop should continue. Exported as a
 * pure function so tests can lock in the "stop on terminal" contract
 * without spinning up a QueryClient.
 */
export function shouldKeepPolling(
  status: RunDetailResponse['run']['status'] | undefined,
  { stopOnTerminal = true }: { stopOnTerminal?: boolean } = {},
): boolean {
  if (!stopOnTerminal) return true;
  return !isTerminalStatus(status);
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export interface UseRunDetailOptions {
  /**
   * Override the polling interval used while the run is non-terminal.
   * Defaults to 3000 ms. Set to `false` to disable polling entirely
   * (single fetch on mount + invalidate-driven refresh thereafter).
   */
  pollIntervalMs?: number | false;
  /**
   * If `true` (default), the hook stops polling once the run row
   * carries a terminal status. Set to `false` if you want to keep
   * polling forever — useful for long-running test harnesses, never
   * in production UI.
   */
  stopOnTerminal?: boolean;
}

export interface UseRunDetailResult {
  data: RunDetailResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  isFetching: boolean;
  /** True after we've observed a terminal status at least once. */
  isTerminal: boolean;
  /** Raw TanStack query object for advanced consumers (refetch, etc.). */
  query: UseQueryResult<RunDetailResponse, Error>;
}

/**
 * Fetch a single training run's full detail. Polls while non-terminal.
 *
 * @param runId  The `ml_training_runs.id`. Pass an empty string or
 *               `'dev-stub'` to disable the fetch (useful for the
 *               dev-mode scratch model in MLClassicTab).
 */
export function useRunDetail(
  runId: string,
  options: UseRunDetailOptions = {},
): UseRunDetailResult {
  const pollIntervalMs = options.pollIntervalMs ?? ACTIVE_POLL_INTERVAL_MS;
  const stopOnTerminal = options.stopOnTerminal ?? true;

  const query = useQuery<RunDetailResponse, Error>({
    queryKey: keys.ml.runs.detail(runId),
    enabled: !!runId && !STUB_IDS.has(runId),
    staleTime: TERMINAL_STALE_TIME_MS,
    refetchInterval: (q) => {
      if (pollIntervalMs === false) return false;
      const data = q.state.data as RunDetailResponse | undefined;
      if (stopOnTerminal && isTerminalStatus(data?.run?.status)) return false;
      return pollIntervalMs;
    },
    queryFn: () => fetchRunDetail(runId),
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isFetching: query.isFetching,
    isTerminal: isTerminalStatus(query.data?.run?.status),
    query,
  };
}
