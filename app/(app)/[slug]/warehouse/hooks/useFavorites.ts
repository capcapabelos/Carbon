// app/(app)/[slug]/warehouse/hooks/useFavorites.ts
// TanStack Query hooks for warehouse_favorites. Wraps GET/POST
// /api/dataspace/favorites. Toggle is optimistic — flips the local cache
// immediately (favoriting is a frequent, low-risk interaction), rolling
// back on error.
'use client';

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import type { FavoriteRow } from '../types';

interface FavoritesResponse {
  favorites: FavoriteRow[];
}

export async function fetchFavorites(): Promise<FavoriteRow[]> {
  const res = await fetch('/api/dataspace/favorites');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { message?: string; error?: string });
    throw new Error(body?.message ?? body?.error ?? `favorites list failed (${res.status})`);
  }
  const data = (await res.json()) as FavoritesResponse;
  return data.favorites ?? [];
}

export interface ToggleFavoriteArgs {
  resourceType: 'catalog' | 'schema' | 'dataset';
  resourceId: string;
}

async function postToggleFavorite(args: ToggleFavoriteArgs): Promise<{ favorited: boolean }> {
  const res = await fetch('/api/dataspace/favorites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => ({}) as { message?: string; error?: string; favorited?: boolean });
  if (!res.ok) {
    throw new Error(body?.message ?? body?.error ?? `favorite toggle failed (${res.status})`);
  }
  return body as { favorited: boolean };
}

/** `${resource_type}:${resource_id}` — the lookup key components used
 *  throughout the tree/cards to test "is this favorited". */
export function favoriteKey(resourceType: string, resourceId: string): string {
  return `${resourceType}:${resourceId}`;
}

export interface UseFavoritesResult {
  favorites: FavoriteRow[];
  favoriteIds: Set<string>;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  query: UseQueryResult<FavoriteRow[], Error>;
}

export function useFavorites(): UseFavoritesResult {
  const query = useQuery<FavoriteRow[], Error>({
    queryKey: keys.warehouse.favorites,
    queryFn: fetchFavorites,
  });

  const favorites = query.data ?? [];
  const favoriteIds = new Set(favorites.map((f) => favoriteKey(f.resource_type, f.resource_id)));

  return {
    favorites,
    favoriteIds,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    query,
  };
}

export function useToggleFavorite() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (args: ToggleFavoriteArgs) => postToggleFavorite(args),
    onMutate: async (args) => {
      await qc.cancelQueries({ queryKey: keys.warehouse.favorites });
      const previous = qc.getQueryData<FavoriteRow[]>(keys.warehouse.favorites) ?? [];
      const key = favoriteKey(args.resourceType, args.resourceId);
      const alreadyFavorited = previous.some((f) => favoriteKey(f.resource_type, f.resource_id) === key);

      const next = alreadyFavorited
        ? previous.filter((f) => favoriteKey(f.resource_type, f.resource_id) !== key)
        : [
            ...previous,
            {
              id: `optimistic-${key}`,
              resource_type: args.resourceType,
              resource_id: args.resourceId,
              created_at: new Date().toISOString(),
            },
          ];

      qc.setQueryData(keys.warehouse.favorites, next);
      return { previous };
    },
    onError: (_err, _args, context) => {
      if (context?.previous) qc.setQueryData(keys.warehouse.favorites, context.previous);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.warehouse.favorites });
    },
  });
}
