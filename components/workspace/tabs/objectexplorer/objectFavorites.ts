// components/workspace/tabs/objectexplorer/objectFavorites.ts
// Client-side store of favorited objects. Favorited objects sort first in
// result lists, show a star, and surface in the home "Favorites" shortcut.
// Each record carries enough display metadata (name / icon / color / type) to
// render the favorites list — and to reopen the object — without re-fetching.
// Persisted to localStorage and shared across consumers via a subscription.

import { useEffect, useReducer } from 'react';

const KEY = 'oe_object_favorites';
const DEFAULT_ICON = 'cube';
const DEFAULT_COLOR = '#6366f1';

export interface FavRecord {
  id: string;
  name: string;
  icon: string;
  color: string;
  typeId?: string;
  typeName?: string;
}

function load(): Map<string, FavRecord> {
  const m = new Map<string, FavRecord>();
  if (typeof window === 'undefined') return m;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    for (const e of raw) {
      // Legacy format was a bare id string — migrate to a minimal record.
      if (typeof e === 'string') m.set(e, { id: e, name: e, icon: DEFAULT_ICON, color: DEFAULT_COLOR });
      else if (e && e.id) m.set(e.id, {
        id: e.id, name: e.name || e.id, icon: e.icon || DEFAULT_ICON, color: e.color || DEFAULT_COLOR,
        typeId: e.typeId, typeName: e.typeName,
      });
    }
  } catch { /* ignore */ }
  return m;
}

let favs: Map<string, FavRecord> = load();
let version = 0;
const listeners = new Set<() => void>();

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify([...favs.values()])); } catch { /* ignore */ }
}

export function isObjectFavorite(id: string): boolean {
  return favs.has(id);
}

export function toggleObjectFavorite(id: string, meta?: Partial<FavRecord>): void {
  if (favs.has(id)) {
    favs.delete(id);
  } else {
    favs.set(id, {
      id,
      name: meta?.name || id,
      icon: meta?.icon || DEFAULT_ICON,
      color: meta?.color || DEFAULT_COLOR,
      typeId: meta?.typeId,
      typeName: meta?.typeName,
    });
  }
  version++;
  persist();
  listeners.forEach(l => l());
}

export function listObjectFavorites(): FavRecord[] {
  return [...favs.values()];
}

/** Subscribe to favorite changes; `version` bumps on every toggle so callers
 *  can use it as a memo dependency to re-sort / re-render. */
export function useObjectFavorites() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const l = () => force();
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return {
    has: (id: string) => favs.has(id),
    toggle: toggleObjectFavorite,
    list: () => [...favs.values()],
    version,
  };
}
