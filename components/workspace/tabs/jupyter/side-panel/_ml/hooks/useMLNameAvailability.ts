// components/workspace/tabs/jupyter/side-panel/_ml/hooks/useMLNameAvailability.ts
//
// useMLNameAvailability — debounced model name existence check.
//
// Queries GET /api/ml/models?name=<name> and reports whether a
// model with that name already exists in the registry.
//
// The result is informational — the wizard allows the user to
// proceed even if the model exists (they are adding a new version).
//
// Uses React Query with a 400ms debounce:
//   • enabled only when name.trim().length >= 2
//   • staleTime: 15 s (unlikely to change while user types)
//   • no retry (we don't want UI jank mid-typing)

'use client';

import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

// Hardcoded workspace placeholder — will be resolved from context
// once the wizard integrates with a workspace-aware provider.
// For now, an empty workspaceId still allows the fetch to run.
const WORKSPACE_PLACEHOLDER = 'default';

export type NameAvailabilityState = 'idle' | 'checking' | 'available' | 'taken';

export interface NameAvailabilityResult {
  state: NameAvailabilityState;
  /** True when a model with this name already exists. */
  exists: boolean;
}

export function useMLNameAvailability(name: string): NameAvailabilityResult {
  const [debouncedName, setDebouncedName] = useState(name);

  // 400ms debounce — avoids hammering the API on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebouncedName(name), 400);
    return () => clearTimeout(t);
  }, [name]);

  const trimmed = debouncedName.trim();
  const enabled = trimmed.length >= 2;

  const query = useQuery({
    queryKey: keys.ml.models.checkName(WORKSPACE_PLACEHOLDER, trimmed),
    queryFn: async (): Promise<{ exists: boolean }> => {
      const res = await fetch(
        `/api/ml/models?name=${encodeURIComponent(trimmed)}`,
      );
      if (!res.ok) throw new Error(`name check failed (${res.status})`);
      const data = await res.json();
      // The backend returns { models: [...] }. A non-empty array
      // means a model with this exact name exists.
      const models = data.models ?? [];
      return { exists: Array.isArray(models) && models.length > 0 };
    },
    enabled,
    staleTime: 15_000,
    retry: 0,
  });

  // If the raw (not-yet-debounced) name is still being typed,
  // show 'checking' to give instant visual feedback.
  const isTyping = name !== debouncedName;

  if (!enabled)                            return { state: 'idle',      exists: false };
  if (isTyping || query.isFetching)        return { state: 'checking',  exists: false };
  if (query.isError || query.data == null) return { state: 'idle',      exists: false };

  const exists = query.data.exists;
  return {
    state:  exists ? 'taken' : 'available',
    exists,
  };
}
