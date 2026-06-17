'use client';

// components/workspace/tabs/mediaset/CellContextMenu.tsx
// Right-click menu for a cell of the unstructured-dataset tabular grid. Reuses
// the DatasetTab row-menu visual language (rowContextMenu.module.css) — white
// card, subtle border + shadow, 12.5px items with a green hover. Mirrors the
// Foundry cell menu (Include only / Exclude / View cell content / Copy), minus
// "View stats".

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from '@/components/workspace/tabs/datasets/rowContextMenu.module.css';

interface Props {
  x: number;
  y: number;
  value: any;
  onIncludeOnly: () => void;
  onExclude: () => void;
  onViewContent: () => void;
  onCopy: () => void;
  onClose: () => void;
}

// Menu text + icons (currentColor) in a normal grey, not full black.
const ITEM_STYLE: React.CSSProperties = { color: 'var(--ws-text-secondary)' };

function truncate(v: any, n = 20): string {
  const s = v == null ? '' : String(v);
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n)}…` : flat;
}

export default function CellContextMenu({ x, y, value, onIncludeOnly, onExclude, onViewContent, onCopy, onClose }: Props) {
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

  // Flip back inside the viewport when opened near an edge.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth) el.style.left = `${Math.max(4, x - r.width)}px`;
    if (r.bottom > window.innerHeight) el.style.top = `${Math.max(4, y - r.height)}px`;
  }, [x, y]);

  const label = truncate(value);

  return createPortal(
    <div ref={ref} className={m.menu} style={{ position: 'fixed', left: x, top: y, zIndex: 10002, border: '1px solid var(--ws-text-tertiary)' }}>
      <button className={m.item} style={ITEM_STYLE} onClick={() => { onIncludeOnly(); onClose(); }}>
        {renderIconByName('filter-keep', 14, 'currentColor')}
        Include only &ldquo;{label}&rdquo;
      </button>
      <button className={m.item} style={ITEM_STYLE} onClick={() => { onExclude(); onClose(); }}>
        {renderIconByName('filter-remove', 14, 'currentColor')}
        Exclude &ldquo;{label}&rdquo;
      </button>
      <div className={m.separator} />
      <button className={m.item} style={ITEM_STYLE} onClick={() => { onViewContent(); onClose(); }}>
        {renderIconByName('comment', 14, 'currentColor')}
        View cell content
      </button>
      <div className={m.separator} />
      <button className={m.item} style={ITEM_STYLE} onClick={() => { onCopy(); onClose(); }}>
        {renderIconByName('duplicate', 14, 'currentColor')}
        Copy
      </button>
    </div>,
    document.body,
  );
}
