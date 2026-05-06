// components/workspace/tabs/modelmanager/linktypes/schema-resolution/useLinkHealth.ts
//
// Phase E — fetch hook for the link_type health banner. Calls
// /api/link-types/{id}/health which returns the link's current
// shape (joinMethod, FK column, source dataset) plus its
// schema_dependencies row (health_status + last_break_reason).
//
// `reload()` is exposed so the banner can refresh itself after a
// rebind / acknowledge without a full sidebar reload.

'use client';

import { useEffect, useState, useCallback, useRef } from 'react';

export type LinkJoinMethod = 'fk' | 'backing_object' | 'join_table';
export type LinkHealthStatus = 'healthy' | 'degraded' | 'broken';

export interface LinkHealthLinkType {
  id: string;
  name: string;
  displayName: string | null;
  sourceTypeId: string | null;
  targetTypeId: string | null;
  cardinality: string;
  foreignKeyColumn: string | null;
  joinMethod: LinkJoinMethod;
  backingObjectTypeId: string | null;
  joinDatasetId: string | null;
}

export interface LinkHealthDependency {
  id: string;
  datasetId: string;
  datasetName: string | null;
  healthStatus: LinkHealthStatus;
  lastBreakReason: Record<string, unknown> | null;
  columnRefs: string[];
  lastAcknowledgedVersionId: string | null;
  pinnedVersionId: string | null;
  lastHealthCheckAt: string | null;
}

export interface LinkHealthSourceDataset {
  id: string;
  name: string | null;
}

export interface LinkHealthResponse {
  linkType: LinkHealthLinkType;
  dependency: LinkHealthDependency | null;
  sourceDataset: LinkHealthSourceDataset | null;
}

export interface UseLinkHealthState {
  data: LinkHealthResponse | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useLinkHealth(
  linkTypeId: string | null | undefined,
): UseLinkHealthState {
  const [data, setData] = useState<LinkHealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const inflight = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!linkTypeId) {
      setData(null);
      setLoading(false);
      return;
    }
    inflight.current?.abort();
    const ctl = new AbortController();
    inflight.current = ctl;
    setLoading(true);
    setError(null);

    fetch(`/api/link-types/${encodeURIComponent(linkTypeId)}/health`, {
      signal: ctl.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        return (await res.json()) as LinkHealthResponse;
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
  }, [linkTypeId, reloadKey]);

  return { data, loading, error, reload };
}
