// components/workspace/tabs/jupyter/side-panel/CellPickerMenu.tsx
//
// Shared "where do you want this snippet to land?" picker. Anchored
// under a Run / Insert button, it lists the JupyterLab notebook tabs
// the user currently has open (via `useOpenNotebookTabs`) and on
// click drops the snippet code into that tab using the two-path
// dispatch the DatasetsPanel pioneered:
//
//   Path A — postMessage to the iframe-side extension (sendSnippetToTab):
//            lands directly into the JupyterLab YDoc, so a new cell
//            appears + runs without any reload. This is the happy path
//            whenever the iframe-side bridge is alive.
//
//   Path B — server-side POST to /api/notebooks/:id/lab/insert-cell:
//            safety net. Appends the cell to the .ipynb on disk so the
//            user can reload the iframe and still see it. When the
//            extension is alive the YDoc copy wins on the next save
//            (no duplicate cells); when the extension is missing this
//            is the only path that survives.
//
// Used by:
//   • DatasetsPanel — Read/Write snippet cards
//   • Publish/Download/Deploy accordion views — every CodeCard whose
//     snippet is meant for a notebook cell (Install commands go
//     straight to a terminal via openTerminalWithCommand and bypass
//     this picker entirely).

'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileCode2 } from 'lucide-react';
import {
  useOpenNotebookTabs,
  sendSnippetToTab,
  type OpenNotebookTab,
} from '@/lib/jupyter/lab-bridge';
import sp from './sidePanel.module.css';

interface Props {
  /** Notebook whose JupyterLab session we list tabs from. */
  notebookId: string;
  /** Trigger button — used to position the menu directly under it. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Snippet to drop into the picked tab. Evaluated eagerly because
   *  the caller's React state already holds the final string. */
  code: string;
  /** Called after a tab is picked and dispatch has fired. The caller
   *  typically surfaces a toast. The promise resolves once Path A
   *  postMessage is sent — Path B still runs in the background. */
  onSent?: (tab: OpenNotebookTab) => void;
  /** Called when the user dismisses the menu (outside click, Esc,
   *  scroll/resize, or after a selection). */
  onClose: () => void;
}

const MENU_WIDTH = 280;
const MENU_GAP = 6;

export default function CellPickerMenu({
  notebookId, anchorRef, code, onSent, onClose,
}: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { tabs, loading, error } = useOpenNotebookTabs(notebookId);

  // Anchor under the trigger, right-aligned. Computed once on mount —
  // the menu closes on scroll/resize rather than reflowing.
  useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let left = rect.right - MENU_WIDTH;
    if (left < 8) left = 8;
    setPos({ left, top: rect.bottom + MENU_GAP });
  }, [anchorRef]);

  // Esc + outside click closers. The mousedown listener is registered
  // on a microtask so the click that triggered open() doesn't
  // immediately close the menu it just opened.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onClick = (e: MouseEvent) => {
      const m = menuRef.current;
      const a = anchorRef.current;
      if (m && m.contains(e.target as Node)) return;
      if (a && a.contains(e.target as Node)) return; // toggle handled by caller
      onClose();
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => document.addEventListener('mousedown', onClick), 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [onClose, anchorRef]);

  // Coords are viewport-absolute — they drift on scroll. Cheaper to
  // hide than to recompute on every scroll event.
  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [pos, onClose]);

  const handlePick = async (tab: OpenNotebookTab): Promise<void> => {
    // Path A — postMessage extension (fire-and-forget; the iframe
    // either picks it up and inserts into YDoc, or doesn't and
    // Path B carries the cell to disk).
    sendSnippetToTab({ tabPath: tab.path, code });

    // Path B — server-side append to .ipynb. Best-effort: errors are
    // logged but don't surface to the user since Path A typically
    // already succeeded.
    try {
      const res = await fetch(
        `/api/notebooks/${encodeURIComponent(notebookId)}/lab/insert-cell`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tabPath: tab.path, code }),
        },
      );
      if (!res.ok) {
        // eslint-disable-next-line no-console
        console.warn('[cell-picker] Path B (file write) failed', res.status);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[cell-picker] Path B exception:', err);
    }

    onSent?.(tab);
    onClose();
  };

  if (!pos || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      className={sp.cellPickerMenu}
      style={{ left: pos.left, top: pos.top }}
      role="menu"
    >
      <div className={sp.cellPickerHeading}>Open notebooks</div>

      {loading ? (
        <div className={sp.cellPickerEmpty}>Loading…</div>
      ) : tabs.length === 0 ? (
        <div className={sp.cellPickerEmpty}>
          No notebooks open in JupyterLab. Open one to push the snippet there.
        </div>
      ) : (
        tabs.map((t) => (
          <button
            key={t.sessionId}
            type="button"
            role="menuitem"
            className={sp.cellPickerItem}
            onClick={() => { void handlePick(t); }}
          >
            <span className={sp.cellPickerIcon}><FileCode2 size={14} /></span>
            <span className={sp.cellPickerPreview}>{t.name}</span>
            {t.kernelStatus === 'busy' && (
              <span className={sp.cellPickerActiveBadge}>busy</span>
            )}
          </button>
        ))
      )}

      {error && (
        <div className={sp.cellPickerNotice}>
          Couldn&apos;t reach JupyterLab: {error}
        </div>
      )}
    </div>,
    document.body,
  );
}
