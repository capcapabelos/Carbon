// components/workspace/tabs/graphs/explorer/EdgeContextMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-click context menu for edges on the Graph Explorer canvas.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './nodeContextMenu.module.css'; // reuse same styles

interface Props {
  x: number;
  y: number;
  edgeLabel: string;
  sourceLabel: string;
  targetLabel: string;
  onInspect: () => void;
  onFitToEdge: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export default function EdgeContextMenu({
  x, y, edgeLabel, sourceLabel, targetLabel,
  onInspect, onFitToEdge, onDelete, onClose,
}: Props) {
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

  const menuHeight = 160;
  const flipUp = y + menuHeight > window.innerHeight - 8;
  const menuWidth = 220;
  const flipLeft = x + menuWidth > window.innerWidth - 8;

  const style: React.CSSProperties = {
    position: 'fixed',
    left: flipLeft ? undefined : x,
    right: flipLeft ? window.innerWidth - x : undefined,
    top: flipUp ? undefined : y,
    bottom: flipUp ? window.innerHeight - y : undefined,
    zIndex: 10002,
  };

  const act = (fn: () => void) => () => { fn(); onClose(); };

  return createPortal(
    <div ref={ref} className={m.menu} style={style}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px 5px' }}>
        <span className={m.sectionTitle} style={{ padding: 0 }}>
          {edgeLabel}
        </span>
        <span style={{
          marginLeft: 'auto', fontSize: 10, fontWeight: 500,
          color: 'var(--ws-text-tertiary, #6b7280)',
          whiteSpace: 'nowrap',
        }}>
          {sourceLabel} → {targetLabel}
        </span>
      </div>

      <div className={m.separator} />

      <button className={m.item} onClick={act(onInspect)}>
        {renderIconByName('properties', 14, 'currentColor')}
        Inspect
      </button>

      <button className={m.item} onClick={act(onFitToEdge)}>
        {renderIconByName('locate', 14, 'currentColor')}
        Fit to edge
      </button>

      <div className={m.separator} />

      <button className={`${m.item} ${m.itemDanger}`} onClick={act(onDelete)}>
        {renderIconByName('trash', 14, 'currentColor')}
        Delete relationship
      </button>
    </div>,
    document.body,
  );
}
