// components/workspace/tabs/jupyter/side-panel/_ml/hooks/useMLRecentRuns.ts
//
// useMLRecentRuns — fetches the 5 most recent ML runs for the
// current workspace, with adaptive polling.
//
// Polling behaviour:
//   • 30 s while at least one run is 'running' (active training)
//   • false (no polling) when all runs are terminal (finished/failed)
//
// The returned `latestPublishedVersionId` is the bridge to
// useMLModels: when it transitions from null → string, a new model
// version just landed in the registry, and the models list should
// be invalidated.

'use client';

import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export type RunStatus =
  | 'running'
  | 'finished'
  | 'failed'
  | 'cancelled'
  | 'pending';

export interface MLRun {
  id: string;
  name: string;
  experimentName: string | null;
  status: RunStatus;
  /** ISO timestamp when the run started. */
  startedAt: string | null;
  /** ISO timestamp when the run completed (any terminal state). */
  endedAt: string | null;
  /** If the run produced a registered model version, its ID. */
  publishedVersionId: string | null;
  /** Model name the run published to, if any. */
  modelName: string | null;
}

interface RunsResponse {
  runs: MLRun[];
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export function useMLRecentRuns(workspaceId: string) {
  const query = useQuery({
    queryKey: keys.ml.runs.recent(workspaceId),
    queryFn: async (): Promise<MLRun[]> => {
      const res = await fetch(`/api/ml/runs?limit=5&sort=recent`);
      if (!res.ok) throw new Error(`Failed to fetch runs (${res.status})`);
      const data: RunsResponse = await res.json();
      return data.runs ?? [];
    },
    staleTime: 5_000,
    // Adaptive polling:
    //   • Poll every 30 s if any run is actively running
    //   • Stop polling when all runs are terminal
    refetchInterval: (query) => {
      const runs = query.state.data as MLRun[] | undefined;
      if (!runs) return 30_000; // initial state — poll until first response
      const hasActive = runs.some((r) => r.status === 'running' || r.status === 'pending');
      return hasActive ? 30_000 : false;
    },
    // Pause polling when the browser tab is in the background — see
    // useHubBridge for rationale (Clerk dev rate-limit pressure).
    refetchIntervalInBackground: false,
  });

  const runs = query.data ?? [];

  // Expose the latest publishedVersionId so the parent (MLPanel)
  // can wire it to useMLModels for surgical invalidation.
  const latestPublishedVersionId =
    runs.find((r) => r.publishedVersionId != null)?.publishedVersionId ?? null;

  return {
    runs,
    latestPublishedVersionId,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
  };
}
