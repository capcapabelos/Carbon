// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/DatasetContextMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Context menu for dataset items in the sidebar.
// Rendered as a portal at the click position.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, ChevronRight } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './rowContextMenu.module.css';

export type ExportFormat = 'csv' | 'json' | 'sql' | 'xlsx';

interface Props {
  x: number;
  y: number;
  onCopyName: () => void;
  onCopySchema: () => void;
  onCloneDataset: () => void;
  onExport: (format: ExportFormat) => void;
  onDeleteTable: () => void;
  onClose: () => void;
}

export default function DatasetContextMenu({ x, y, onCopyName, onCopySchema, onCloneDataset, onExport, onDeleteTable, onClose }: Props) {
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

  const menuHeight = 5 * 34 + 24;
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
      <button className={m.item} onClick={() => { onCopyName(); onClose(); }}>
        {renderIconByName('duplicate', 14, 'currentColor')}
        Copy name
      </button>
      <button className={m.item} onClick={() => { onCopySchema(); onClose(); }}>
        {renderIconByName('th', 14, 'currentColor')}
        Copy table schema
      </button>
      <div className={m.separator} />
      <button className={m.item} onClick={() => { onCloneDataset(); onClose(); }}>
        {renderIconByName('document-share', 14, 'currentColor')}
        Clone dataset
      </button>
      <div className={m.submenuWrap}>
        <button className={m.item}>
          {renderIconByName('export', 14, 'currentColor')}
          Export data
          <ChevronRight size={12} style={{ marginLeft: 'auto', opacity: 0.4 }} />
        </button>
        <div className={m.submenu}>
          <button className={m.item} onClick={() => { onExport('csv'); onClose(); }}>
            {renderIconByName('document', 14, 'currentColor')}
            CSV
          </button>
          <button className={m.item} onClick={() => { onExport('json'); onClose(); }}>
            {renderIconByName('code-block', 14, 'currentColor')}
            JSON
          </button>
          <button className={m.item} onClick={() => { onExport('sql'); onClose(); }}>
            {renderIconByName('console', 14, 'currentColor')}
            SQL
          </button>
          <button className={m.item} onClick={() => { onExport('xlsx'); onClose(); }}>
            {renderIconByName('th', 14, 'currentColor')}
            Excel (.xlsx)
          </button>
        </div>
      </div>
      <div className={m.separator} />
      <button className={`${m.item} ${m.itemDanger}`} onClick={() => { onDeleteTable(); onClose(); }}>
        <Trash2 size={14} />
        Delete table
      </button>
    </div>,
    document.body,
  );
}
