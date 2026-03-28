// components/workspace/tabs/twin/TwinNodeMenu.tsx — v3.0
// Context menu with expand/collapse, pin/unpin, inspect, dismiss

'use client';

import React, { useEffect, useRef } from 'react';
import type { Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { TwinGraphNode } from './hooks/useTwinGraph';
import { getDefaultLabelColor } from './hooks/useTwinGraph';
import styles from './twin.module.css';

export interface TwinMenuPosition { x: number; y: number; }

export interface TwinNodeMenuProps {
  nodeId: string;
  position: TwinMenuPosition;
  dataMap: Map<string, TwinGraphNode>;
  allRelationships: NvlRelationship[];
  onClose: () => void;
  onInspect: (nodeId: string) => void;
  onExpand: (nodeId: string) => void;
  onCollapse: (nodeId: string) => void;
  onSelectRelated: (nodeIds: string[]) => void;
  onDismissNodes: (nodeIds: string[]) => void;
  onFitToNodes: (nodeIds: string[]) => void;
  onPinNode: (nodeId: string) => void;
  onUnpinNode: (nodeId: string) => void;
  isPinned: boolean;
  isExpanded: boolean;
  isExpandable: boolean;
  neighborCount: number;
  /** Optional: select/deselect for workspace browser */
  onToggleSelect?: (nodeId: string) => void;
  isSelected?: boolean;
}

export default function TwinNodeMenu({
  nodeId, position, dataMap, allRelationships,
  onClose, onInspect, onExpand, onCollapse,
  onSelectRelated, onDismissNodes, onFitToNodes,
  onPinNode, onUnpinNode,
  isPinned, isExpanded, isExpandable, neighborCount,
  onToggleSelect, isSelected,
}: TwinNodeMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', handler), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', handler); };
  }, [onClose]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const rawNode = dataMap.get(nodeId);
  const displayName = rawNode?.displayName || nodeId;
  const label = rawNode?.label || 'Unknown';
  const color = getDefaultLabelColor(label);

  const connectedIds = [...new Set(
    allRelationships
      .filter((r) => r.from === nodeId || r.to === nodeId)
      .map((r) => (r.from === nodeId ? r.to : r.from))
  )];

  const menuStyle: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(position.x, window.innerWidth - 230),
    top: Math.min(position.y, window.innerHeight - 380),
    zIndex: 9999,
  };

  return (
    <div ref={ref} className={styles.contextMenu} style={menuStyle}>
      {/* Header */}
      <div className={styles.contextMenuHeader}>
        <div className={styles.contextMenuDot} style={{ backgroundColor: color }} />
        <div className={styles.contextMenuName}>{displayName}</div>
        <span className={styles.contextMenuLabel} style={{ color }}>:{label}</span>
      </div>

      <div className={styles.contextMenuDivider} />

      {/* Select / Deselect (browser mode) */}
      {onToggleSelect && (
        <button className={styles.contextMenuItem} onClick={() => { onToggleSelect(nodeId); onClose(); }}>
          {isSelected ? (
            <>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#cf222e" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 5l6 6M11 5l-6 6" /></svg>
              Deselect
            </>
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 8l2 2 4-4" /></svg>
              Select for workspace
            </>
          )}
        </button>
      )}

      {/* Inspect */}
      <button className={styles.contextMenuItem} onClick={() => { onInspect(nodeId); onClose(); }}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M8 5v3M8 10h.01" /></svg>
        Inspect properties
      </button>

      {/* Expand / Collapse */}
      {isExpandable && !isExpanded && (
        <button className={styles.contextMenuItem} onClick={() => { onExpand(nodeId); onClose(); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="3" /><path d="M8 2v3M8 11v3M2 8h3M11 8h3" /></svg>
          Expand ({neighborCount} neighbors)
        </button>
      )}
      {isExpanded && (
        <button className={styles.contextMenuItem} onClick={() => { onCollapse(nodeId); onClose(); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="5" /><path d="M5.5 8h5" /></svg>
          Collapse
        </button>
      )}

      {/* Pin / Unpin */}
      {isPinned ? (
        <button className={styles.contextMenuItem} onClick={() => { onUnpinNode(nodeId); onClose(); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 3h6v3l1 2v1H4V8l1-2V3zM8 9v4M6 13h4" /><path d="M2 2l12 12" strokeWidth="1.8" /></svg>
          Unpin
        </button>
      ) : (
        <button className={styles.contextMenuItem} onClick={() => { onPinNode(nodeId); onClose(); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 3h6v3l1 2v1H4V8l1-2V3zM8 9v4M6 13h4" /></svg>
          Pin
        </button>
      )}

      {connectedIds.length > 0 && (
        <>
          <div className={styles.contextMenuDivider} />
          <button className={styles.contextMenuItem} onClick={() => { onSelectRelated(connectedIds); onClose(); }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="4" r="2" /><circle cx="4" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><path d="M8 6v2M6.5 10L8 8M9.5 10L8 8" /></svg>
            Select related ({connectedIds.length})
          </button>
          <button className={styles.contextMenuItem} onClick={() => { onFitToNodes([nodeId, ...connectedIds]); onClose(); }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 5h6v6H5z" opacity="0.4" /></svg>
            Zoom to neighborhood
          </button>
        </>
      )}

      <div className={styles.contextMenuDivider} />
      <button className={`${styles.contextMenuItem} ${styles.contextMenuItemDanger}`} onClick={() => { onDismissNodes([nodeId]); onClose(); }}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        Dismiss from scene
      </button>
    </div>
  );
}