// components/workspace/tabs/modelmanager/objecttype/schema-resolution/useBulkRebind.ts
//
// Phase D — POST hook for the bulk-rebind endpoint. Sends every
// queued rebind in a single round-trip; the server applies them
// sequentially and refreshes the OT's schema_dependencies once.
// Returns per-property success/failure breakdown so the UI can
// render a precise summary toast.

'use client';

import { useState, useCallback } from 'react';

export interface BulkRebindEntry {
  propertyId: string;
  newColumnName: string;
  newDataType?: string;
  newSourceDatasetId?: string | null;
}

export interface BulkRebindApplied {
  propertyId: string;
  columnName: string;
  dataType: string;
  sourceDatasetId: string | null;
  previousColumn: string | null;
}

export interface BulkRebindFailed {
  propertyId: string;
  error: string;
}

export interface BulkRebindResponse {
  applied: BulkRebindApplied[];
  failed: BulkRebindFailed[];
  refreshedDeps: boolean;
}

export interface UseBulkRebindState {
  loading: boolean;
  error: string | null;
  rebindMany: (
    objectTypeId: string,
    rebinds: BulkRebindEntry[],
  ) => Promise<BulkRebindResponse | null>;
  reset: () => void;
}

export function useBulkRebind(): UseBulkRebindState {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rebindMany = useCallback(
    async (
      objectTypeId: string,
      rebinds: BulkRebindEntry[],
    ): Promise<BulkRebindResponse | null> => {
      if (rebinds.length === 0) return { applied: [], failed: [], refreshedDeps: false };
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/object-types/${encodeURIComponent(objectTypeId)}/properties/bulk-rebind`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rebinds }),
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const msg = body?.error ?? `bulk rebind failed (${res.status})`;
          setError(msg);
          return null;
        }
        return (await res.json()) as BulkRebindResponse;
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

  return { loading, error, rebindMany, reset };
}
