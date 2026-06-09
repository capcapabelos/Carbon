'use client';

// lib/projects/useArtifactFavorite.ts
//
// Single source of truth for an artifact's favourite (project_files.pinned)
// state, shared by the top-bar star AND the File ▸ Favorite/Unfavorite menu
// item so they never disagree. Resolves the state from the artifact id
// (optionally seeded to skip the fetch flash) and toggles via PUT
// /api/projects. `onChange` lets a host mirror an app-specific flag
// (e.g. dashboards keep `starred` in lock-step).

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

export function useArtifactFavorite(
  fileId: string | null | undefined,
  opts: { initialPinned?: boolean; onChange?: (pinned: boolean) => void } = {},
): { pinned: boolean; toggle: () => void; busy: boolean } {
  const { initialPinned, onChange } = opts;
  const [pinned, setPinned] = useState(!!initialPinned);
  const [busy, setBusy] = useState(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Refs mirror state so `toggle` can stay identity-stable ([fileId]) and
  // read the latest values — no stale closure, and a synchronous busy
  // guard kills the double-click race before the PUT round-trips.
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const busyRef = useRef(false);

  useEffect(() => {
    if (initialPinned !== undefined || !fileId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/projects?scope=files_by_ids&ids=${encodeURIComponent(fileId)}`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        const f = Array.isArray(d?.files) ? d.files[0] : null;
        if (!cancelled && f) setPinned(!!f.pinned);
      } catch { /* leave unfavourited */ }
    })();
    return () => { cancelled = true; };
  }, [fileId, initialPinned]);

  const toggle = useCallback(async () => {
    if (busyRef.current || !fileId) return;
    busyRef.current = true;
    const next = !pinnedRef.current;
    setPinned(next);              // optimistic
    setBusy(true);
    onChangeRef.current?.(next);
    try {
      const r = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { pinned: next } }),
      });
      if (!r.ok) throw new Error();
    } catch {
      setPinned(!next);           // revert
      onChangeRef.current?.(!next);
      toast.error('Could not update favorite');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [fileId]);

  return { pinned, toggle, busy };
}
