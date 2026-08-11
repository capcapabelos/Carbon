'use client';

// components/platform-shell/usePersistedExpandedSections.ts
// Carbon's SideNavMenu is uncontrolled — `defaultExpanded` is only read on
// mount, there's no `expanded`/`onToggle` prop to keep it in sync afterwards.
// PlatformSidebar itself gets fully remounted on every section change (each
// standalone route — catalog, warehouse, workspaces… — mounts its own
// instance, same story as usePersistedSidebarExpanded), so any SideNavMenu
// group the user had opened manually collapsed back down on navigation.
// This hook backs the set of manually-expanded section ids with
// localStorage so PlatformSidebar can restore them after a remount.
//
// Same "flash after mount" tradeoff as usePersistedSidebarExpanded: the
// first render always returns an empty set (matches SSR, localStorage isn't
// available there) and the real value loads in a post-mount effect.
import { useEffect, useState } from 'react';

const STORAGE_KEY = 'platform-sidebar-expanded-sections';

export function usePersistedExpandedSections(): {
  expandedSections: Set<string>;
  toggleSection: (id: string) => void;
  hydrated: boolean;
} {
  const [expandedSections, setExpandedSections] = useState<Set<string>>(() => new Set());
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setExpandedSections(new Set(JSON.parse(raw)));
    } catch { /* ignore — falls back to only the active section expanded */ }
    setHydrated(true);
  }, []);

  const toggleSection = (id: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch { /* best-effort persistence */ }
      return next;
    });
  };

  return { expandedSections, toggleSection, hydrated };
}
