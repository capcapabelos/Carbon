// components/workspace/tabs/graphs/explorer/NodeContextMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-click context menu for nodes on the Graph Explorer canvas.
// Rendered as a portal at the click position (mirrors RowContextMenu).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './nodeContextMenu.module.css';

// ── Types ───────────────────────────────────────────────────────

interface Props {
  x: number;
  y: number;
  nodeLabel: string;
  nodeType?: string;
  onInspect: () => void;
  onExpandNeighbours: () => void;
  onCollapseNeighbours: () => void;
  onShortestPath: () => void;
  onSelectRelated: () => void;
  onSelectSameLabel: () => void;
  onPin: () => void;
  onUnpin: () => void;
  onFitToNode: () => void;
  onCopyNodeId: () => void;
  onDismiss: () => void;
  onDelete: () => void;
  onClose: () => void;
}

// ── Component ───────────────────────────────────────────────────

export default function NodeContextMenu({
  x, y, nodeLabel, nodeType,
  onInspect,
  onExpandNeighbours, onCollapseNeighbours, onShortestPath,
  onSelectRelated, onSelectSameLabel,
  onPin, onUnpin, onFitToNode, onCopyNodeId,
  onDismiss, onDelete,
  onClose,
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

  const menuHeight = 380;
  const flipUp = y + menuHeight > window.innerHeight - 8;
  const menuWidth = 210;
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

      {/* ── Header: node label + type badge ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px 5px' }}>
        <span className={m.sectionTitle} style={{ padding: 0 }}>
          {nodeLabel}
        </span>
        {nodeType && (
          <span style={{
            marginLeft: 'auto',
            fontSize: 10,
            fontWeight: 500,
            color: 'var(--ws-text-tertiary, #6b7280)',
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid var(--ws-border-subtle, #2a2d35)',
            borderRadius: 10,
            padding: '1px 7px',
            whiteSpace: 'nowrap',
          }}>
            {nodeType}
          </span>
        )}
      </div>

      <div className={m.separator} />

      {/* ── Inspect ── */}
      <button className={m.item} onClick={act(onInspect)}>
        {renderIconByName('properties', 14, 'currentColor')}
        Inspect
      </button>

      <div className={m.separator} />

      {/* ── Explore ── */}
      <span className={m.sectionTitle}>Explore</span>

      <button className={m.item} onClick={act(onExpandNeighbours)}>
        {renderIconByName('series-add', 14, 'currentColor')}
        Expand neighbours
      </button>

      <button className={m.item} onClick={act(onCollapseNeighbours)}>
        {renderIconByName('cube-remove', 14, 'currentColor')}
        Collapse neighbours
      </button>

      <div className={`${m.submenuWrap} ${m.item}`} style={{ padding: 0 }}>
        <button className={m.item} style={{ flex: 1, pointerEvents: 'none' }}>
          {renderIconByName('data-lineage', 14, 'currentColor')}
          Shortest path…
          <span className={m.submenuArrow}>›</span>
        </button>
        <div className={m.submenu}>
          <span className={m.sectionTitle}>Direction</span>
          <button className={m.item} onClick={act(onShortestPath)}>
            {renderIconByName('pivot', 14, 'currentColor')}
            To selected node
          </button>
          <button className={m.item} onClick={act(onShortestPath)}>
            {renderIconByName('random', 14, 'currentColor')}
            Between any two nodes
          </button>
        </div>
      </div>

      <div className={m.separator} />

      {/* ── Select ── */}
      <span className={m.sectionTitle}>Select</span>

      <div className={`${m.submenuWrap}`}>
        <button className={m.item}>
          {renderIconByName('select', 14, 'currentColor')}
          Related nodes
          <span className={m.submenuArrow}>›</span>
        </button>
        <div className={m.submenu}>
          <button className={m.item} onClick={act(onSelectRelated)}>
            {renderIconByName('data-connection', 14, 'currentColor')}
            Direct neighbours
          </button>
          <button className={m.item} onClick={act(onSelectRelated)}>
            {renderIconByName('series-derived', 14, 'currentColor')}
            All connected
          </button>
        </div>
      </div>

      <button className={m.item} onClick={act(onSelectSameLabel)}>
        {renderIconByName('th-filtered', 14, 'currentColor')}
        Same label
      </button>

      <div className={m.separator} />

      {/* ── Layout ── */}
      <span className={m.sectionTitle}>Layout</span>

      <button className={m.item} onClick={act(onPin)}>
        {renderIconByName('pin', 14, 'currentColor')}
        Pin node
      </button>

      <button className={m.item} onClick={act(onUnpin)}>
        {renderIconByName('unpin', 14, 'currentColor')}
        Unpin node
      </button>

      <button className={m.item} onClick={act(onFitToNode)}>
        {renderIconByName('locate', 14, 'currentColor')}
        Fit to node
      </button>

      <button className={m.item} onClick={act(onCopyNodeId)}>
        {renderIconByName('duplicate', 14, 'currentColor')}
        Copy node ID
        <span className={m.shortcut}>⌘C</span>
      </button>

      <div className={m.separator} />

      {/* ── Destructive ── */}
      <button className={m.item} onClick={act(onDismiss)}>
        {renderIconByName('eye-off', 14, 'currentColor')}
        Dismiss from scene
      </button>

      <button className={`${m.item} ${m.itemDanger}`} onClick={act(onDelete)}>
        {renderIconByName('trash', 14, 'currentColor')}
        Delete node &amp; edges
      </button>

    </div>,
    document.body,
  );
}
