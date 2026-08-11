// app/(app)/[slug]/warehouse/hooks/useWarehouseTree.ts
// TanStack Query hook for the catalog tree. Wraps GET /api/dataspace/catalog.
// Feeds both the tree sidebar and the Home screen's flat search index.
'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { CatalogTreeResponse } from '../types';

const STALE_TIME_MS = 30_000;

export async function fetchWarehouseTree(): Promise<CatalogTreeResponse> {
  const res = await fetch('/api/dataspace/catalog');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { message?: string; error?: string });
    throw new Error(body?.message ?? body?.error ?? `warehouse tree failed (${res.status})`);
  }
  return (await res.json()) as CatalogTreeResponse;
}

export interface UseWarehouseTreeResult {
  data: CatalogTreeResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  query: UseQueryResult<CatalogTreeResponse, Error>;
}

export function useWarehouseTree(): UseWarehouseTreeResult {
  const query = useQuery<CatalogTreeResponse, Error>({
    queryKey: keys.warehouse.tree,
    staleTime: STALE_TIME_MS,
    queryFn: fetchWarehouseTree,
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    query,
  };
}
