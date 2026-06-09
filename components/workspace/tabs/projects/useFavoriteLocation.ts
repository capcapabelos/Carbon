// components/workspace/tabs/projects/useFavoriteLocation.ts
'use client';

import { useState, useEffect } from 'react';
import type { LocationSelection } from './ProjectLocationPicker';

/**
 * Resolves the workspace's favorite folder — the default save location every
 * create/save dialog pre-selects (the user can still Browse to override).
 * Backed by GET /api/projects?scope=favorite_location. Returns null while
 * loading or when the workspace has no pinned folder yet.
 */
export function useFavoriteLocation(
  userId: string | null | undefined,
): { favorite: LocationSelection | null; loading: boolean } {
  const [favorite, setFavorite] = useState<LocationSelection | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setFavorite(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const resp = await fetch(`/api/projects?scope=favorite_location&userId=${userId}`);
        if (!resp.ok) {
          if (!cancelled) setFavorite(null);
          return;
        }
        const data = await resp.json();
        if (!cancelled) setFavorite((data.favorite as LocationSelection) ?? null);
      } catch {
        if (!cancelled) setFavorite(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [userId]);

  return { favorite, loading };
}
