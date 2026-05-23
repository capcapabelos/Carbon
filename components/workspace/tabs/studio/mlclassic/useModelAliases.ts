// components/workspace/tabs/studio/mlclassic/useModelAliases.ts
//
// react-query hook listing every alias for one model. Used by:
//   • VersionsList — to render inline `@production` chips per row.
//   • LiveDeploymentTab — to render the active aliases table + curl.
//   • PromoteVersionModal — to surface "this alias currently points at
//     vN" so the user knows what they're overwriting.
//
// Polling: passive. Aliases change on explicit user action (promote /
// remove), so we rely on local invalidation. No refetchInterval.

'use client';

import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ModelAlias } from '@/lib/ml/registry';

interface ListResponse {
  aliases: ModelAlias[];
}

// `dev-stub` is the placeholder id used by MLClassicTab while the dev
// shortcut bypasses the create-model modal. Skipping the fetch keeps
// dev logs free of 404 noise without changing UI behaviour (the hook
// just returns [] earlier than it would via the 404 catch).
const STUB_IDS = new Set(['dev-stub']);

export function useModelAliases(modelNameOrId: string) {
  const query = useQuery({
    queryKey: keys.ml.aliases.list(modelNameOrId),
    enabled: !!modelNameOrId && !STUB_IDS.has(modelNameOrId),
    staleTime: 10_000,
    queryFn: async (): Promise<ModelAlias[]> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/aliases`,
      );
      // Treat 404 (model not in DB yet) as empty list.
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `aliases list failed (${res.status})`);
      }
      const data: ListResponse = await res.json();
      return data.aliases ?? [];
    },
  });

  return {
    aliases: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
  };
}
