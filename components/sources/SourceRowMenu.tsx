// components/sources/SourceRowMenu.tsx
// Anchored action menu for a source row's "more" button.
// Visual style mirrors workspace/tabs/datasets/RowContextMenu so the two
// menus feel like part of the same design system. Rendered via portal so
// the row's overflow/clipping does not affect it.

'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Trash2, Archive } from 'lucide-react';
import m from './sourceRowMenu.module.css';

interface Props {
  /** Bounding rect of the trigger button (used to anchor the menu). */
  anchor: DOMRect;
  onEdit: () => void;
  onRemove: () => void;
  onClose: () => void;
  /**
   * When true, the source's filesystem entry is already in Project & Files
   * trash. The "Remove source" action becomes a static, non-clickable
   * "Already in trash" hint instead — re-trashing makes no sense, and the
   * destructive permanent-delete lives in the project trash UI.
   */
  trashed?: boolean;
}

const MENU_WIDTH = 180;
const MENU_GAP = 6;

export default function SourceRowMenu({ anchor, onEdit, onRemove, onClose, trashed }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  // ── Position once the menu has mounted (so we know its real height) ──
  useLayoutEffect(() => {
    const menuH = ref.current?.offsetHeight ?? 80;
    const padding = 8;

    // Right-align under the trigger; flip up if it would clip the viewport.
    let left = anchor.right - MENU_WIDTH;
    if (left < padding) left = padding;
    if (left + MENU_WIDTH > window.innerWidth - padding) {
      left = window.innerWidth - MENU_WIDTH - padding;
    }

    let top = anchor.bottom + MENU_GAP;
    if (top + menuH > window.innerHeight - padding) {
      top = anchor.top - menuH - MENU_GAP;
    }

    setPos({ left, top });
  }, [anchor]);

  // ── Outside click + Escape + scroll/resize dismiss ──
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className={m.menu}
      style={{ position: 'fixed', left: pos.left, top: pos.top, width: MENU_WIDTH, zIndex: 10002 }}
      role="menu"
    >
      <button className={m.item} onClick={() => { onEdit(); onClose(); }} role="menuitem">
        <Pencil size={14} />
        Edit
      </button>
      <div className={m.separator} />
      {trashed ? (
        // Static, non-clickable hint. Renders as a <div> instead of a
        // <button> so it visually reads as "state, not action" — no hover
        // highlight, no cursor pointer, dimmed text.
        <div className={`${m.item} ${m.itemMuted}`} role="menuitem" aria-disabled="true">
          <Archive size={14} />
          Already in trash
        </div>
      ) : (
        <button
          className={`${m.item} ${m.itemDanger}`}
          onClick={() => { onRemove(); onClose(); }}
          role="menuitem"
        >
          <Trash2 size={14} />
          Move to trash
        </button>
      )}
    </div>,
    document.body,
  );
}
