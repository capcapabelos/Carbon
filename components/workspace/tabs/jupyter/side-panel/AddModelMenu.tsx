// components/workspace/tabs/jupyter/side-panel/AddModelMenu.tsx
//
// AddModelMenu — small 2-option popover anchored under the "Add ▾"
// button in the ML panel's Models section. Calques Foundry's mock:
//
//   + Create new model
//   ↓ Import existing model
//
// Cosmetic only for now — both options fire onSelect with a discriminated
// value the parent will route once the create / import flows are wired.

'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import s from './mlPanel.module.css';

export type AddMenuChoice = 'create' | 'import';

interface Props {
  anchorRect: DOMRect;
  onSelect: (choice: AddMenuChoice) => void;
  onClose: () => void;
}

const MENU_WIDTH = 196;

export default function AddModelMenu({ anchorRect, onSelect, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current) return;
      if (!menuRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  // Right-aligned to the anchor (matches Foundry's drop direction).
  const top = anchorRect.bottom + 4;
  const left = Math.max(8, anchorRect.right - MENU_WIDTH);

  return createPortal(
    <div
      ref={menuRef}
      className={s.popMenu}
      style={{ top, left, width: MENU_WIDTH }}
      role="menu"
    >
      <button
        type="button"
        role="menuitem"
        className={s.popMenuItem}
        onClick={() => { onSelect('create'); onClose(); }}
      >
        <PlusIcon /> Create new model
      </button>
      <button
        type="button"
        role="menuitem"
        className={s.popMenuItem}
        onClick={() => { onSelect('import'); onClose(); }}
      >
        <DownloadIcon /> Import existing model
      </button>
    </div>,
    document.body,
  );
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v8M4.5 7l3.5 3.5L11.5 7M3 13h10" />
    </svg>
  );
}
