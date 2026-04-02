// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/RowContextMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-click context menu for dataset rows.
// Rendered as a portal at the click position.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './rowContextMenu.module.css';

interface Props {
  x: number;
  y: number;
  onCopyCell: () => void;
  onCopyRow: () => void;
  onEditRow: () => void;
  onDeleteRow: () => void;
  readOnly: boolean;
  onClose: () => void;
}

export default function RowContextMenu({ x, y, onCopyCell, onCopyRow, onEditRow, onDeleteRow, readOnly, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  // Estimate menu height and flip if near bottom edge
  const itemCount = readOnly ? 2 : 4;
  const menuHeight = itemCount * 34 + 16; // ~34px per item + padding + separators
  const flipUp = y + menuHeight > window.innerHeight - 8;

  const style: React.CSSProperties = {
    position: 'fixed',
    left: x,
    top: flipUp ? undefined : y,
    bottom: flipUp ? window.innerHeight - y : undefined,
    zIndex: 10002,
  };

  return createPortal(
    <div ref={ref} className={m.menu} style={style}>
      <button className={m.item} onClick={() => { onCopyCell(); onClose(); }}>
        {renderIconByName('duplicate', 14, 'currentColor')}
        Copy cell
      </button>
      <button className={m.item} onClick={() => { onCopyRow(); onClose(); }}>
        {renderIconByName('clipboard', 14, 'currentColor')}
        Copy row
      </button>
      {!readOnly && (
        <>
          <div className={m.separator} />
          <button className={m.item} onClick={() => { onEditRow(); onClose(); }}>
            {renderIconByName('edit', 14, 'currentColor')}
            Edit row
          </button>
          <div className={m.separator} />
          <button className={`${m.item} ${m.itemDanger}`} onClick={() => { onDeleteRow(); onClose(); }}>
            <Trash2 size={14} />
            Delete row
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
