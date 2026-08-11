'use client';

// components/platform-shell/usePersistedSidebarExpanded.ts
// Every screen that mounts PlatformSidebar (WorkspaceShell + the standalone
// routes — dataprep, notebooks, catalog, warehouse, integraciones) owned
// its own local `useState(false)` for the expanded/collapsed rail. Since
// each standalone route is a real Next.js route, navigating between them
// unmounts the previous page and mounts a fresh one — so that local state
// reset to collapsed on every navigation, even if the user had just
// expanded it. This hook backs the same boolean with localStorage so the
// rail's expand/collapse state survives switching sections.
//
// The initial render always returns `false` (matches server-rendered HTML,
// since localStorage isn't available during SSR) and restores the real
// value in a post-mount effect — same "restore after mount to avoid a
// hydration mismatch" pattern WorkspaceShell already uses for its own view
// restore.
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

const STORAGE_KEY = 'platform-sidebar-expanded';

export function usePersistedSidebarExpanded(): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [expanded, setExpandedState] = useState(false);

  useEffect(() => {
    try {
      setExpandedState(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch { /* ignore — falls back to collapsed */ }
  }, []);

  // Mirrors useState's setter signature (plain value or updater function —
  // WorkspaceShell's Cmd/Ctrl+B shortcut toggles via `setRailExpanded(p => !p)`)
  // so this is a true drop-in replacement for every existing call site.
  const setExpanded: Dispatch<SetStateAction<boolean>> = (next) => {
    setExpandedState((prev) => {
      const resolved = typeof next === 'function' ? (next as (prev: boolean) => boolean)(prev) : next;
      try {
        window.localStorage.setItem(STORAGE_KEY, resolved ? '1' : '0');
      } catch { /* best-effort persistence */ }
      return resolved;
    });
  };

  return [expanded, setExpanded];
}
