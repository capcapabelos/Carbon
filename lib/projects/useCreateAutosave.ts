// lib/projects/useCreateAutosave.ts
// ═══════════════════════════════════════════════════════════════════
// Autosave-on-hard-out for artifact creation modals.
//
// Premise: every create modal lets the user name an artifact and pick a
// destination folder in Project & Files.
//   · Cancel / dismiss (X / Esc / overlay) → discard, nothing is saved.
//   · Save → the artifact is created normally.
//   · HARD OUT (closing the tab, refreshing, navigating to another app —
//     i.e. the modal unmounts WITHOUT an explicit dismiss/save) → the draft
//     is auto-saved to the chosen folder, flagged `is_autosaved`, so it
//     surfaces in Project & Files ▸ Autosaved and isn't lost.
//
// Each modal calls this hook with its live draft (name + destination) and
// calls `markDone()` from its Cancel/dismiss handlers and on a successful
// Save, which suppresses the autosave. A single best-effort `keepalive` POST
// (works on both SPA-unmount and tab-close) creates a project_files stub.
//
// Only fires when the draft is worth saving (name typed AND a project chosen),
// and at most once.
// ═══════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef } from 'react';

export interface AutosaveDraft {
  /** True only when there's a worth-saving draft (name typed + folder chosen). */
  enabled: boolean;
  /** project_files type to stamp on the autosaved stub (e.g. 'dataset', 'pipeline'). */
  type: string;
  name: string;
  projectId: string | null;
  folderId: string | null;
  metadata?: Record<string, any>;
}

export function useCreateAutosave(draft: AutosaveDraft): { markDone: () => void } {
  // Keep the latest draft in a ref so the unmount/unload handler reads current
  // values without re-subscribing the effect (which would mis-fire on deps change).
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const doneRef = useRef(false);
  const firedRef = useRef(false);

  // Suppress autosave — call from Cancel/dismiss and on a successful Save.
  const markDone = useCallback(() => { doneRef.current = true; }, []);

  // Re-arm when a NEW worth-saving draft appears (enabled false → true). Hosts
  // that keep this hook mounted across multiple modal opens (e.g. PageTab,
  // where the Save modal is a conditional render rather than a separate
  // component) would otherwise stay suppressed forever after the first
  // dismiss/save; this lets each fresh draft autosave on its own hard-out.
  const prevEnabledRef = useRef(draft.enabled);
  useEffect(() => {
    if (draft.enabled && !prevEnabledRef.current) {
      doneRef.current = false;
      firedRef.current = false;
    }
    prevEnabledRef.current = draft.enabled;
  }, [draft.enabled]);

  useEffect(() => {
    const fire = () => {
      if (firedRef.current || doneRef.current) return;
      const d = draftRef.current;
      // Nothing worth saving (no name typed / no destination) → skip. This also
      // makes React StrictMode's dev mount→unmount→mount a no-op (draft empty).
      if (!d.enabled || !d.projectId || !d.name.trim()) return;
      firedRef.current = true;
      try {
        fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true, // survives SPA-unmount AND tab-close/refresh
          body: JSON.stringify({
            projectId: d.projectId,
            parentId: d.folderId ?? null,
            name: d.name.trim(),
            fileType: d.type,
            isAutosaved: true,
            metadata: d.metadata ?? {},
          }),
        });
      } catch { /* best-effort */ }
    };

    window.addEventListener('beforeunload', fire);
    return () => {
      window.removeEventListener('beforeunload', fire);
      fire();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { markDone };
}
