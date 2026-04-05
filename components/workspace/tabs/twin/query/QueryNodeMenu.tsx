// components/workspace/tabs/twin/query/QueryNodeMenu.tsx
// ══════════════════════════════════════════════════════════════════
// Context menu for right-clicking a node in the query output graph.
// Styled to match the existing ctxMenu design in TwinQueryPanel.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import css from './TwinQueryPanel.module.css';

interface GraphNode {
  id: string;
  label: string;
  displayName?: string;
  properties: Record<string, any>;
}

interface GraphEdge {
  from: string;
  to: string;
  caption?: string;
}

interface QueryNodeMenuProps {
  nodeId: string;
  position: { x: number; y: number };
  node: GraphNode;
  edges: GraphEdge[];
  /** Whether this node is pinned in place */
  isPinned: boolean;
  onClose: () => void;
  onInspect: (nodeId: string) => void;
  onFocusNeighborhood: (nodeId: string) => void;
  onFitInTwin: (nodeId: string) => void;
  onPin: (nodeId: string) => void;
  onUnpin: (nodeId: string) => void;
  onDismiss: (nodeId: string) => void;
  /** All graph nodes — used to resolve edge target names */
  allNodes: GraphNode[];
}

export default function QueryNodeMenu({
  nodeId,
  position,
  node,
  edges,
  isPinned,
  onClose,
  onInspect,
  onFocusNeighborhood,
  onFitInTwin,
  onPin,
  onUnpin,
  onDismiss,
  allNodes,
}: QueryNodeMenuProps) {
  // Close on outside click — delay listener registration so the originating
  // right-click event doesn't immediately trigger close.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if ((e.target as HTMLElement)?.closest(`.${css.ctxMenu}`)) return;
      onClose();
    };
    const id = requestAnimationFrame(() => {
      document.addEventListener('mousedown', handler);
    });
    return () => { cancelAnimationFrame(id); document.removeEventListener('mousedown', handler); };
  }, [onClose]);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const nodeName = node.displayName || node.properties?.name || node.label;

  return createPortal(
    <div
      className={css.ctxMenu}
      style={{ left: position.x, bottom: window.innerHeight - position.y }}
      onMouseDown={e => e.stopPropagation()}
    >
      {/* Inspect properties */}
      <button className={css.ctxMenuItem} onClick={() => { onInspect(nodeId); onClose(); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
        </svg>
        Inspect properties
      </button>

      {/* Focus neighborhood */}
      <button className={css.ctxMenuItem} onClick={() => { onFocusNeighborhood(nodeId); onClose(); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
          <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
        </svg>
        Focus neighborhood
      </button>

      {/* Fit in Twin — navigate to this node in the main twin view */}
      <button className={css.ctxMenuItem} onClick={() => { onFitInTwin(nodeId); onClose(); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
        </svg>
        Fit in Twin
      </button>

      <div className={css.ctxMenuSep} />

      {/* Pin / Unpin */}
      {isPinned ? (
        <button className={css.ctxMenuItem} onClick={() => { onUnpin(nodeId); onClose(); }}>
          {renderIconByName('unpin', 15, '#8b8b9e')}
          Unpin
        </button>
      ) : (
        <button className={css.ctxMenuItem} onClick={() => { onPin(nodeId); onClose(); }}>
          {renderIconByName('pin', 15, '#8b8b9e')}
          Pin
        </button>
      )}

      {/* Dismiss */}
      <button className={css.ctxMenuItem} onClick={() => { onDismiss(nodeId); onClose(); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
        Dismiss
      </button>

      {/* Relationship preview */}
      {edges.length > 0 && (
        <>
          <div className={css.ctxMenuSep} />
          <div className={css.ctxMenuSection}>
            {edges.length} relationship{edges.length !== 1 ? 's' : ''}
          </div>
          {edges.slice(0, 5).map((e, i) => {
            const isOut = e.from === nodeId;
            const otherId = isOut ? e.to : e.from;
            const other = allNodes.find(n => n.id === otherId);
            return (
              <div key={i} className={css.ctxMenuRel}>
                <span style={{ color: '#6c7086' }}>{isOut ? '→' : '←'}</span>
                <span className={css.ctxMenuRelType}>{e.caption || 'LINKED_TO'}</span>
                <span className={css.ctxMenuRelTarget}>
                  {other?.properties?.name || other?.displayName || otherId.slice(0, 8)}
                </span>
              </div>
            );
          })}
          {edges.length > 5 && (
            <div className={css.ctxMenuRel} style={{ color: '#45475a' }}>+{edges.length - 5} more</div>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
