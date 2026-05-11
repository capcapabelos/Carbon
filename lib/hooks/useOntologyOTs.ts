// lib/hooks/useOntologyOTs.ts
// ═══════════════════════════════════════════════════════════════════
// Fetches workspace object types from the model manager endpoint.
//
// Used by the SDK side-panel (SdkPanel.tsx) to render the list of
// available object types that the generated SDK can interact with.
//
// Data source: GET /api/model?includeArchived={bool}
//   Returns { objectTypes: ObjectTypeRow[] }
//
// The endpoint is workspace-scoped via Clerk RLS middleware —
// no manual workspaceId param needed.
// ═══════════════════════════════════════════════════════════════════

'use client';

import { useEffect, useRef, useState } from 'react';

// ── Types ─────────────────────────────────────────────────────────

export interface OntologyObjectType {
  id: string;
  name: string;
  displayName: string | null;
  recordCount: number | null;
  icon: string | null;
  color: string | null;
}

interface ObjectTypeRow {
  id: string;
  name: string;
  display_name: string | null;
  object_count: number | null;
  icon: string | null;
  color: string | null;
}

export interface UseOntologyOTsResult {
  items: OntologyObjectType[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

// ── Hook ──────────────────────────────────────────────────────────

export function useOntologyOTs(workspaceId: string, includeArchived?: boolean): UseOntologyOTsResult {
  const [items, setItems] = useState<OntologyObjectType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const fetchIdRef = useRef(0);

  // Track the last param so stale responses are dropped
  const paramRef = useRef(!!includeArchived);
  paramRef.current = !!includeArchived;

  const fetchItems = () => {
    const id = ++fetchIdRef.current;
    const showArchived = paramRef.current;

    setLoading(true);
    setError(null);

    fetch(`/api/model?includeArchived=${showArchived}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null) as Record<string, unknown> | null;
          throw new Error(
            (body?.message as string) || (body?.error as string) || `HTTP ${res.status}`,
          );
        }
        return res.json() as Promise<{ objectTypes: ObjectTypeRow[] }>;
      })
      .then((data) => {
        if (!mountedRef.current || fetchIdRef.current !== id) return;
        const mapped: OntologyObjectType[] = (data.objectTypes || []).map((ot) => ({
          id: ot.id,
          name: ot.name,
          displayName: ot.display_name || null,
          recordCount: ot.object_count ?? null,
          icon: ot.icon || null,
          color: ot.color || null,
        }));
        setItems(mapped);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || fetchIdRef.current !== id) return;
        const msg = err instanceof Error ? err.message : 'Failed to load object types';
        setError(msg);
        setLoading(false);
      });
  };

  useEffect(() => {
    mountedRef.current = true;
    fetchItems();
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeArchived]);

  return { items, loading, error, refresh: fetchItems };
}
