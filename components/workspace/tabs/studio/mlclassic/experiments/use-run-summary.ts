'use client';

// components/workspace/tabs/studio/mlclassic/experiments/use-run-summary.ts
//
// Single source of truth for "does this run have a summary?". The
// query key is shared with AISummaryModal: the modal POSTs and
// `setQueryData` populates this same key, which makes the ActionBar's
// "Summarize with AI" → "View summary" flip happen the same render
// the response lands. No invalidation, no run-detail piggyback.
//
// Hydration: when the parent mounts, the hook fires a one-shot GET to
// the same endpoint. A 200 means a summary is persisted (sticky
// across sessions); a 404 means none yet and the button stays on
// "Summarize with AI". Either outcome is the right UI state.

import { useQuery } from '@tanstack/react-query';


export interface SummaryResponse {
  markdown: string;
  generated_at: string;
  model: string;
  tokens: { input: number; output: number };
  cached: boolean;
}


/** Shared cache key — co-owned by AISummaryModal. Don't fork. */
export function summaryQueryKey(runId: string) {
  return ['ml', 'runs', runId, 'summary'] as const;
}


export interface UseRunSummaryOptions {
  /** Skip the hydrating GET when the run isn't in a state where a
   *  summary could exist (e.g. non-succeeded runs). The endpoint
   *  would 404 anyway; this just avoids the round-trip. */
  enabled?: boolean;
}


export function useRunSummary(
  runId: string | null,
  { enabled = true }: UseRunSummaryOptions = {},
) {
  const query = useQuery<SummaryResponse | null>({
    queryKey: summaryQueryKey(runId ?? ''),
    enabled: !!runId && enabled,
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
    retry: false,
    queryFn: async (): Promise<SummaryResponse | null> => {
      const res = await fetch(`/api/ml/runs/${encodeURIComponent(runId!)}/summary`);
      if (res.status === 404) return null;
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `summary fetch failed (${res.status})`);
      }
      return (await res.json()) as SummaryResponse;
    },
  });

  return {
    summary: query.data ?? null,
    hasSummary: !!query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
