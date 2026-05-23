// components/workspace/tabs/studio/mlclassic/useModelVersionStatus.ts
//
// Polling hook for a single model version's lifecycle. Used by the
// Upload tab to flip from "Uploading…" → "Validating…" → "Ready" in
// real time without page refreshes.
//
// Polling cadence:
//   • 2.5 s while status ∈ {uploading, validating}
//   • false (stop) when status ∈ {ready, failed}
//   • Pauses in background tab (saves Clerk dev quota — matches the
//     useHubBridge / useMLRecentRuns convention)
//
// The full version row is returned (typed as ModelVersion from the
// registry), so callers can read `failure_reason`, `artifact_hash`,
// `size_bytes`, etc. without a second fetch.

'use client';

import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ModelVersion } from '@/lib/ml/registry';

interface SingleVersionResponse {
  version: ModelVersion;
  transitions?: unknown;
}

export interface UseModelVersionStatusOptions {
  /** Override the poll interval. Defaults to 2.5 s. */
  intervalMs?: number;
  /** Set to false to disable the hook (e.g. when `versionNumber` is null). */
  enabled?: boolean;
}

export function useModelVersionStatus(
  modelNameOrId: string,
  versionNumber: number | null,
  opts: UseModelVersionStatusOptions = {},
) {
  const intervalMs = opts.intervalMs ?? 2500;
  const enabled = (opts.enabled ?? true) && versionNumber !== null && !!modelNameOrId;

  const query = useQuery({
    queryKey: keys.ml.versions.byNumber(modelNameOrId, versionNumber ?? -1),
    enabled,
    staleTime: 0,
    refetchIntervalInBackground: false,
    queryFn: async (): Promise<ModelVersion> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${versionNumber}`,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `version fetch failed (${res.status})`);
      }
      const data: SingleVersionResponse = await res.json();
      return data.version;
    },
    refetchInterval: (q) => {
      const v = q.state.data as ModelVersion | undefined;
      if (!v) return intervalMs;
      return v.status === 'ready' || v.status === 'failed' ? false : intervalMs;
    },
  });

  return {
    version: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
    /** True once the version reached a terminal state. */
    isTerminal: query.data?.status === 'ready' || query.data?.status === 'failed',
  };
}
