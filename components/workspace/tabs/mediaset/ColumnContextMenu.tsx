'use client';

// components/workspace/tabs/mediaset/ColumnContextMenu.tsx
// Right-click menu for a COLUMN HEADER of the unstructured-dataset grid. Same
// DatasetTab visual language as the cell menu (rowContextMenu.module.css).
// Mirrors the Foundry column menu, minus "View stats".

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from '@/components/workspace/tabs/datasets/rowContextMenu.module.css';

export type ColumnMenuAction =
  | 'pin' | 'sort-asc' | 'sort-desc' | 'view-content' | 'copy-name' | 'expand';

interface Props {
  x: number;
  y: number;
  pinned?: boolean;
  onAction: (a: ColumnMenuAction) => void;
  onClose: () => void;
}

// Menu text + icons (currentColor) in a normal grey, not full black.
const ITEM_STYLE: React.CSSProperties = { color: 'var(--ws-text-secondary)' };

type Entry = { id: ColumnMenuAction; label: string; icon: string } | { sep: true; id: string };

const ITEMS: Entry[] = [
  { id: 'pin', label: 'Pin column', icon: 'pin' },
  { sep: true, id: 's1' },
  { id: 'sort-asc', label: 'Sort ascending', icon: 'sort-asc' },
  { id: 'sort-desc', label: 'Sort descending', icon: 'sort-desc' },
  { id: 'view-content', label: 'View cell content', icon: 'comment' },
  { sep: true, id: 's2' },
  { id: 'copy-name', label: 'Copy column name', icon: 'duplicate' },
  { id: 'expand', label: 'Expand', icon: 'maximize' },
];

export default function ColumnContextMenu({ x, y, pinned, onAction, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMouse = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onScroll = () => onClose();
    document.addEventListener('mousedown', onMouse, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onMouse, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth) el.style.left = `${Math.max(4, x - r.width)}px`;
    if (r.bottom > window.innerHeight) el.style.top = `${Math.max(4, y - r.height)}px`;
  }, [x, y]);

  return createPortal(
    <div ref={ref} className={m.menu} style={{ position: 'fixed', left: x, top: y, zIndex: 10002, border: '1px solid var(--ws-text-tertiary)' }}>
      {ITEMS.map((it) =>
        'sep' in it
          ? <div key={it.id} className={m.separator} />
          : (
            <button key={it.id} className={m.item} style={ITEM_STYLE} onClick={() => { onAction(it.id); onClose(); }}>
              {renderIconByName(it.icon, 14, 'currentColor')}
              {it.id === 'pin' && pinned ? 'Unpin column' : it.label}
            </button>
          ),
      )}
    </div>,
    document.body,
  );
}
