// app/(app)/[slug]/warehouse/hooks/useWarehouseItem.ts
// TanStack Query hook for one item's descriptor + history. Wraps
// GET /api/dataspace/item?datasetId=.
'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { ItemResponse } from '../types';

export async function fetchWarehouseItem(datasetId: string): Promise<ItemResponse> {
  const res = await fetch(`/api/dataspace/item?datasetId=${encodeURIComponent(datasetId)}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { message?: string; error?: string });
    throw new Error(body?.message ?? body?.error ?? `warehouse item failed (${res.status})`);
  }
  return (await res.json()) as ItemResponse;
}

export interface UseWarehouseItemResult {
  data: ItemResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  query: UseQueryResult<ItemResponse, Error>;
}

export function useWarehouseItem(datasetId: string | null): UseWarehouseItemResult {
  const query = useQuery<ItemResponse, Error>({
    queryKey: keys.warehouse.item(datasetId ?? ''),
    enabled: !!datasetId,
    queryFn: () => fetchWarehouseItem(datasetId as string),
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    query,
  };
}
