// components/workspace/tabs/modelmanager/objecttype/schema-resolution/useAcknowledgeAllDeps.ts
//
// Phase D — POST hook for `acknowledge_dependencies_by_version`
// (acknowledge every pending break for an object_type in one
// transaction). Returns the precise count split (acknowledged vs
// already-clean) so the UI can render an honest toast.

'use client';

import { useState, useCallback } from 'react';

export interface AcknowledgeAllResponse {
  acknowledgedCount: number;
  skippedCount: number;
  dependencyIds: string[];
}

export interface UseAcknowledgeAllDepsState {
  loading: boolean;
  error: string | null;
  acknowledgeAll: (
    objectTypeId: string,
  ) => Promise<AcknowledgeAllResponse | null>;
  reset: () => void;
}

export function useAcknowledgeAllDeps(): UseAcknowledgeAllDepsState {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const acknowledgeAll = useCallback(
    async (objectTypeId: string): Promise<AcknowledgeAllResponse | null> => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/object-types/${encodeURIComponent(objectTypeId)}/acknowledge-all-deps`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const msg = body?.error ?? `acknowledge failed (${res.status})`;
          setError(msg);
          return null;
        }
        return (await res.json()) as AcknowledgeAllResponse;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'network error';
        setError(msg);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const reset = useCallback(() => {
    setError(null);
    setLoading(false);
  }, []);

  return { loading, error, acknowledgeAll, reset };
}
