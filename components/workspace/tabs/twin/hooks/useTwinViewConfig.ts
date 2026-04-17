// components/workspace/tabs/twin/hooks/useTwinViewConfig.ts
import { useState, useCallback, useEffect, useRef } from 'react';

export interface TwinViewConfig {
  twinProjectId?: string;
  twinProjectName?: string;
  labelStyles: Record<string, { color: string; size: number; icon?: string }>;
  relTypeStyles: Record<string, { color: string; width: number }>;
  expandedNodes: string[];
  /** true = collapsed to backbone (expanded is Set), false/undefined = show all (expanded is null) */
  isCollapsed?: boolean;
  /** Individually collapsed node IDs — reserved for future per-node collapse tracking */
  collapsedNodes?: string[];
  layout: string;
  sidebarOpen: boolean;
  /** ObjectType IDs the user has added to the workspace via Add Nodes */
  workspaceTypeIds?: string[];
  /** Node IDs hidden from Twin view by user (persisted across sessions) */
  hiddenNodeIds?: string[];
}

export function useTwinViewConfig(userId: string | null) {
  const [config, setConfig] = useState<TwinViewConfig | null>(null);
  const [loaded, setLoaded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastRef = useRef('');

  useEffect(() => {
    if (!userId) { setLoaded(true); return; }
    fetch('/api/model/twin/config').then(r => r.json()).then(d => {
      if (d.config) { setConfig(d.config); lastRef.current = JSON.stringify(d.config); }
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, [userId]);

  const save = useCallback((c: TwinViewConfig) => {
    const j = JSON.stringify(c);
    if (j === lastRef.current) return;
    setConfig(c);                 // ← update local state immediately so callers see fresh config
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      lastRef.current = j;
      fetch('/api/model/twin/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: c }),
      }).catch(() => {});
    }, 2000);
  }, []);

  /** Immediate save — no debounce, returns promise. Use for critical writes. */
  const saveNow = useCallback(async (c: TwinViewConfig) => {
    clearTimeout(timerRef.current);
    const j = JSON.stringify(c);
    lastRef.current = j;
    setConfig(c);
    await fetch('/api/model/twin/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: c }),
    });
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return { config, loaded, save, saveNow };
}
