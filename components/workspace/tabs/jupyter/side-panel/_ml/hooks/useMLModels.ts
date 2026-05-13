// components/workspace/tabs/jupyter/side-panel/_ml/hooks/useMLModels.ts
//
// useMLModels — fetches the list of ML models registered in the
// current workspace.
//
// Backed by GET /api/ml/models which returns { models: [...] }.
// Surgical invalidation is triggered by useMLRecentRuns when a run
// completes and produces a publishedVersionId (new model version
// landed in the registry → refresh the models list).

'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { keys } from '@/lib/query/keys';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

export interface MLModelAlias {
  alias: string;
  versionId: string;
}

export interface MLModel {
  id: string;
  name: string;
  displayName: string | null;
  description: string | null;
  frameworkHint: string | null;
  isArchived: boolean;
  aliases: MLModelAlias[];
  latestVersion: {
    id: string;
    versionNumber: number;
    status: string;
  } | null;
}

interface ModelsResponse {
  models: MLModel[];
}

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export function useMLModels(workspaceId: string, options?: {
  /** Include archived models in the list. Default: false. */
  includeArchived?: boolean;
  /** A publishedVersionId to watch — when it changes, the model list
   *  is invalidated so the new version appears without manual refresh. */
  watchPublishedVersionId?: string | null;
}) {
  const queryClient = useQueryClient();
  const includeArchived = options?.includeArchived ?? false;
  const watchPublishedVersionId = options?.watchPublishedVersionId;

  const query = useQuery({
    queryKey: keys.ml.models.byWorkspace(workspaceId),
    queryFn: async (): Promise<MLModel[]> => {
      const url = includeArchived
        ? `/api/ml/models?includeArchived=true`
        : `/api/ml/models`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch models (${res.status})`);
      const data: ModelsResponse = await res.json();
      return data.models ?? [];
    },
    staleTime: 10_000,
  });

  // Surgical invalidation: when a run produces a publishedVersionId
  // (detected by the parent component via useMLRecentRuns), we
  // invalidate this query so the new version appears in the UI.
  useEffect(() => {
    if (watchPublishedVersionId) {
      queryClient.invalidateQueries({
        queryKey: keys.ml.models.byWorkspace(workspaceId),
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchPublishedVersionId]);

  return {
    models: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}
