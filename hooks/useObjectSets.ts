// ============================================================================
// hooks/useObjectSets.ts — Object Sets CRUD Hook
// ============================================================================
// Manages saved object sets (dynamic queries + static ID lists).
// Used by ObjectSetManager and Explorer panel.
// ============================================================================

import { useState, useCallback, useEffect } from 'react';

// ── Types ──

export interface ObjectSet {
  id: string;
  name: string;
  description: string | null;
  set_type: 'dynamic' | 'static';
  query_params: Record<string, any>;
  object_ids: string[];
  cached_count: number;
  color: string;
  icon: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

interface ObjectSetsState {
  sets: ObjectSet[];
  loading: boolean;
  error: string | null;
}

// ── Hook ──

export function useObjectSets(userId: string | undefined) {
  const [state, setState] = useState<ObjectSetsState>({
    sets: [],
    loading: false,
    error: null,
  });

  // ── Fetch all sets ──
  const fetchSets = useCallback(async () => {
    if (!userId) return;
    setState(prev => ({ ...prev, loading: true, error: null }));

    try {
      const res = await fetch('/api/data-map/explorer/object-sets', {
        headers: { 'X-User-Id': userId },
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      setState({ sets: json.data, loading: false, error: null });
    } catch (err: any) {
      setState(prev => ({ ...prev, loading: false, error: err.message }));
    }
  }, [userId]);

  useEffect(() => { fetchSets(); }, [fetchSets]);

  // ── Create set ──
  const createSet = useCallback(async (params: {
    name: string;
    description?: string;
    set_type?: 'dynamic' | 'static';
    query_params?: Record<string, any>;
    object_ids?: string[];
    color?: string;
    icon?: string;
    pinned?: boolean;
  }): Promise<ObjectSet | null> => {
    if (!userId) return null;

    try {
      const res = await fetch('/api/data-map/explorer/object-sets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify(params),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      setState(prev => ({
        ...prev,
        sets: [json.data, ...prev.sets],
      }));

      return json.data;
    } catch (err: any) {
      console.error('[useObjectSets] create error:', err);
      return null;
    }
  }, [userId]);

  // ── Update set ──
  const updateSet = useCallback(async (
    id: string,
    updates: Partial<ObjectSet>
  ): Promise<boolean> => {
    if (!userId) return false;

    try {
      const res = await fetch('/api/data-map/explorer/object-sets', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({ id, ...updates }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      setState(prev => ({
        ...prev,
        sets: prev.sets.map(s => s.id === id ? json.data : s),
      }));

      return true;
    } catch (err: any) {
      console.error('[useObjectSets] update error:', err);
      return false;
    }
  }, [userId]);

  // ── Delete set ──
  const deleteSet = useCallback(async (id: string): Promise<boolean> => {
    if (!userId) return false;

    try {
      const res = await fetch(`/api/data-map/explorer/object-sets?id=${id}`, {
        method: 'DELETE',
        headers: { 'X-User-Id': userId },
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      setState(prev => ({
        ...prev,
        sets: prev.sets.filter(s => s.id !== id),
      }));

      return true;
    } catch (err: any) {
      console.error('[useObjectSets] delete error:', err);
      return false;
    }
  }, [userId]);

  // ── Toggle pin ──
  const togglePin = useCallback(async (id: string) => {
    const set = state.sets.find(s => s.id === id);
    if (!set) return;
    await updateSet(id, { pinned: !set.pinned });
  }, [state.sets, updateSet]);

  // ── Derived ──
  const pinnedSets = state.sets.filter(s => s.pinned);
  const recentSets = state.sets.filter(s => !s.pinned).slice(0, 10);

  return {
    ...state,
    pinnedSets,
    recentSets,
    fetchSets,
    createSet,
    updateSet,
    deleteSet,
    togglePin,
  };
}