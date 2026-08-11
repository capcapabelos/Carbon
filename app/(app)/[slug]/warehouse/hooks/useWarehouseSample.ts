// app/(app)/[slug]/warehouse/hooks/useWarehouseSample.ts
// TanStack Query hook for an item's sample rows. Wraps
// GET /api/dataspace/item/sample?datasetId=&limit=. `enabled` is caller-
// controlled so the fetch only fires once the Sample Data tab is opened —
// matches the legacy tab-scoped `sampleLoading` behavior.
'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { SampleResponse } from '../types';

const MIN_LIMIT = 1;
const MAX_LIMIT = 200;
export const DEFAULT_SAMPLE_LIMIT = 50;

export function clampSampleLimit(limit: number): number {
  return Math.min(Math.max(limit, MIN_LIMIT), MAX_LIMIT);
}

export async function fetchWarehouseSample(datasetId: string, limit: number): Promise<SampleResponse> {
  const clamped = clampSampleLimit(limit);
  const res = await fetch(
    `/api/dataspace/item/sample?datasetId=${encodeURIComponent(datasetId)}&limit=${clamped}`,
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { message?: string; error?: string });
    throw new Error(body?.message ?? body?.error ?? `warehouse sample failed (${res.status})`);
  }
  return (await res.json()) as SampleResponse;
}

export interface UseWarehouseSampleResult {
  data: SampleResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  query: UseQueryResult<SampleResponse, Error>;
}

export function useWarehouseSample(
  datasetId: string | null,
  limit: number,
  enabled: boolean,
): UseWarehouseSampleResult {
  const clamped = clampSampleLimit(limit);
  const query = useQuery<SampleResponse, Error>({
    queryKey: keys.warehouse.sample(datasetId ?? '', clamped),
    enabled: !!datasetId && enabled,
    queryFn: () => fetchWarehouseSample(datasetId as string, clamped),
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    query,
  };
}
