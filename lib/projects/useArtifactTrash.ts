'use client';

// lib/projects/useArtifactTrash.ts
//
// Reversible trash state for an artifact (project_files.trash_status),
// shared by the File ▸ "Move to trash…" / "Restore from trash…" toggle.
// Trashing is a soft, reversible mark — the artifact still exists (it
// moves to the project's Files trash) and the open view stays put, so the
// user can restore it straight from the same menu.
//
//   trash()   → DELETE /api/projects (soft-trash, sets trash_status='trashed')
//   restore() → PUT  /api/projects   (trash_status='active')
//
// Both throw on failure so a host confirm dialog re-enables. A synchronous
// busy guard kills double-clicks.

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

export function useArtifactTrash(
  fileId: string | null | undefined,
  opts: { initialTrashed?: boolean } = {},
): { trashed: boolean; trash: () => Promise<void>; restore: () => Promise<void> } {
  const initial = !!opts.initialTrashed;
  const [trashed, setTrashed] = useState(initial);
  const busyRef = useRef(false);

  // Hosts keep this hook mounted while the open artifact changes (next
  // notebook, next dashboard…). Re-seed so a stale trashed flag from a
  // previously-trashed artifact doesn't flip the menu to "Restore".
  useEffect(() => { setTrashed(initial); }, [fileId, initial]);

  const setStatus = useCallback(async (toTrashed: boolean) => {
    if (busyRef.current || !fileId) return;
    busyRef.current = true;
    try {
      const res = toTrashed
        ? await fetch(`/api/projects?id=${encodeURIComponent(fileId)}&type=file`, { method: 'DELETE' })
        : await fetch('/api/projects', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: fileId, type: 'file', updates: { trash_status: 'active' } }),
          });
      if (!res.ok) throw new Error();
      setTrashed(toTrashed);
      toast.success(toTrashed ? 'Moved to trash' : 'Restored from trash');
    } catch {
      toast.error(toTrashed ? 'Could not move to trash' : 'Could not restore');
      throw new Error('trash op failed');
    } finally {
      busyRef.current = false;
    }
  }, [fileId]);

  const trash = useCallback(() => setStatus(true), [setStatus]);
  const restore = useCallback(() => setStatus(false), [setStatus]);

  return { trashed, trash, restore };
}
