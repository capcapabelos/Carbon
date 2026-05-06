// components/workspace/tabs/modelmanager/linktypes/schema-resolution/useRebindLinkFk.ts
//
// Phase E — POST hook for /api/link-types/{id}/rebind-fk.

'use client';

import { useState, useCallback } from 'react';

export interface RebindLinkFkResponse {
  linkType: {
    id: string;
    sourceTypeId: string | null;
    foreignKeyColumn: string;
    sourceDatasetId: string | null;
  };
  previousForeignKeyColumn: string | null;
  refreshedDeps: boolean;
}

export interface UseRebindLinkFkState {
  loading: boolean;
  error: string | null;
  rebindFk: (
    linkTypeId: string,
    newForeignKeyColumn: string,
  ) => Promise<RebindLinkFkResponse | null>;
  reset: () => void;
}

export function useRebindLinkFk(): UseRebindLinkFkState {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rebindFk = useCallback(
    async (
      linkTypeId: string,
      newForeignKeyColumn: string,
    ): Promise<RebindLinkFkResponse | null> => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/link-types/${encodeURIComponent(linkTypeId)}/rebind-fk`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newForeignKeyColumn }),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const msg = body?.error ?? `rebind failed (${res.status})`;
          setError(msg);
          return null;
        }
        return (await res.json()) as RebindLinkFkResponse;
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

  return { loading, error, rebindFk, reset };
}
