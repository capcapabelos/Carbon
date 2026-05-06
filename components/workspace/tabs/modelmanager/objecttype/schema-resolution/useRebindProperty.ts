// components/workspace/tabs/modelmanager/objecttype/schema-resolution/useRebindProperty.ts
//
// Phase B — POST hook for the property rebind RPC. Uses the
// canonical /api/object-type-properties/[id]/rebind endpoint, which
// owns the atomic RPC call + post-rebind dependency refresh.
//
// Signature is intentionally narrow: the panel decides everything
// except the round-trip. Callers receive the canonical property
// shape echoed back from the server (deprecated_at cleared, new
// column_name/data_type applied).

'use client';

import { useState, useCallback } from 'react';

export interface RebindRequest {
  propertyId: string;
  newColumnName: string;
  /** Canonical type label. Send when cross-compatGroup so the
   *  property's data_type label stays coherent with the picked
   *  column's actual type. Within-compat rebinds can omit. */
  newDataType?: string;
  /** Pass when re-binding crosses datasets. Omit to keep current. */
  newSourceDatasetId?: string | null;
}

export interface RebindResponse {
  property: {
    id: string;
    objectTypeId: string;
    columnName: string;
    dataType: string;
    sourceDatasetId: string | null;
    deprecatedAt: string | null;
    deprecationReason: string | null;
  };
  previousColumn: string | null;
  previousDatasetId: string | null;
  refreshedDeps: boolean;
}

export interface UseRebindPropertyState {
  loading: boolean;
  error: string | null;
  rebind: (req: RebindRequest) => Promise<RebindResponse | null>;
  reset: () => void;
}

export function useRebindProperty(): UseRebindPropertyState {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rebind = useCallback(async (req: RebindRequest): Promise<RebindResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/object-type-properties/${encodeURIComponent(req.propertyId)}/rebind`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            newColumnName: req.newColumnName,
            newDataType: req.newDataType,
            newSourceDatasetId: req.newSourceDatasetId ?? null,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const msg =
          body?.error ?? `rebind failed (${res.status})`;
        setError(msg);
        return null;
      }
      const data = (await res.json()) as RebindResponse;
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'network error';
      setError(msg);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const reset = useCallback(() => {
    setError(null);
    setLoading(false);
  }, []);

  return { loading, error, rebind, reset };
}
