// ============================================================================
// hooks/useOperationHistory.ts — v1.1
// ============================================================================
// Fixed: accepts userId as first param, passes X-User-Id header.
// Signature: useOperationHistory(userId, options?)
// ============================================================================

'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

interface OperationHistoryEntry {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  result: Record<string, unknown>;
  source: string;
  undoable: boolean;
  objectId: string | null;
  objectType: string | null;
  createdAt: string;
}

interface UseOperationHistoryOptions {
  objectId?: string;
  kind?: string;
  limit?: number;
  autoRefresh?: boolean;
  refreshInterval?: number;
}

interface UseOperationHistoryReturn {
  operations: OperationHistoryEntry[];
  total: number;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
  refresh: () => Promise<void>;
}

export function useOperationHistory(
  userId?: string,
  options: UseOperationHistoryOptions = {}
): UseOperationHistoryReturn {
  const {
    objectId,
    kind,
    limit = 50,
    autoRefresh = false,
    refreshInterval = 10000,
  } = options;

  const [operations, setOperations] = useState<OperationHistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  const fetchHistory = useCallback(async (currentOffset = 0, append = false) => {
    if (!userId) return; // Can't fetch without userId

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (objectId) params.set('objectId', objectId);
      if (kind) params.set('kind', kind);
      params.set('limit', String(limit));
      params.set('offset', String(currentOffset));

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (userId) headers['X-User-Id'] = userId;

      const res = await fetch(`/api/data-map/operations?${params}`, { headers });

      if (!res.ok) {
        if (res.status === 401) {
          // Silent fail for auth — don't spam error state
          setOperations([]);
          setTotal(0);
          return;
        }
        throw new Error(`Failed: ${res.status}`);
      }
      const data = await res.json();

      if (append) {
        setOperations((prev) => [...prev, ...(data.operations || [])]);
      } else {
        setOperations(data.operations || []);
      }
      setTotal(data.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch history');
    } finally {
      setLoading(false);
    }
  }, [userId, objectId, kind, limit]);

  useEffect(() => {
    fetchHistory(0, false);
  }, [fetchHistory]);

  useEffect(() => {
    if (!autoRefresh) return;
    intervalRef.current = setInterval(() => fetchHistory(0, false), refreshInterval);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [autoRefresh, refreshInterval, fetchHistory]);

  const loadMore = useCallback(() => {
    const newOffset = offset + limit;
    setOffset(newOffset);
    fetchHistory(newOffset, true);
  }, [offset, limit, fetchHistory]);

  const hasMore = operations.length < total;

  return {
    operations,
    total,
    loading,
    error,
    hasMore,
    loadMore,
    refresh: () => fetchHistory(0, false),
  };
}
