// components/workspace/tabs/studio/mlclassic/useInputExample.ts
//
// react-query hook that fetches the `input_example.json` attached to
// a model version (when present). Used by LiveDeploymentTab to render
// the curl body with real sample data instead of the placeholder.
//
// `null` means "explicitly absent" (the endpoint returned 404).
// `undefined` means "still loading / disabled".

'use client';

import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

const STUB_ID = 'dev-stub';

interface SuccessBody {
  inputExample: unknown;
}

export function useInputExample(
  modelNameOrId: string,
  versionNumber: number | null,
) {
  const enabled = !!modelNameOrId && modelNameOrId !== STUB_ID && versionNumber !== null;

  const query = useQuery({
    queryKey: keys.ml.inputExample.forVersion(modelNameOrId, versionNumber ?? -1),
    enabled,
    // Input examples are immutable per version — cache aggressively.
    staleTime: 60 * 60 * 1000,
    gcTime:    24 * 60 * 60 * 1000,
    queryFn: async (): Promise<unknown | null> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions/${versionNumber}/input-example`,
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `input-example fetch failed (${res.status})`);
      }
      const data: SuccessBody = await res.json();
      return data.inputExample ?? null;
    },
  });

  return {
    inputExample: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
