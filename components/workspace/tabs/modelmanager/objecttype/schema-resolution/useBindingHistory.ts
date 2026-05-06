// components/workspace/tabs/modelmanager/objecttype/schema-resolution/useBindingHistory.ts
//
// Phase C — fetch hook for the BindingTimeline. Polls
// /api/object-type-properties/[id]/history (or, in Phase E polish,
// /api/link-types/[id]/history when target.kind === 'link') once
// on mount and caches the response in component state. Call
// `reload()` after a rebind/acknowledge so the timeline picks up
// the freshly logged event without a full sidebar reload.
//
// Both endpoints return the same envelope shape so the shared
// BindingTimeline component renders either kind without forks.

'use client';

import { useEffect, useState, useCallback, useRef } from 'react';

export interface BindingHistoryProperty {
  id: string;
  objectTypeId: string;
  objectTypeName: string | null;
  columnName: string;
  displayName: string;
  dataType: string;
  sourceDatasetId: string | null;
  deprecatedAt: string | null;
  deprecationReason: string | null;
}

export interface BindingHistoryDataset {
  datasetId: string;
  datasetName: string | null;
}

export type TimelineEventKind =
  | 'created'
  | 'schema_version'
  | 'deprecated'
  | 'rebound'
  | 'acknowledged';

export interface SchemaVersionPayload {
  datasetId: string;
  datasetName: string | null;
  versionId: string;
  versionNumber: number;
  origin: string;
  isHead: boolean;
  columnPresent: boolean;
  columnType: string | null;
  change: 'added' | 'dropped' | 'retyped-compat' | 'retyped-cross' | 'unchanged';
  previousType?: string | null;
}

export interface ReboundPayload {
  previousColumnName?: string;
  previousDataType?: string;
  previousDatasetId?: string | null;
  newColumnName?: string;
  newDataType?: string;
  newDatasetId?: string | null;
  crossDataset?: boolean;
  typeChanged?: boolean;
}

export interface DeprecatedPayload {
  columnName?: string;
  dataType?: string;
  reason?: string;
  kindOfBreak?: 'cross-compat-retype' | 'column-dropped';
  retypedFrom?: string | null;
  retypedTo?: string | null;
}

export interface AcknowledgedPayload {
  columnRefs?: string[];
  previousVersionId?: string | null;
  newVersionId?: string;
  breakReason?: Record<string, unknown> | null;
}

export interface CreatedPayload {
  columnName: string;
  dataType: string;
  sourceDatasetId: string | null;
}

export interface BindingHistoryEvent {
  id: string;
  at: string;
  kind: TimelineEventKind;
  byUserId?: string | null;
  payload:
    | SchemaVersionPayload
    | ReboundPayload
    | DeprecatedPayload
    | AcknowledgedPayload
    | CreatedPayload
    | Record<string, unknown>;
}

export interface BindingHistoryResponse {
  property: BindingHistoryProperty;
  backingDatasets: BindingHistoryDataset[];
  events: BindingHistoryEvent[];
}

export interface UseBindingHistoryState {
  data: BindingHistoryResponse | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Targets a property by id (default) or a link_type by id when
 * `kind === 'link'`. Both endpoints return the same envelope, so
 * callers downstream (BindingTimeline) are kind-agnostic.
 */
export type BindingHistoryTarget =
  | { kind: 'property'; id: string }
  | { kind: 'link'; id: string }
  | null
  | undefined;

export function useBindingHistory(
  target: BindingHistoryTarget | string,
): UseBindingHistoryState {
  // Backwards compat: callers can still pass a bare propertyId string.
  const normalized: BindingHistoryTarget =
    typeof target === 'string'
      ? { kind: 'property', id: target }
      : target ?? null;

  const [data, setData] = useState<BindingHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const inflight = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  const targetKey = normalized ? `${normalized.kind}:${normalized.id}` : null;

  useEffect(() => {
    if (!normalized) {
      setData(null);
      setLoading(false);
      return;
    }
    inflight.current?.abort();
    const ctl = new AbortController();
    inflight.current = ctl;
    setLoading(true);
    setError(null);

    const url =
      normalized.kind === 'link'
        ? `/api/link-types/${encodeURIComponent(normalized.id)}/history`
        : `/api/object-type-properties/${encodeURIComponent(normalized.id)}/history`;

    fetch(url, { signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        return (await res.json()) as BindingHistoryResponse;
      })
      .then((json) => {
        if (ctl.signal.aborted) return;
        setData(json);
      })
      .catch((err) => {
        if (ctl.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'fetch failed');
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });

    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, reloadKey]);

  return { data, loading, error, reload };
}
