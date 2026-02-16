// ============================================================================
// hooks/useSearchAround.ts — Search Around Hook
// ============================================================================
// Given an objectId, fetches its neighborhood (1-2 hops).
// Returns groups of connected objects organized by relationship and direction.
// ============================================================================

import { useState, useCallback, useEffect } from 'react';

// ── Types ──

export interface NeighborObject {
  id: string;
  name: string;
  type_id: string;
  confidence: number;
  link_strength: number;
  via?: { id: string; name: string };
}

export interface NeighborGroup {
  relationship: string;
  direction: 'outgoing' | 'incoming';
  hop: number;
  count: number;
  objects: NeighborObject[];
}

export interface SearchAroundData {
  objectId: string;
  objectName: string;
  depth: number;
  totalConnections: number;
  groups: NeighborGroup[];
  typeDistribution: Record<string, number>;
}

interface SearchAroundState {
  data: SearchAroundData | null;
  loading: boolean;
  error: string | null;
}

// ── Hook ──

export function useSearchAround(
  userId: string | undefined,
  objectId: string | null,
  options?: {
    depth?: number;
    relationship?: string;
    autoFetch?: boolean;
  }
) {
  const { depth = 1, relationship, autoFetch = true } = options || {};

  const [state, setState] = useState<SearchAroundState>({
    data: null,
    loading: false,
    error: null,
  });

  const fetchAround = useCallback(async (
    targetId?: string,
    fetchDepth?: number,
    fetchRel?: string,
  ) => {
    const id = targetId || objectId;
    if (!id || !userId) return;

    setState(prev => ({ ...prev, loading: true, error: null }));

    try {
      const params = new URLSearchParams({
        objectId: id,
        depth: String(fetchDepth ?? depth),
      });
      if (fetchRel || relationship) {
        params.set('relationship', fetchRel || relationship!);
      }

      const res = await fetch(`/api/data-map/explorer/search-around?${params}`, {
        headers: { 'X-User-Id': userId },
      });

      if (!res.ok) throw new Error(`Failed: ${res.status}`);

      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Search around failed');

      setState({
        data: json.data,
        loading: false,
        error: null,
      });
    } catch (err: any) {
      setState(prev => ({
        ...prev,
        loading: false,
        error: err.message,
      }));
    }
  }, [userId, objectId, depth, relationship]);

  // Auto-fetch when objectId changes
  useEffect(() => {
    if (autoFetch && objectId) {
      fetchAround();
    } else if (!objectId) {
      setState({ data: null, loading: false, error: null });
    }
  }, [objectId, autoFetch, fetchAround]);

  // Derived helpers
  const hop1Groups = (state.data?.groups || []).filter(g => g.hop === 1);
  const hop2Groups = (state.data?.groups || []).filter(g => g.hop === 2);
  const uniqueRelationships = [...new Set((state.data?.groups || []).map(g => g.relationship))];

  return {
    ...state,
    fetchAround,
    hop1Groups,
    hop2Groups,
    uniqueRelationships,
  };
}